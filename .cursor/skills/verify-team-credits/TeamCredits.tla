--------------------------- MODULE TeamCredits ---------------------------
(* Studio team-key spend, as written in:
     src/generation/actions.ts   submitGeneration
     src/teams/spend.ts          reserveTeamSpend, bindTeamHold, releaseTeamHold, finishTeamSpend
     src/teams/credits.ts        holdCredits, settleHold
     src/usage/record.ts         recordUsage, settleUsage
     src/generation/settle.ts    settleJob

   One step here is one transaction, one autocommit statement, or the part of
   a transaction before or after it takes the wallet row lock.
   Dollars are whole units. *)

EXTENDS Integers, FiniteSets, Sequences

CONSTANTS
  Jobs,     \* concurrent submits, all on one wallet
  HoldC,    \* reserveTeamSpend estimate
  StartC,   \* remaining_usd at the start
  Break     \* "none", or one guard removed to show that the check can fail

VARIABLES
  remaining,  \* team_owner_balances.remaining_usd
  held,       \* team_owner_balances.held_usd
  ledger,     \* team_credit_ledger rows, no unique key: a sequence
  slot,       \* only for Break = "shared-slot": the old per-user Map
  pc,         \* submitGeneration, per job
  hold,       \* the TeamHold carried by this submit
  wpc,        \* settleHold, per job and caller
  seenDone,   \* settleHold: saw a spend or release row
  lock        \* <<job, caller>> holding FOR UPDATE on the wallet, or "none"

vars == <<remaining, held, ledger, slot, pc, hold, wpc, seenDone, lock>>

Callers == {"browser", "worker"}
Reserve(j) == <<"reserve", j>>
Plat(j) == <<"plat", j>>
Costs == {0, HoldC, HoldC + 1}   \* 0 stands for a failed job
Max(a, b) == IF a > b THEN a ELSE b
Min(a, b) == IF a < b THEN a ELSE b

Rows(kinds, req) == {i \in 1..Len(ledger) : ledger[i].kind \in kinds /\ ledger[i].req = req}
Closed(req) == Rows({"spend", "release"}, req) # {}
HeldBy(req) == IF Rows({"hold"}, req) = {} THEN 0 ELSE HoldC
OpenHolds == {i \in 1..Len(ledger) : ledger[i].kind = "hold" /\ ~Closed(ledger[i].req)}

Init ==
  /\ remaining = StartC /\ held = 0 /\ ledger = <<>> /\ slot = "none"
  /\ pc = [j \in Jobs |-> "idle"]
  /\ hold = [j \in Jobs |-> <<"none">>]
  /\ wpc = [j \in Jobs |-> [c \in Callers |-> "idle"]]
  /\ seenDone = [j \in Jobs |-> [c \in Callers |-> FALSE]]
  /\ lock = "none"

(* holdCredits: one transaction under the wallet lock. *)
Hold(j) ==
  /\ pc[j] = "idle" /\ lock = "none"
  /\ IF remaining - held >= HoldC
       THEN /\ held' = held + HoldC
            /\ ledger' = Append(ledger, [kind |-> "hold", req |-> Reserve(j)])
            /\ hold' = [hold EXCEPT ![j] = Reserve(j)]
            /\ slot' = j
            /\ pc' = [pc EXCEPT ![j] = "held"]
       ELSE /\ pc' = [pc EXCEPT ![j] = "refused"]
            /\ UNCHANGED <<held, ledger, hold, slot>>
  /\ UNCHANGED <<remaining, wpc, seenDone, lock>>

(* A submit on the user's own key: a usage row on the team, but no hold. *)
SubmitOwnKey(j) ==
  /\ pc[j] = "idle"
  /\ pc' = [pc EXCEPT ![j] = "running"]
  /\ UNCHANGED <<remaining, held, ledger, slot, hold, wpc, seenDone, lock>>

(* submitPlane accepted; recordUsage runs bindTeamHold, one UPDATE. *)
Bind(j) ==
  /\ pc[j] = "held"
  /\ LET mine == IF Break = "shared-slot"
                   THEN IF slot = "none" THEN <<"none">> ELSE Reserve(slot)
                   ELSE hold[j]
     IN ledger' = [i \in 1..Len(ledger) |->
          IF ledger[i].kind = "hold" /\ ledger[i].req = mine
            THEN [ledger[i] EXCEPT !.req = Plat(j)] ELSE ledger[i]]
  /\ slot' = "none"
  /\ pc' = [pc EXCEPT ![j] = "running"]
  /\ UNCHANGED <<remaining, held, hold, wpc, seenDone, lock>>

