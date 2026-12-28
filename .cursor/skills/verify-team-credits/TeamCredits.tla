--------------------------- MODULE TeamCredits ---------------------------
(* Studio team-key spend, as written in:
     src/generation/actions.ts          submitGeneration
     src/teams/spend.ts                 reserveTeamSpend, bindHoldToRequest, finishTeamSpend
     src/teams/credits.ts               holdCredits, settleHold
     src/usage/record.ts                recordUsage, settleUsage
     src/generation/engine.ts           rememberUsage, statusesFor
     src/generation/settle.ts           settleJob

   One indivisible step here is one transaction or one in-memory Map write
   in that code. Dollars are integer cents. *)

EXTENDS Integers, FiniteSets, Sequences, TLC

(* ledger is a sequence so two identical spend rows stay distinct, matching
   team_credit_ledger which has no unique key on (team_id, request_id, kind). *)

CONSTANTS Jobs, HoldC, StartC

VARIABLES
  remaining,   \* team_owner_balances.remaining_usd
  held,        \* team_owner_balances.held_usd
  pending,     \* spend.ts holds Map: one slot, keyed by user
  ledger,      \* team_credit_ledger rows: [kind, req, amt]
  pc,          \* per-job program counter
  plat,        \* platform request id after submit, else ""
  settleUsd,   \* cost passed into settleHold
  settleOk,    \* TRUE = spend, FALSE = release
  wpc,         \* browser poll and settlement worker, each running settleHold
  chkHeld,     \* settleHold: amount read from the hold row (0 = none)
  chkDone,     \* settleHold: saw a spend or release row
  walletLock   \* <<job, watcher>> holding FOR UPDATE, or "none"

vars == <<remaining, held, pc, plat, pending, ledger, settleUsd, settleOk,
         wpc, chkHeld, chkDone, walletLock>>

Job == Jobs
Watch == {"browser", "worker"}
Kind == {"hold", "spend", "release"}
NoJob == "none"
ReserveId(j) == <<"reserve", j>>
PlatId(j) == <<"plat", j>>

LedgerHas(kind, req) ==
  \E i \in 1..Len(ledger): ledger[i].kind = kind /\ ledger[i].req = req

HoldAmt(req) ==
  LET idxs == {i \in 1..Len(ledger): ledger[i].kind = "hold" /\ ledger[i].req = req}
  IN IF idxs = {} THEN 0
     ELSE ledger[CHOOSE i \in idxs: TRUE].amt

UnsettledHoldSum ==
  LET RECURSIVE SumFrom(_)
      SumFrom(i) ==
        IF i > Len(ledger) THEN 0
        ELSE LET row == ledger[i]
                 open == row.kind = "hold"
                         /\ ~LedgerHas("spend", row.req)
                         /\ ~LedgerHas("release", row.req)
             IN (IF open THEN row.amt ELSE 0) + SumFrom(i + 1)
  IN SumFrom(1)

SpendCount(req) ==
  LET RECURSIVE C(_)
      C(i) == IF i > Len(ledger) THEN 0
              ELSE (IF ledger[i].kind = "spend" /\ ledger[i].req = req THEN 1 ELSE 0) + C(i + 1)
  IN C(1)

ReleaseCount(req) ==
  LET RECURSIVE C(_)
      C(i) == IF i > Len(ledger) THEN 0
              ELSE (IF ledger[i].kind = "release" /\ ledger[i].req = req THEN 1 ELSE 0) + C(i + 1)
  IN C(1)

Init ==
  /\ remaining = StartC
  /\ held = 0
  /\ pending = NoJob
  /\ ledger = <<>>
  /\ pc = [j \in Job |-> "idle"]
  /\ plat = [j \in Job |-> ""]
  /\ settleUsd = [j \in Job |-> 0]
  /\ settleOk = [j \in Job |-> TRUE]
  /\ wpc = [j \in Job |-> [w \in Watch |-> "idle"]]
  /\ chkHeld = [j \in Job |-> [w \in Watch |-> 0]]
  /\ chkDone = [j \in Job |-> [w \in Watch |-> FALSE]]
  /\ walletLock = NoJob

