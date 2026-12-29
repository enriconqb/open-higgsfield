---------------------------- MODULE FlowSession ----------------------------
(* The design in src/flow/connection.ts and src/flow/generate.ts. One Vicend
   user, one browser profile, one server process. Everything that opens the
   profile waits in one per-user queue. The server can crash at any step. Job
   rows, stored files and the gallery are in the database, and the cooldown is
   in a file, so they survive it. The queue and list of followed runs do not.

   Assumed, not proved:
   - Playwright's browser ends with the server.
   - The price does not change in the moment between its check and the press.
   - Google's refusal ends no later than Vicend's cooldown.
   - The studio is opened again after a crash (Poll). *)

EXTENDS Integers, FiniteSets

CONSTANTS Jobs, Break   \* Break = "none", or one guard removed

VARIABLES
  up,        \* server process is running
  win,       \* login window is open; it outlives the server
  holder,    \* job, or "refresh", whose browser has the profile, or "none"
  linked,    \* the person has a connected account
  asked,     \* the person pressed Disconnect and it still waits in the queue
  cooling,   \* Google refuses runs as unusual activity
  known,     \* Vicend remembers that
  priceUp,   \* Flow now asks more than the button showed
  status,    \* api_jobs row: "new" means Generate was not pressed in the studio
  active,    \* runs this server process still follows
  step,      \* progress of the run in memory
  clicks,    \* times Generate was pressed in Flow for the job
  made,      \* Flow finished the files
  saved,     \* the files are stored and named in the job row
  gallery,   \* the job's files are in the Vicend gallery
  bad        \* history: promises broken

vars == <<up, win, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery, bad>>
world == <<up, win, linked, asked, priceUp>>

None == "none"
Terminal == {"completed", "failed"}

Init ==
  /\ up = TRUE /\ win = FALSE /\ holder = None /\ linked = FALSE /\ asked = FALSE
  /\ cooling = FALSE /\ known = FALSE /\ priceUp = FALSE /\ bad = {}
  /\ status = [j \in Jobs |-> "new"]
  /\ active = {}
  /\ step = [j \in Jobs |-> "idle"]
  /\ clicks = [j \in Jobs |-> 0]
  /\ made = [j \in Jobs |-> FALSE]
  /\ saved = [j \in Jobs |-> FALSE]
  /\ gallery = [j \in Jobs |-> FALSE]

End(j, s) ==
  /\ status' = [status EXCEPT ![j] = s] /\ active' = active \ {j}
  /\ step' = [step EXCEPT ![j] = "idle"]

OpenLogin ==
  /\ up /\ ~win /\ ~linked /\ holder = None /\ win' = TRUE
  /\ UNCHANGED <<up, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery, bad>>

CloseLogin ==
  /\ win /\ win' = FALSE /\ \E s \in BOOLEAN : linked' = s
  /\ UNCHANGED <<up, holder, asked, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery, bad>>

(* submitFlowGeneration: the row is written before the run is followed. *)
Submit(j) ==
  /\ up /\ linked /\ ~known /\ ~priceUp /\ status[j] = "new"
  /\ status' = [status EXCEPT ![j] = "queued"]
  /\ active' = active \cup {j}
  /\ step' = [step EXCEPT ![j] = "waiting"]
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, saved, gallery, bad>>

(* A run reaches the front of the queue and opens the browser, or stops. *)
Open(j) ==
  /\ up /\ step[j] = "waiting"
  /\ (Break = "no-queue" \/ holder = None)
  /\ IF linked /\ ~win /\ (~asked \/ Break = "ignore-disconnect") /\ (Break = "no-cooldown" \/ ~known)
     THEN /\ holder' = j /\ step' = [step EXCEPT ![j] = "open"]
          /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
          /\ UNCHANGED <<status, active>>
     ELSE End(j, "failed") /\ UNCHANGED <<holder, bad>>
  /\ UNCHANGED <<world, cooling, known, clicks, made, saved, gallery>>

(* Flow's price against the button's price, then the row, then the last look
   at Disconnect. The press follows at once. *)
