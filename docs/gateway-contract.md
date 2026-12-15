# The gateway contract

Data Surfer finds its data through an SDMx MCP gateway: the server at `MCP_GATEWAY_URL`. SPC runs a shared one ([Baffelan/sdmx-mcp-gateway](https://github.com/Baffelan/sdmx-mcp-gateway)), and a deployment can point at any other server that keeps this contract. The contract is what Surfer's code needs from the server: the tools it calls or offers to the agent, the arguments it passes, and the fields it reads in the answers. It was taken from Surfer's code, not from the gateway's documentation.

The contract is data in `packages/core/src/gateway-contract.ts`. This page is the same contract in words. Every gateway call Surfer's own code makes goes through one typed operation per tool (`packages/core/src/gateway-operations.ts`). The answer fields Surfer reads are read off the operations' decoders, so the contract and the decoding cannot disagree; `tests/gateway-contract.test.ts` holds the rest of the contract to those operations: each sends exactly the arguments the contract says Surfer passes, and its smallest request is the contract's request. It also checks that every argument the contract says the agent is told to pass appears in the system prompt. The agent's default tools are the ones the contract marks as offered (`mcp-tool-policy.ts` reads them off it). Code outside the operations that reaches the gateway's tools directly fails the lint (`eslint.config.mjs`, "Gateway access"): only the agent's tool exposure in `routes/api/chat.ts` and `assistant.ts` may hold them, and it hands them to the model without calling them.

**Derived against:** `sdmx-gateway` 0.3.0 (the version the server reports when a client connects, the same as its `pyproject.toml`), 20 tools, listed on 2026-12-14. `tests/fixtures/gateway-tools.json` is that tool list, and the test suite checks it passes.

## Two degrees of need

- **Required.** Surfer's own code calls the tool or reads the field. Without it a feature fails: an explore page, the provenance panel, the daily index refresh, a script. `surfer check --gateway` fails.
- **Agent.** Only the agent uses it, through its tools and what the system prompt tells it. Surfer still runs without it, but the agent's answers get worse. The check warns.

## Accept and require

A tool's input schema answers two questions, and the contract holds a server to different answers for each.

- **What it must accept:** every argument Surfer passes on some call, and every argument the agent is told to pass. Each must be in the tool's input schema with a compatible type.
- **What it may require:** only the arguments Surfer passes on every call. Surfer often adds an argument only when it has one: `/api/explore` sends `keywords` only for a search, `/api/reference-metadata` sends `key` only for a panel with a data key, and nothing in Surfer's own code sends `agency_id`. A server that required one of those would break the other calls.

For each required tool the contract records its **requests**: the smallest argument set its operation sends, which is the operation's required arguments (`requests` in `gateway-contract.ts`, the "may require" column below). A server may require only arguments that are in every request. `endpoint` is not listed in them because Surfer adds it to every call of a tool that has it, so a server may require it too. The agent reads a tool's schema and passes what it requires, so agent tools have no requests. `tests/gateway-contract.test.ts` runs each operation on the smallest and the fullest request its type allows (the test stops type-checking when a request type changes and its fixtures do not) and fails when what is sent differs from the contract.

## Connecting

| Variable | Meaning |
|---|---|
| `MCP_GATEWAY_URL` | The server's streamable-HTTP MCP endpoint, e.g. `https://gateway.example.org/mcp`. |
| `MCP_AUTH_TOKEN` | Optional. Sent as `Authorization: Bearer <token>`. |
| `MCP_GATEWAY_HEADERS` | Optional. A JSON object of extra headers, for a server that authenticates another way, e.g. `{"X-Api-Key": "..."}`. Values must be strings on one line; header names must be valid HTTP header names. It may not set `Authorization` while `MCP_AUTH_TOKEN` is set. Surfer never prints the values; `surfer check --env` reports a malformed setting without them. |

The app, the scripts and `surfer check --gateway` all connect the same way (`mcpTransportConfig` in `packages/core/src/mcp-connection.ts`).

## Calling the gateway from a script

`@sdmx-surfer/core/gateway` gives a script or command the same operations the app uses, under the providers of the deployment it loads:

```ts
import { withGateway } from "@sdmx-surfer/core/gateway";
import { deploymentProviders } from "@sdmx-surfer/core/deployment/define";
import { profile } from "./surfer.config";

const providers = deploymentProviders(profile.data);
const page = await withGateway(providers, (gateway) => gateway.listDataflows({ limit: 50, offset: 0 }));
```

`withGateway` opens a connection of its own and closes it when the function completes, so the process can exit. A call that fails in transport is retried once on a fresh connection, since a long sweep can lose its session; a call the deployment refuses (a provider it does not use, a data URL outside its providers) is not. There is one operation per required tool below, named after it (`list_dataflows` is `listDataflows`), taking the tool's own argument names. `endpoint` names the provider for that call; left out, it is the provider of the call's data URL, or the deployment's default.

Each operation checks the answer before returning it: a field Surfer reads that is missing where Surfer needs it, or of the wrong kind (a list given as a string), throws `GatewayAnswerError` naming the tool and the field. Fields Surfer does not read come through unchecked. There is no way to call a tool without an operation: such a call would be outside the contract, so `surfer check --gateway` could not tell when a server breaks it.

## Checking a server

```
npm run surfer -- check --gateway
npm run surfer -- check --gateway --probe
```

`--gateway` runs the usual `check`, then connects to `MCP_GATEWAY_URL` and:

1. lists the server's tools and compares them with the contract: each tool is present; each argument Surfer or the agent passes is in the tool's input schema with a compatible type (an integer is also a number; an untyped property accepts anything); each value Surfer sends for it is accepted by the argument's schema (see below); each argument a required tool's schema requires is in every one of its requests, or is `endpoint`;
2. where the server publishes an output schema for a tool, checks that each field Surfer reads is there, and that a field with a fixed set of values (`probe_data_url`'s `status`) has the values Surfer tells apart. A field Surfer reads as a string, a number or a boolean must be declared as that kind: declared only as another kind it breaks the contract (`pagination.has_more` given as a string), declared as that kind or another it is a warning. The kind each field must have comes from the decoders the operations check answers with, so the check and the decoding cannot disagree. On the way to a field it checks each container Surfer reads: a list it walks (`dataflows` in `dataflows[].id`) must be allowed to be an array, an object it takes fields from (`pagination` in `pagination.has_more`) must be allowed to be an object. A container declared only as something else breaks the contract; one that may also be something else is a warning. A container the schema leaves free-form (an array without `items`, an object without `properties`, no type) is a warning, since the fields under it cannot be checked. A tool without an output schema is a warning too;
3. calls `list_available_endpoints` and checks that every provider the deployment uses (`profile.data.endpoints`, or the whole registry) is served, from a host the provider registry (`packages/core/src/endpoints-registry.ts`) lists for it.

`--probe` also asks each of those providers for one dataflow (`list_dataflows` with `limit=1`), which shows the gateway can reach them and answers in the shape Surfer reads. A provider the gateway cannot list breaks the contract, whatever the cause: `list_dataflows` is a required tool, and while it fails for a provider, that provider's Explore page and the index refresh fail too. The report carries the gateway's error text, which tells a provider that is down from a gateway fault. Leave out `--probe` to check the tool listing alone.

**Values Surfer sends.** For every argument its code passes, the contract records representative values (`sends` in `gateway-contract.ts`): the page size `50` that `/api/explore` without an index, the index refresh and `provenance-coverage` ask `list_dataflows` for, the `limit=1` of `--probe`, page offsets, the `15000` ms probe timeout, dataflow ids in SPC's form and in OECD's sub-agency form (`DSD_RDS_GERD@DF_GERD_SOF`), a data key, a data URL, `structure_type` `dataflow`, the provider keys. The check holds each to the argument's schema as the gateway publishes it: its type, `enum` and `const`, `minimum`, `maximum` and their exclusive forms, `minLength`, `maxLength` and `pattern`, through `$ref`, `anyOf`, `oneOf` and `allOf`. A server that caps `limit` at 10 would accept the probe and refuse every real listing, so it breaks the contract. Schema keywords outside that list are taken to accept the value.

The command exits 1 when a required part of the contract is broken, and prints every break and warning with the tool and field it concerns.

A pass means the server's published schemas agree with the contract as far as the check can test them: they are what the server says, not what it does. A server can still answer outside its own schema, which is why each operation also decodes every answer at run time and fails with the tool and field named (`GatewayAnswerError`). The check does not replace that decoding.

## Tools

Every provider-scoped tool takes an `endpoint` argument, and Surfer treats it as required everywhere: Surfer sets it on each call to the deployment's provider (`packages/core/src/gateway-request.ts`), and does so only when the tool's input schema has it. Without it, a call goes to the server's own default provider, which need not be one the deployment uses.

### Required tools

"May require" is the tool's request: the arguments Surfer sends on every call, plus `endpoint`. A server must accept everything in the two argument columns.

| Tool | Called by | Arguments Surfer passes | May require | Arguments the agent is told to pass | Fields Surfer reads | Fields the agent relies on |
|---|---|---|---|---|---|---|
| `list_dataflows` | `/api/explore` without a catalogue index, `scripts/build-index.ts` (the daily index refresh), `scripts/provenance-coverage.mts`, `surfer check --gateway --probe`, the agent | `limit` (integer), `offset` (integer), `keywords` (string, for a search only), `endpoint` | `limit`, `offset` | | `dataflows[].id`, `dataflows[].name`, `pagination.has_more` | `dataflows[].agency` |
| `get_dataflow_structure` | `/api/explore/[id]` for a flow the index lacks, `build-index`, `generate-dataflow-dimensions`, the agent | `dataflow_id`, `endpoint` | `dataflow_id` | `include_availability` (boolean), `agency_id` | `dataflow.id`, `dataflow.name`, `structure.id`, `structure.key_template`, `structure.dimensions[].id`, `structure.dimensions[].type`, `structure.attributes`, `structure.measure` | `availability.cube_regions[].keys` |
| `get_dimension_codes` | `/api/explore/[id]?codes=`, the agent | `dataflow_id`, `dimension_id`, `endpoint` | `dataflow_id`, `dimension_id` | | `codes[].id`, `codes[].name` | `dataflow_id`, `dimension_id` |
| `get_data_availability` | `/api/explore/[id]?availability`, the agent | `dataflow_id`, `endpoint` | `dataflow_id` | | | |
| `find_code_usage_across_dataflows` | `/api/explore?country=` | `code`, `dimension_id`, `endpoint` | `code`, `dimension_id` | | `dataflows_with_data[].dataflow_id` | |
| `get_structure_diagram` | `/api/explore/[id]` (the structure diagram) | `structure_type`, `structure_id`, `endpoint` | `structure_type`, `structure_id` | | `mermaid_diagram`, `interpretation` | |
| `get_reference_metadata` | `/api/reference-metadata` (the provenance panel), `provenance-coverage` | `dataflow_id`, `key` (when there is a data key), `endpoint` | `dataflow_id` | | `metadata_attributes[].id`, `.label`, `.status`, `.value`, `.value_kind`, `.scope`, `.language`; `notes`, `channels`, `coverage` | |
| `get_metadata_attribute` | `/api/reference-metadata`, for attributes set below the dataflow | `dataflow_id`, `attribute_id`, `key` (when there is a data key), `endpoint` | `dataflow_id`, `attribute_id` | | `status` (`values`, `declared_empty`, `unknown_attribute`; anything else reads as unestablished), `values[].value`, `values[].language`, `distinct_values`, `value_kind` | |
| `probe_data_url` | `scripts/augment-country-snapshot-types.ts`, the agent (every panel is probed) | `data_url`, `timeout_ms` (integer, optional), `endpoint` | `data_url` | `dataflow_id`, `filters` (object of dimension id to code), `start_period`, `end_period`, `agency_id` | `status` (exactly `nonempty`, `empty`, `error`), `observation_count`, `series_count` | `data_url`, `attributes`, `has_time_dimension`, `time_period_count`, `geo_dimension_id`, `notes` |
| `list_available_endpoints` | `surfer check --gateway` | | nothing | | `endpoints[].key`, `endpoints[].base_url` | |

All arguments are strings unless the table says otherwise.

### Agent tools

| Tool | Arguments the agent is told to pass | Fields the agent relies on |
|---|---|---|
| `check_time_availability` | `dataflow_id`, `endpoint` | |
| `build_data_url` | `dataflow_id`, `filters`, `key`, `agency_id`, `endpoint` | `url`, `dataflow_id` |
| `suggest_nonempty_queries` | `data_url`, `intent_hint`, `endpoint` | `suggestions`, `suggestions[].suggested_data_url` |

The agent is offered `list_dataflows`, `get_dataflow_structure`, `get_dimension_codes`, `check_time_availability`, `get_data_availability`, `build_data_url`, `probe_data_url` and `suggest_nonempty_queries` (`MCP_TOOL_ALLOWLIST` overrides this). Other tools the server has are ignored.

## What a listing cannot show

These are part of the contract too, but no tool listing reveals them; `--probe` covers the first.

- **Answers are JSON text.** Surfer reads each answer as JSON from the first text item of the tool result (`content[0].text`). A failure comes back as an MCP error result, not a dropped connection: the app replaces its shared client when a call throws, and a script retries the call once on a fresh connection.
- **Providers' keys are the registry's keys.** `endpoint` takes the provider keys of Surfer's registry (`SPC`, `ECB`, `OECD`, ...), and `list_available_endpoints` names them the same way.
- **Data URLs Surfer can use.** The data URLs the agent puts in dashboards come from `probe_data_url`'s `data_url`, `build_data_url`'s `url` or a suggestion's `suggested_data_url`. Each must be a plain `https://` URL on the provider's registered host, with no port and no credentials, or Surfer refuses it. Its path names the flow as `/data/AGENCY,FLOW,VERSION/KEY` or `/data/FLOW/KEY` (`packages/core/src/sdmx-data-url.ts`), which the data source table and Data Explorer links depend on.
- **Agency for sub-agency flows.** For providers whose flows belong to several agencies (OECD), `list_dataflows` names a flow's agency in `agency` when it knows it, and a call that omits `agency_id` still finds the flow.

## When the contract changes

Change `gateway-contract.ts` together with the operation in `gateway-operations.ts`: its request type for the arguments, its answer schema for the fields read. The test fails until the two agree. Update this page in the same change, and refresh `tests/fixtures/gateway-tools.json` from a server that meets the new contract.
