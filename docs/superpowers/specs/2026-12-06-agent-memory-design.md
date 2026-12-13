# Agent memory learned from outcomes

Status: design agreed on 2026-12-06. Phase 1 (recording outcomes) in progress.

## Goal

Let the builder agent learn from what worked before, across users, so later
turns take fewer steps and fail less, without:

- keeping anything a user wrote,
- mistaking noise for knowledge,
- tying the agent to the past (data changes; regional neutrality must hold).

## Approach

The Hatchery write-up ("The bitter lesson for agent memory", December 2026)
finds that strong models do best searching an immutable event log themselves,
with a small cache and an index over it; precomputed summaries mostly help
weaker models. We follow that shape, with one change forced by our privacy
promises: the log holds de-identified records of tool use and outcomes, never
conversation text. What is worth remembering here is about public statistics
and our tools (which dataflow and dimensions answered a kind of question,
where scale needs `UNIT_MULT`, which chart failed and what fixed it), not
about the people asking.

```
chat turn, client actions
        │
        ▼
agent_events            de-identified, append-only (L2)
        │  nightly: SQL aggregation, optional LLM pass, k distinct sessions
        ▼
experience_facts        per endpoint + dataflow, counts, last confirmed (L1)
        │
        ├── recall_experience tool  (the agent searches when it chooses)
        └── hot cache: pitfalls for the dataflow just chosen (L0)
```

## Phase 1: record outcomes

Nothing today records whether a panel drew, whether a probe found data, a
rejected `update_dashboard`, publish history, export, undo, or feedback. Phase
1 adds the table and the recording; the data accumulates while later phases
are built.

### `agent_events`

One row per event: `created_at`, `session_ref`, `turn_ref`, `kind`, `tool`,
`endpoint`, `dataflow`, `outcome`, `detail` (structured JSON), `ms`.

- **No user id, no message text.** `session_ref` is an HMAC of the session id,
  used only to group a session's events; retention clears it (and
  `turn_ref`) after 30 days, after which rows are anonymous. `turn_ref` is a
  random id per chat turn, shared with no other table.
- **Tool arguments are allowlisted** (endpoint, dataflow, filters, periods,
  dimension ids, codes). Search keywords were first kept after cleaning;
  since the C1 review (2026-12-12) neither search terms nor URLs are stored,
  because cleaning cannot tell a name from a topic. A data URL is read only
  for the provider and dataflow it names.
- **Kept indefinitely.** They contain nothing about a person once
  `session_ref` is cleared. `/about` states this.

### Kinds and outcomes

| Kind | Source | Outcome / detail |
|---|---|---|
| `tool` | chat route, every MCP tool call | `data` / `no_data` / `error` / `ok`; probe fingerprint, observation count |
| `dashboard` | chat route, `update_dashboard` | `applied` / `rejected`; panel count, visual types, dataflows; change class vs the previous dashboard |
| `turn` | chat route | `finished` / `error` / `aborted` / `step_limit`; steps, model, nudged |
| `render` | builder preview | per visual: type, dataflow, `rendered` / `error` + typed code |
| `edit` | builder, Apply in Simple or Code | change class |
| `undo`, `redo` | builder | |
| `export` | builder and public page | format |
| `copy_link`, `publish`, `unpublish` | builder, publish route | |
| `feedback` | builder | `up` / `down` |

**Change class** compares the dashboard before and after (no text needed):
`first`, `data` (a panel's data address changed, or panels were swapped),
`layout` (panels added, removed or moved), `presentation` (titles, units,
chart type, options only), `same`.

### Behaviour is the main quality signal

Explicit feedback is offered (a small control under the dashboard), but most
information comes from what users do next:

- **Positive:** publish, export, copy link, a follow-up that only adds panels.
- **Negative:** a follow-up turn whose change class is `data` (the first
  result was not what they wanted), undo right after an AI change, a hand
  edit that changes data, render errors, repair loops.
- **Weak:** abandonment, presentation-only edits.

## Phase 2: facts

A nightly job aggregates `agent_events` into `experience_facts`, each with
endpoint, dataflow, statement (structured, not prose), supporting event ids,
count of distinct sessions, first and last confirmed dates.

Rules:

- **Promotion needs k distinct sessions** (k = 3 to start). This filters
  one-off noise and keeps any single user's behaviour out.
- **Only positive and structural facts become durable**: "this dimension
  holds the geography", "these filters returned data on <date>", "this flow
  needs UNIT_MULT", "this chart type fails with this shape". **Negative data
  observations ("this query had no numbers") are never promoted**: data gets
  published after the fact, and a remembered absence would hide it. Empty
  probes stay in the log as dated events only.
- **Facts expire** unless re-confirmed (default 90 days), and are dropped when
  the dataflow's structure or availability changes (structure version,
  availability range from the gateway).
- First facts are reviewed by an administrator before they go live.

## Phase 3: retrieval

- **`recall_experience` tool**: the agent searches facts (and, through them,
  dated events) by endpoint, dataflow or topic when it chooses.
- **Hot cache**: after the agent picks a dataflow, the volatile system block
  carries its few confirmed pitfalls.

## Keeping the past from steering too much

- Memory informs how to query, never what to show: facts are evidence with
  counts and dates, not instructions.
- Probing stays mandatory before charting ("NOTHING FROM MEMORY" for figures
  stays in the prompt).
- Popularity never ranks dataflows or countries (regional neutrality).
- Decay and structure-change invalidation, as above.

## Phase 4: measure

Re-run the A/B harness with and without memory. Report steps, input tokens,
render errors, empty probes and repair loops per turn, plus diversity: the
number of distinct dataflows and countries chosen for the same prompt set.
Memory ships only if it helps and diversity does not fall.

## Privacy notes

- `/about` "What we record" describes these records: no words, no account,
  matchable to their dashboard for 30 days, then to nothing.
- No opt-out for now (decided 2026-12-06), since the records hold nothing
  personal after 30 days.
- Everything is keyed by endpoint and dataflow, so it belongs to the generic
  core (see `2026-12-06-core-and-profiles-design.md`).