CheckPrice(j) ==
  /\ up /\ step[j] = "open"
  /\ IF (priceUp /\ Break # "no-price-check") \/ (asked /\ Break # "ignore-disconnect")
     THEN End(j, "failed") /\ holder' = None
     ELSE /\ status' = [status EXCEPT ![j] = "submitting"]
          /\ step' = [step EXCEPT ![j] = "ready"] /\ UNCHANGED <<active, holder>>
  /\ UNCHANGED <<world, cooling, known, clicks, made, saved, gallery, bad>>

Click(j) ==
  /\ up /\ step[j] = "ready" /\ clicks[j] < 2
  /\ clicks' = [clicks EXCEPT ![j] = @ + 1]
  /\ step' = [step EXCEPT ![j] = "clicked"]
  /\ bad' = bad \cup (IF cooling THEN {"cooling"} ELSE {})
                \cup (IF ~linked \/ asked THEN {"unlinked"} ELSE {})
                \cup (IF priceUp THEN {"price"} ELSE {})
  /\ UNCHANGED <<world, holder, cooling, known, status, active, made, saved, gallery>>

(* Flow says no, or the time limit passes. After the limit Flow may still finish. *)
Refused(j) ==
  /\ up /\ step[j] = "clicked"
  /\ End(j, "failed") /\ holder' = None
  /\ \E c \in BOOLEAN : cooling' = (cooling \/ c) /\ known' = (known \/ c)
  /\ UNCHANGED <<world, clicks, made, saved, gallery, bad>>

(* Flow renders on Google's side, whether or not anyone still waits. *)
Render(j) ==
  /\ clicks[j] > 0 /\ ~made[j]
  /\ made' = [made EXCEPT ![j] = TRUE]
  /\ UNCHANGED <<world, holder, cooling, known, status, active, step, clicks, saved, gallery, bad>>

(* Store the files of this press. A partial result can come with a refusal. *)
Collect(j) ==
  /\ up /\ step[j] = "clicked"
  /\ \/ made[j] /\ UNCHANGED bad
     \/ /\ Break = "any-new-file" /\ ~made[j]
        /\ \E k \in Jobs \ {j} : made[k] /\ ~saved[k]
        /\ bad' = bad \cup {"wrong file"}
  /\ step' = [step EXCEPT ![j] = "saving"] /\ holder' = None
  /\ saved' = [saved EXCEPT ![j] = TRUE]
  /\ \E c \in BOOLEAN : cooling' = (cooling \/ c) /\ known' = (known \/ c)
  /\ UNCHANGED <<world, status, active, clicks, made, gallery>>

(* The gallery write can fail without saying so. *)
WriteGallery(j) ==
  /\ up /\ step[j] = "saving"
  /\ \E ok \in BOOLEAN : gallery' = [gallery EXCEPT ![j] = ok]
  /\ step' = [step EXCEPT ![j] = "written"]
  /\ UNCHANGED <<world, holder, cooling, known, status, active, clicks, made, saved, bad>>

(* deliver() reads the gallery back before it says "completed". *)
Complete(j) ==
  /\ up /\ step[j] = "written"
  /\ End(j, IF gallery[j] \/ Break = "trust-gallery" THEN "completed" ELSE "failed")
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, saved, gallery, bad>>

(* flowStatuses: a row nobody follows is delivered if its files are stored, and
   closed if not. It is never sent again. *)
Poll(j) ==
  /\ up /\ status[j] \notin Terminal \cup {"new"} /\ j \notin active
  /\ Break # "no-recovery"
  /\ IF Break = "resend-after-crash"
     THEN /\ status' = [status EXCEPT ![j] = "queued"] /\ active' = active \cup {j}
          /\ step' = [step EXCEPT ![j] = "waiting"] /\ UNCHANGED gallery
     ELSE IF saved[j] /\ Break # "forget-saved"
     THEN /\ status' = [status EXCEPT ![j] = "completed"]
          /\ gallery' = [gallery EXCEPT ![j] = TRUE] /\ UNCHANGED <<active, step>>
     ELSE status' = [status EXCEPT ![j] = "failed"] /\ UNCHANGED <<active, step, gallery>>
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, saved, bad>>

(* Never between the last look and the press: those are one step in the code. *)
AskDisconnect ==
  /\ up /\ linked /\ ~asked /\ \A j \in Jobs : step[j] # "ready"
  /\ asked' = TRUE
  /\ UNCHANGED <<up, win, holder, linked, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery, bad>>

(* It waits in the same queue, so a run already sent finishes first. *)
Disconnect ==
  /\ up /\ asked /\ (Break = "no-lock" \/ holder = None)
  /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
  /\ linked' = FALSE /\ win' = FALSE /\ asked' = FALSE
  /\ UNCHANGED <<up, holder, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery>>

PriceRises ==
  /\ ~priceUp /\ \A j \in Jobs : step[j] # "ready"
  /\ priceUp' = TRUE
  /\ UNCHANGED <<up, win, holder, linked, asked, cooling, known, status, active, step, clicks, made, saved, gallery, bad>>

CoolingEnds ==
  /\ cooling /\ cooling' = FALSE /\ known' = FALSE
  /\ UNCHANGED <<world, holder, status, active, step, clicks, made, saved, gallery, bad>>

(* flowCredits: reads the credits in its own browser, in the same queue. It ends
   by itself, at its time limit, or because a run arrived. *)
StartRefresh ==
  /\ up /\ linked /\ ~win /\ ~asked /\ (Break = "refresh-skips-queue" \/ holder = None)
  /\ \A j \in Jobs : step[j] # "waiting"
  /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
  /\ holder' = "refresh"
  /\ UNCHANGED <<world, cooling, known, status, active, step, clicks, made, saved, gallery>>

EndRefresh ==
  /\ holder = "refresh" /\ holder' = None
  /\ UNCHANGED <<world, cooling, known, status, active, step, clicks, made, saved, gallery, bad>>

Crash ==
  /\ up /\ up' = FALSE /\ holder' = None /\ active' = {} /\ asked' = FALSE
  /\ known' = (known /\ Break # "cooldown-in-memory")
  /\ step' = [j \in Jobs |-> "idle"]
  /\ UNCHANGED <<win, linked, cooling, priceUp, status, clicks, made, saved, gallery, bad>>

Restart ==
  /\ ~up /\ up' = TRUE
  /\ UNCHANGED <<win, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, saved, gallery, bad>>

Advance(j) ==
  Open(j) \/ CheckPrice(j) \/ Click(j) \/ Refused(j) \/ Collect(j) \/ WriteGallery(j) \/ Complete(j) \/ Poll(j)

Next ==
  \/ OpenLogin \/ CloseLogin \/ AskDisconnect \/ Disconnect
  \/ PriceRises \/ CoolingEnds \/ Crash \/ Restart \/ StartRefresh \/ EndRefresh
  \/ \E j \in Jobs : Submit(j) \/ Render(j) \/ Advance(j)

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Restart) /\ WF_vars(EndRefresh) /\ \A j \in Jobs : SF_vars(Advance(j))

OneBrowserPerProfile == ~(win /\ holder # None) /\ "two browsers" \notin bad
AtMostOneClick == \A j \in Jobs : clicks[j] <= 1
NoClickAfterDisconnect == "unlinked" \notin bad
NoClickWhileCooling == "cooling" \notin bad
NoClickAbovePrice == "price" \notin bad
OwnFilesOnly == "wrong file" \notin bad
CompletedIsInGallery == \A j \in Jobs : status[j] = "completed" => gallery[j]
DeliveredIsNotFailed == \A j \in Jobs : gallery[j] => status[j] # "failed"

(* Liveness: every submitted run reaches an end, also when the server crashes. *)
EveryRunEnds == \A j \in Jobs : (status[j] = "queued") ~> (status[j] \in Terminal)

(* Checked as violated on purpose: proves the model can deliver. *)
NeverDelivers == \A j \in Jobs : ~(status[j] = "completed" /\ gallery[j])
=============================================================================