(* submitGeneration: reserveTeamSpend -> holdCredits, then Map.set *)
ReserveHold(j) ==
  /\ pc[j] = "idle"
  /\ walletLock = NoJob
  /\ ~LedgerHas("hold", ReserveId(j))
  /\ remaining - held >= HoldC
  /\ remaining' = remaining
  /\ held' = held + HoldC
  /\ ledger' = Append(ledger, [kind |-> "hold", req |-> ReserveId(j), amt |-> HoldC])
  /\ pc' = [pc EXCEPT ![j] = "held"]
  /\ UNCHANGED <<plat, pending, settleUsd, settleOk, wpc, chkHeld, chkDone, walletLock>>

ReserveRefuse(j) ==
  /\ pc[j] = "idle"
  /\ walletLock = NoJob
  /\ remaining - held < HoldC
  /\ pc' = [pc EXCEPT ![j] = "refused"]
  /\ UNCHANGED <<remaining, held, plat, pending, ledger, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

StashPending(j) ==
  /\ pc[j] = "held"
  /\ pending' = j
  /\ pc' = [pc EXCEPT ![j] = "stashed"]
  /\ UNCHANGED <<remaining, held, plat, ledger, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

(* submitPlane succeeds and rememberUsage calls recordUsage *)
Submit(j) ==
  /\ pc[j] = "stashed"
  /\ plat' = [plat EXCEPT ![j] = PlatId(j)]
  /\ pc' = [pc EXCEPT ![j] = "submitted"]
  /\ UNCHANGED <<remaining, held, pending, ledger, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

(* bindHoldToRequest: Map.get, Map.delete, then UPDATE request_id *)
BindTake(j) ==
  /\ pc[j] = "submitted"
  /\ pending = j
  /\ pending' = NoJob
  /\ pc' = [pc EXCEPT ![j] = "taken"]
  /\ UNCHANGED <<remaining, held, plat, ledger, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

BindMiss(j) ==
  /\ pc[j] = "submitted"
  /\ pending # j
  /\ pc' = [pc EXCEPT ![j] = "unbound"]
  /\ UNCHANGED <<remaining, held, plat, pending, ledger, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

BindWrite(j) ==
  /\ pc[j] = "taken"
  /\ ledger' = [i \in 1..Len(ledger) |->
        IF ledger[i].kind = "hold" /\ ledger[i].req = ReserveId(j)
          THEN [ledger[i] EXCEPT !.req = PlatId(j)]
          ELSE ledger[i]]
  /\ pc' = [pc EXCEPT ![j] = "bound"]
  /\ UNCHANGED <<remaining, held, plat, pending, settleUsd, settleOk,
                 wpc, chkHeld, chkDone, walletLock>>

(* Browser poll (engine statusesFor) and the settlement worker (settle.ts)
   can both call settleUsage for the same request. settleHold reads the
   ledger before it takes FOR UPDATE on the wallet. *)
SettleBegin(j, w, ok, usd) ==
  /\ pc[j] \in {"bound", "unbound", "settling", "done"}
  /\ wpc[j][w] = "idle"
  /\ settleOk' = [settleOk EXCEPT ![j] = ok]
  /\ settleUsd' = [settleUsd EXCEPT ![j] = usd]
  /\ wpc' = [wpc EXCEPT ![j][w] = "settling"]
  /\ pc' = [pc EXCEPT ![j] = "settling"]
  /\ UNCHANGED <<remaining, held, plat, pending, ledger, chkHeld, chkDone, walletLock>>

SettleCheck(j, w) ==
  /\ wpc[j][w] = "settling"
  /\ chkHeld' = [chkHeld EXCEPT ![j][w] =
        IF LedgerHas("hold", PlatId(j)) THEN HoldAmt(PlatId(j)) ELSE settleUsd[j]]
  /\ chkDone' = [chkDone EXCEPT ![j][w] =
        LedgerHas("spend", PlatId(j)) \/ LedgerHas("release", PlatId(j))]
  /\ wpc' = [wpc EXCEPT ![j][w] = "checked"]
  /\ UNCHANGED <<remaining, held, pc, plat, pending, ledger, settleUsd, settleOk, walletLock>>

