---
name: verify-team-credits
description: Model-checks studio team-key credit hold, bind, and settle. Use when changing src/teams/credits.ts, src/teams/spend.ts, src/usage/record.ts, submitGeneration, settleUsage, or the settlement worker.
---

# Verify team credits

A team-key generation must be charged at most once, and `held_usd` must equal the holds still open. Tests rarely overlap several submits from one user with a browser poll and the settlement worker. This skill model-checks that overlap, then runs the same promises on a real MySQL.

Property: after every hold, bind, refund, and settle, `remaining_usd >= held_usd`, `held_usd` equals the open holds, each platform request is spent or released at most once, only a request with a hold is charged to the team, and a job that was refunded or settled leaves no hold behind.

Harm: a team can be charged several times for one job, or its balance can stay locked by jobs that already ended.

## When a change touches this

Rerun both checks if the change edits any of these:

- `src/generation/actions.ts`: `submitGeneration` reserves, submits, and refunds on a throw
- `src/teams/spend.ts`: `reserveTeamSpend`, `bindTeamHold`, `releaseTeamHold`, `finishTeamSpend`
- `src/teams/credits.ts`: `holdCredits`, `settleHold`
- `src/usage/record.ts`: `recordUsage`, `settleUsage`
- `src/generation/engine.ts`: `rememberUsage`, `statusesFor`
- `src/generation/settle.ts`: `settleJob`

Sync commit: `da739cbc5a4135d044bb95350ab8637b0eea55c0`. Move this hash forward only after you confirm `TeamCredits.tla` still describes those functions at the new commit.

## Run

Java 11+ must be on `PATH`. From the repo root:

```bash
node .cursor/skills/verify-team-credits/run.mjs
```

The first run downloads `tla2tools.jar` v1.7.4 into the OS temp folder. The script checks the current code, then switches on one known bug at a time. Each bug must be caught, which shows that the check can fail.

Then run the real code against an empty local MySQL database that has all migrations. Its name must contain `test`:

```bash
TEAM_CREDITS_TEST_DATABASE_URL=mysql://root@127.0.0.1:3306/video_gen_test pnpm exec tsx scripts/team-credits-selftest.ts
```

Read every TLC result with the pstack `/statechart` skill. Copy the spec into a scratch folder first.

## What it covers

Bounds: three jobs on one wallet, hold 1, starting balance 3, two callers settling each job, actual cost 0 (failed), 1, or 2. The two callers may disagree on the outcome.

| Bug in the model | What the code did before | Caught by |
| --- | --- | --- |
| `shared-slot` | One in-memory hold per user, so a second submit hid the first | `HeldMatchesOpenHolds` |
| `check-before-lock` | `settleHold` looked for a spend row before it locked the wallet | `AtMostOneSettle` |
| `no-floor` | A job over its estimate spent balance held for other jobs | `BalanceCoversHolds` |
| `no-refund` | A submit the platform refused kept its hold | `NoStrandedHold` |
| `charge-without-hold` | A job on a personal key was charged to the team once that key was gone | `OnlyHeldJobsPay` |

When a job costs more than its estimate and the free balance, the wallet pays up to the free balance. The rest is not charged. The ledger row still shows the full cost.

## Modeling errors and real bugs

A TLC step is real only if the TypeScript can take it in that order:

- `holdCredits` is one transaction under the wallet lock.
- `bindTeamHold` is one `UPDATE`.
- `settleHold` reads the hold row to name the wallet, locks the wallet, then reads the ledger. The first plain read inside the transaction comes after the lock, so InnoDB shows it every committed settle.

If a trace needs a step the code cannot take, fix the model. If the code can take it, keep the finding and do not weaken the invariant.

## Out of scope

- Paths where no settle ever runs. Each one leaves the hold open, and no sweep frees it: a crash or failed write between `holdCredits` and the `usage_events` insert, a failed `createApiJob` with no browser poll, an immediate image or audio job whose settle failed, and a job still pending after `STUDIO_SETTLE_MAX_AGE_MS`.
- Two settles after the wallet row was deleted. `FOR UPDATE` then locks nothing.
- Connection pool limits.
- Member allowance rows, `addGlobal`, `removeBalance`, `clearOwnerBalance`, and dollar rounding.
- The estimate itself: `roughUsd` has no price quote and holds $0.01.