(* submitPlane threw; releaseTeamHold settles the reserve id as failed.
   The code with the shared slot had no such step. *)
Refund(j) ==
  /\ pc[j] = "held" /\ lock = "none" /\ Break # "shared-slot"
  /\ held' = IF Break = "no-refund" THEN held ELSE Max(0, held - HeldBy(hold[j]))
  /\ ledger' = IF Break = "no-refund" THEN ledger
               ELSE Append(ledger, [kind |-> "release", req |-> hold[j]])
  /\ pc' = [pc EXCEPT ![j] = "failed"]
  /\ UNCHANGED <<remaining, slot, hold, wpc, seenDone, lock>>

(* finishTeamSpend: a job without a hold never reaches settleHold. The code with
   the shared slot sent it there. "check-before-lock" also reads the spend and
   release rows here, as the old settleHold did. *)
ChargesWithoutHold == Break \in {"shared-slot", "charge-without-hold"}

SettleStart(j, c) ==
  /\ pc[j] = "running" /\ wpc[j][c] = "idle"
  /\ seenDone' = [seenDone EXCEPT ![j][c] = Closed(Plat(j))]
  /\ wpc' = [wpc EXCEPT ![j][c] =
       IF HeldBy(Plat(j)) > 0 \/ ChargesWithoutHold THEN "started" ELSE "done"]
  /\ UNCHANGED <<remaining, held, ledger, slot, pc, hold, lock>>

SettleLock(j, c) ==
  /\ wpc[j][c] = "started" /\ lock = "none"
  /\ lock' = <<j, c>>
  /\ wpc' = [wpc EXCEPT ![j][c] = "locked"]
  /\ UNCHANGED <<remaining, held, ledger, slot, pc, hold, seenDone>>

(* The rest of the transaction. Callers may disagree on the outcome. *)
SettleApply(j, c, cost) ==
  /\ wpc[j][c] = "locked" /\ lock = <<j, c>>
  /\ LET done == IF Break = "check-before-lock" THEN seenDone[j][c] ELSE Closed(Plat(j))
         (* The old settleHold freed its own cost when it found no hold. *)
         mine == IF Break = "shared-slot" /\ HeldBy(Plat(j)) = 0 THEN HoldC ELSE HeldBy(Plat(j))
         heldAfter == Max(0, held - mine)
         floor == IF Break = "no-floor" THEN 0 ELSE Min(remaining, heldAfter)
     IN IF done \/ (mine = 0 /\ cost = 0)
          THEN UNCHANGED <<remaining, held, ledger>>
          ELSE /\ held' = heldAfter
               /\ remaining' = Max(remaining - cost, floor)
               /\ ledger' = Append(ledger,
                    [kind |-> IF cost > 0 THEN "spend" ELSE "release", req |-> Plat(j)])
  /\ lock' = "none"
  /\ wpc' = [wpc EXCEPT ![j][c] = "done"]
  /\ UNCHANGED <<slot, pc, hold, seenDone>>

Next ==
  \E j \in Jobs :
    \/ Hold(j) \/ SubmitOwnKey(j) \/ Bind(j) \/ Refund(j)
    \/ \E c \in Callers :
         SettleStart(j, c) \/ SettleLock(j, c) \/ \E cost \in Costs : SettleApply(j, c, cost)

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
(* The balance always covers what running jobs have held. *)
BalanceCoversHolds == remaining >= held /\ held >= 0

(* held_usd equals the holds that are neither spent nor released. *)
HeldMatchesOpenHolds == held = HoldC * Cardinality(OpenHolds)

(* One request is charged or refunded at most once. *)
AtMostOneSettle ==
  \A j \in Jobs : Cardinality(Rows({"spend", "release"}, Plat(j))) <= 1

(* Only a request that held team balance is charged to the team. *)
OnlyHeldJobsPay ==
  \A j \in Jobs : Rows({"spend"}, Plat(j)) # {} => Rows({"hold"}, Plat(j)) # {}

(* A job that was refunded or settled leaves no hold behind. *)
NoStrandedHold ==
  \A j \in Jobs :
    (pc[j] = "failed" \/ \E c \in Callers : wpc[j][c] = "done") =>
      /\ Closed(Reserve(j)) \/ Rows({"hold"}, Reserve(j)) = {}
      /\ Closed(Plat(j)) \/ Rows({"hold"}, Plat(j)) = {}

=============================================================================