SettleSkip(j, w) ==
  /\ wpc[j][w] = "checked"
  /\ chkDone[j][w] \/ chkHeld[j][w] = 0
  /\ wpc' = [wpc EXCEPT ![j][w] = "done"]
  /\ pc' = [pc EXCEPT ![j] = "done"]
  /\ UNCHANGED <<remaining, held, plat, pending, ledger, settleUsd, settleOk,
                 chkHeld, chkDone, walletLock>>

SettleLock(j, w) ==
  /\ wpc[j][w] = "checked"
  /\ ~chkDone[j][w]
  /\ chkHeld[j][w] # 0
  /\ walletLock = NoJob
  /\ walletLock' = <<j, w>>
  /\ wpc' = [wpc EXCEPT ![j][w] = "locked"]
  /\ UNCHANGED <<remaining, held, pc, plat, pending, ledger, settleUsd, settleOk,
                 chkHeld, chkDone>>

SettleApply(j, w) ==
  /\ wpc[j][w] = "locked"
  /\ walletLock = <<j, w>>
  /\ LET h == chkHeld[j][w]
         charge == IF settleUsd[j] > 0 THEN settleUsd[j] ELSE h
         after == IF remaining > charge THEN remaining - charge ELSE 0
         heldAfter == IF held >= h THEN held - h ELSE 0
     IN /\ remaining' = IF settleOk[j] THEN after ELSE remaining
        /\ held' = heldAfter
        /\ ledger' = Append(ledger,
             [kind |-> IF settleOk[j] THEN "spend" ELSE "release",
              req |-> PlatId(j),
              amt |-> IF settleOk[j] THEN charge ELSE h])
  /\ walletLock' = NoJob
  /\ wpc' = [wpc EXCEPT ![j][w] = "done"]
  /\ pc' = [pc EXCEPT ![j] = "done"]
  /\ UNCHANGED <<plat, pending, settleUsd, settleOk, chkHeld, chkDone>>

(* Finished jobs are a valid end, not a deadlock. *)
Done ==
  /\ \A j \in Job: pc[j] \in {"done", "refused"}
  /\ \A j \in Job: \A w \in Watch: wpc[j][w] \in {"idle", "done"}
  /\ walletLock = NoJob
  /\ UNCHANGED vars

Next ==
  \/ \E j \in Job: ReserveHold(j) \/ ReserveRefuse(j) \/ StashPending(j)
  \/ \E j \in Job: Submit(j) \/ BindTake(j) \/ BindMiss(j) \/ BindWrite(j)
  \/ \E j \in Job: \E w \in Watch: SettleCheck(j, w) \/ SettleSkip(j, w)
  \/ \E j \in Job: \E w \in Watch: SettleLock(j, w) \/ SettleApply(j, w)
  \/ \E j \in Job: \E w \in Watch: SettleBegin(j, w, TRUE, HoldC)
  \/ \E j \in Job: \E w \in Watch: SettleBegin(j, w, FALSE, HoldC)
  \/ \E j \in Job: \E w \in Watch: SettleBegin(j, w, TRUE, HoldC + 1)
  \/ Done

Spec == Init /\ [][Next]_vars

(* remaining_usd never sits below held_usd: a hold is refused unless
   remaining - held covers the estimate. *)
AvailableNonNegative == remaining >= held

HeldNonNegative == held >= 0

RemainingNonNegative == remaining >= 0

(* held_usd equals the holds that have not been spent or released. *)
HeldMatchesOpenHolds == held = UnsettledHoldSum

(* One platform request is charged or refunded at most once. *)
AtMostOneSettle ==
  \A j \in Job: SpendCount(PlatId(j)) + ReleaseCount(PlatId(j)) <= 1

(* A finished successful job spent its own hold, not another job's. *)
BoundHoldSettled ==
  \A j \in Job:
    pc[j] = "done" /\ settleOk[j] =>
      LedgerHas("spend", PlatId(j)) \/ LedgerHas("release", PlatId(j))

=============================================================================
