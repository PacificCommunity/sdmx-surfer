# Training-day access

Temporary. Hands ~100 workshop participants their own account in a few minutes,
without invites, inboxes or a shared login.

## How it works

`/training` asks for one shared code. `POST /api/training/claim` checks it,
takes a free slot from a pool of 200, and creates
`trainee-NN@training.sdmxsurfer.net` with a generated passphrase. The page shows
the credentials, keeps them in localStorage so a reload does not spend a second
slot, and signs the participant in to `/builder`.

Each participant gets a real account, so sessions stay separate, the per-user
turn cap applies per person, and a mistyped password locks only that one
account. The subdomain receives no mail; these accounts never use magic links.

Both the page and the route answer 404 unless `TRAINING_MODE=1` and
`TRAINING_ACCESS_CODE` is set, so they do not exist on production.

## Switching it on (dev only)

Set on the Vercel project, scoped to Preview and the `dev` branch, then redeploy:

| Variable | Value |
|---|---|
| `TRAINING_MODE` | `1` |
| `TRAINING_ACCESS_CODE` | the code shown on the slide |
| `AI_BUDGET_CAP_USD` | the ceiling you are willing to spend that day |

The budget cap is a hard stop for everyone once cumulative spend passes it, so
pick it deliberately. Per-user limits (`OPEN_TIER_DAILY_TURNS`, default 20) keep
one person from taking the whole budget.

## Switching it off

1. Set `TRAINING_MODE` to `0` and redeploy. No new accounts can be claimed.
2. `npm run surfer -- trainees list` lists the trainee accounts and counts
   their dashboards. It reads the database `.env.local` points at, the
   development one; its first line names the files it read.
3. Then pick an ending:
   - `npm run surfer -- trainees park` revokes sign-in and keeps every
     dashboard. The accounts remain as the owners of what they built, so
     published dashboards stay in the gallery.
   - `npm run surfer -- trainees delete` deletes the accounts the same way
     Settings does: dashboards are unpublished and erased after 30 days, and
     the usage records (with their costs) are kept for the AI budget.

Both only match the trainee subdomain, so real accounts are safe.

Both endings remove the trainees from the allowlist, and sessions are re-checked
against it every 5 minutes, so open browser tabs are signed out within 5
minutes. No secret rotation is needed.

Put `AI_BUDGET_CAP_USD` back to its usual value as well. The cap is cumulative
rather than daily, so a low training-day ceiling left in place will eventually
stop dev for unrelated reasons.
