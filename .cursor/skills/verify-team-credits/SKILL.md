---
name: verify-team-credits
description: Model-checks studio team-key credit hold, bind, and settle. Use when changing src/teams/credits.ts, src/teams/spend.ts, src/usage/record.ts, submitGeneration, settleUsage, or the settlement worker.
---

# Verify team credits

A team-key generation must not spend the same hold twice, and `held_usd` must stay aligned with open holds. Tests rarely overlap two submits from one user, or a browser poll with the settlement worker. This skill model-checks that overlap.

Property: after every hold, bind, and settle, `remaining_usd >= held_usd`, `held_usd` equals the holds that have no spend or release, and each platform request is spent or released at most once.

Harm: a team wallet can be charged twice for one job, or `held_usd` can sit above `remaining_usd` so later holds see a negative available balance.

## When a change touches this

Open these files. If the change edits any of them, rerun the check and update the model before moving the sync commit:

- `src/generation/actions.ts` — `submitGeneration` calls `reserveTeamSpend`
- `src/teams/spend.ts` — `reserveTeamSpend`, `bindHoldToRequest`, `finishTeamSpend`, the in-memory `holds` Map
- `src/teams/credits.ts` — `holdCredits`, `settleHold`
- `src/usage/record.ts` — `recordUsage`, `settleUsage`
- `src/generation/engine.ts` — `rememberUsage`, `statusesFor`
- `src/generation/settle.ts` — `settleJob`
- `database/migrations/012_teams.sql` — `team_credit_ledger` has no unique key on `(team_id, request_id, kind)`

Sync commit: `e3eccf9c241d8cedd4e8bdcd125fec6a833fd7f7`. Move this hash forward only after you confirm `TeamCredits.tla` still describes those functions at the new commit.

## Run

Java must be on `PATH`. `/statechart` needs `TLA2TOOLS` pointing at `tla2tools.jar` and `JAVA` pointing at Java 11+ when `mise` is not installed. From the repo root:

```bash
node .cursor/skills/verify-team-credits/run.mjs
```

The script copies the spec to a temp folder, downloads `tla2tools.jar` v1.7.4 on first run, and runs TLC. Read every TLC result with the pstack `/statechart` skill. Copy the spec into a scratch folder outside the repo first; `--out` must be a new or empty directory.

On this Windows machine:

```bash
node --disable-warning=ExperimentalWarning <pstack-statechart-skill>/scripts/statechart.ts <scratch>/TeamCredits.tla --config <scratch>/TeamCredits.cfg --view <repo>/.cursor/skills/verify-team-credits/TeamCredits.view.mjs --out <scratch>/chart
```

## Current findings

At the sync commit the check **fails**. Do not weaken the invariants to make it pass. Do not change product code unless asked.

Bounds: two jobs (`j1`, `j2`), one user, hold 1, starting remaining 2, two watchers (`browser`, `worker`), actual cost `HoldC` or `HoldC + 1`.

1. **HeldMatchesOpenHolds.** One user starts two studio jobs. `reserveTeamSpend` stores only one pending hold per user id. The second `Map.set` hides the first. `bindHoldToRequest` then misses the first job. `settleHold` finds no hold for the platform request id, charges `usd`, and subtracts that amount from `held_usd`. The first hold row stays on `reserve:…`, so `held_usd` no longer matches open holds.

2. **AvailableNonNegative.** Two holds fill remaining 2. The first job binds and settles at actual cost 2. `settleHold` sets `remaining_usd` to `max(0, remaining - charge)` and subtracts only the hold amount from `held_usd`. Remaining becomes 0 while the second hold still holds 1.

3. **AtMostOneSettle.** Browser poll and settlement worker both enter `settleHold` for the same request. Each reads “no spend/release yet” before `FOR UPDATE` on the wallet. Both insert a spend row. `team_credit_ledger` has no unique key to stop the second insert. Remaining is charged twice.

`HeldNonNegative`, `RemainingNonNegative`, and `BoundHoldSettled` held under these bounds.

## Modeling errors vs real bugs

A TLC step is real only if the same order can happen in the TypeScript:

- `holdCredits` is one transaction; `holds.set` is the next step in `reserveTeamSpend`.
- `bindHoldToRequest` deletes the Map entry before the ledger `UPDATE`.
- `settleHold` reads the hold and the spend/release rows, then locks `team_owner_balances`.

If a trace needs a step the code cannot take, fix the model. If the code can take it, keep the finding.

Replay of the three traces against the source (read-only; this check does not write MySQL):

1. Two overlapping `submitGeneration` calls for one user match `StashPending` twice, then `BindMiss`.
2. `settleHold` with `costUsd` above the hold matches `SettleApply` with `HoldC + 1`.
3. `statusesFor` and `settleJob` both call `settleUsage` → `finishTeamSpend` → `settleHold`.

## Out of scope

- `/api/v1/generate` does not call `reserveTeamSpend`.
- Member allowance rows, `addGlobal`, `removeBalance`, and own-key `noteOwnKeyUsage`.
- Dollar rounding in `dollars()`.
- A crash between `holdCredits` and `recordUsage`.

## If the check fails after a code change

Keep the counterexample in the code’s words. Update `TeamCredits.tla` when the intended protocol changes, then rerun. After a pass that still describes the code, move the sync commit.
