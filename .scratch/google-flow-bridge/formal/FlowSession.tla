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
   - Disconnect does not arrive between the last look and the press.
   - Google's refusal is known to Vicend as soon as Google decides it.
   - Flow shows the image Vicend picked by its unique file name. Vicend checks
     the name and the number of images, not the picture in each slot.
   - The note, the "completed" row and the deletion on Disconnect are written.
     A failed write is only logged.
   - A batch counts as one result. After the last try, part of it is enough.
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
  rights,    \* the file that says the person confirmed Google's image rights
  agreed,    \* history: they did so for the account connected now
  priceUp,   \* Flow now asks more than the button showed
  status,    \* api_jobs row: "new" means Generate was not pressed in the studio
  active,    \* runs this server process still follows
  step,      \* progress of the run in memory
  clicks,    \* times Generate was pressed in Flow for the job
  made,      \* Flow finished the files
  sent,      \* Flow's ids for the files are noted on disk
  saved,     \* the files are stored and named in the job row
  gallery,   \* the job's files are in the Vicend gallery
  bad,       \* history: promises broken
  refused    \* history: jobs Flow said no to

vars == <<rights, agreed, up, win, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused>>
world == <<up, win, linked, asked, priceUp, rights, agreed>>

None == "none"
Terminal == {"completed", "failed"}

Init ==
  /\ rights = FALSE /\ agreed = FALSE
  /\ up = TRUE /\ win = FALSE /\ holder = None /\ linked = FALSE /\ asked = FALSE
  /\ cooling = FALSE /\ known = FALSE /\ priceUp = FALSE /\ bad = {} /\ refused = {}
  /\ status = [j \in Jobs |-> "new"]
  /\ active = {}
  /\ step = [j \in Jobs |-> "idle"]
  /\ clicks = [j \in Jobs |-> 0]
  /\ made = [j \in Jobs |-> FALSE]
  /\ sent = [j \in Jobs |-> FALSE]
  /\ saved = [j \in Jobs |-> FALSE]
  /\ gallery = [j \in Jobs |-> FALSE]

End(j, s) ==
  /\ status' = [status EXCEPT ![j] = s] /\ active' = active \ {j}
  /\ step' = [step EXCEPT ![j] = "idle"]

OpenLogin ==
  /\ up /\ ~win /\ ~linked /\ holder = None /\ win' = TRUE
  /\ UNCHANGED <<up, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

CloseLogin ==
  /\ win /\ win' = FALSE /\ \E s \in BOOLEAN : linked' = s
  /\ UNCHANGED <<up, holder, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

AgreeRights ==
  /\ up /\ linked /\ ~asked /\ ~rights /\ rights' = TRUE /\ agreed' = TRUE
  /\ UNCHANGED <<up, win, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused>>

(* submitFlowGeneration: the row is written before the run is followed. Every run
   here carries images, the case with the most promises. *)
Submit(j) ==
  /\ up /\ linked /\ ~known /\ ~priceUp /\ status[j] = "new"
  /\ rights
  /\ status' = [status EXCEPT ![j] = "queued"]
  /\ active' = active \cup {j}
  /\ step' = [step EXCEPT ![j] = "waiting"]
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, sent, saved, gallery, bad, refused>>

(* A run reaches the front of the queue and opens the browser, or stops. *)
Open(j) ==
  /\ up /\ step[j] = "waiting"
  /\ (Break = "no-queue" \/ holder = None)
  /\ IF linked /\ ~win /\ (~asked \/ Break = "ignore-disconnect") /\ (Break = "no-cooldown" \/ ~known)
        /\ (rights \/ Break = "no-rights-check")
     THEN /\ holder' = j /\ step' = [step EXCEPT ![j] = "open"]
          /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
          /\ UNCHANGED <<status, active>>
     ELSE End(j, "failed") /\ UNCHANGED <<holder, bad>>
  /\ UNCHANGED <<world, cooling, known, clicks, made, sent, saved, gallery, refused>>

(* attach() uploads the images and puts them in their slots. Flow may lose one or
   show another picture of the project. A run goes on only with exactly its own. *)
Attach(j) ==
  /\ up /\ step[j] = "open"
  /\ bad' = IF agreed THEN bad ELSE bad \cup {"no rights"}
  /\ \/ step' = [step EXCEPT ![j] = "attached"] /\ UNCHANGED <<status, active, holder>>
     \/ step' = [step EXCEPT ![j] = "mixed"] /\ UNCHANGED <<status, active, holder>>
     \/ End(j, "failed") /\ holder' = None
  /\ UNCHANGED <<world, cooling, known, clicks, made, sent, saved, gallery, refused>>

(* The images in the prompt box against the order, Flow's price against the button's price, then the row, then the last look
   at Disconnect. The press follows at once. *)
CheckPrice(j) ==
  /\ up /\ step[j] \in {"attached", "mixed"}
  /\ IF (step[j] = "mixed" /\ Break # "no-attachment-check")
        \/ (priceUp /\ Break # "no-price-check") \/ (asked /\ Break # "ignore-disconnect")
     THEN End(j, "failed") /\ holder' = None /\ UNCHANGED bad
     ELSE /\ status' = [status EXCEPT ![j] = "submitting"]
          /\ step' = [step EXCEPT ![j] = "ready"] /\ UNCHANGED <<active, holder>>
          /\ bad' = IF step[j] = "mixed" THEN bad \cup {"wrong image"} ELSE bad
  /\ UNCHANGED <<world, cooling, known, clicks, made, sent, saved, gallery, refused>>

(* Flow answers the press with the ids of what it will make. *)
Accept(j) ==
  /\ up /\ step[j] = "pressed"
  /\ sent' = [sent EXCEPT ![j] = Break # "no-note"]
  /\ step' = [step EXCEPT ![j] = "clicked"]
  /\ UNCHANGED <<world, holder, cooling, known, status, active, clicks, made, saved, gallery, bad, refused>>

Click(j) ==
  /\ up /\ step[j] = "ready" /\ clicks[j] < 2
  /\ clicks' = [clicks EXCEPT ![j] = @ + 1]
  /\ step' = [step EXCEPT ![j] = "pressed"]
  /\ bad' = bad \cup (IF cooling THEN {"cooling"} ELSE {})
                \cup (IF ~linked \/ asked THEN {"unlinked"} ELSE {})
                \cup (IF priceUp THEN {"price"} ELSE {})
  /\ UNCHANGED <<world, holder, cooling, known, status, active, made, sent, saved, gallery, refused>>

(* Flow says no, before or after it names the files. Nothing will be made. *)
Refused(j) ==
  /\ up /\ step[j] \in {"pressed", "clicked", "looking"} /\ ~made[j]
  /\ End(j, "failed") /\ holder' = None
  /\ sent' = [sent EXCEPT ![j] = FALSE] /\ refused' = refused \cup {j}
  /\ \E c \in BOOLEAN : cooling' = (cooling \/ c) /\ known' = (known \/ c)
  /\ UNCHANGED <<world, clicks, made, saved, gallery, bad>>

(* The render limit passes or the download fails. The browser closes; with the
   note, the run goes on to fetch the files in a new one. *)
Lose(j) ==
  /\ up /\ step[j] \in {"pressed", "clicked"} /\ holder' = None
  /\ IF sent[j]
     THEN step' = [step EXCEPT ![j] = "fetching"] /\ UNCHANGED <<status, active>>
     ELSE End(j, "failed")
  /\ UNCHANGED <<world, cooling, known, clicks, made, sent, saved, gallery, bad, refused>>

(* collectInFlow opens the project. It never presses Generate. *)
OpenFetch(j) ==
  /\ up /\ step[j] = "fetching" /\ holder = None /\ linked /\ ~win /\ ~asked
  /\ holder' = j /\ step' = [step EXCEPT ![j] = "looking"]
  /\ UNCHANGED <<world, cooling, known, status, active, clicks, made, sent, saved, gallery, bad, refused>>

Fetch(j) ==
  /\ up /\ step[j] = "looking" /\ made[j] /\ holder' = None
  /\ saved' = [saved EXCEPT ![j] = TRUE] /\ step' = [step EXCEPT ![j] = "saving"]
  /\ UNCHANGED <<world, cooling, known, status, active, clicks, made, sent, gallery, bad, refused>>

(* The tries are used up. The note stays, so Check again can go on. A fetch that
   waits in the queue keeps waiting, unless the person disconnects. *)
GiveUp(j) ==
  /\ up /\ \/ step[j] = "looking"
           \/ step[j] = "fetching" /\ (asked \/ ~linked)
  /\ End(j, "failed") /\ holder' = IF step[j] = "looking" THEN None ELSE holder
  /\ UNCHANGED <<world, cooling, known, clicks, made, sent, saved, gallery, bad, refused>>

CheckAgain(j) ==
  /\ up /\ linked /\ status[j] = "failed" /\ sent[j] /\ j \notin active
  /\ active' = active \cup {j} /\ step' = [step EXCEPT ![j] = "fetching"]
  /\ status' = IF Break = "check-again-stays-failed" THEN status ELSE [status EXCEPT ![j] = "submitting"]
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, sent, saved, gallery, bad, refused>>

(* Flow renders on Google's side, whether or not anyone still waits. *)
Render(j) ==
  /\ clicks[j] > 0 /\ ~made[j] /\ j \notin refused
  /\ made' = [made EXCEPT ![j] = TRUE]
  /\ UNCHANGED <<world, holder, cooling, known, status, active, step, clicks, sent, saved, gallery, bad, refused>>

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
  /\ UNCHANGED <<world, status, active, clicks, made, sent, gallery, refused>>

(* The gallery write can fail without saying so. *)
WriteGallery(j) ==
  /\ up /\ step[j] = "saving"
  /\ \E ok \in BOOLEAN : gallery' = [gallery EXCEPT ![j] = ok]
  /\ step' = [step EXCEPT ![j] = "written"]
  /\ UNCHANGED <<world, holder, cooling, known, status, active, clicks, made, sent, saved, bad, refused>>

(* deliver() reads the gallery back before it says "completed". *)
Complete(j) ==
  /\ up /\ step[j] = "written"
  /\ End(j, IF gallery[j] \/ Break = "trust-gallery" THEN "completed" ELSE "failed")
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, sent, saved, gallery, bad, refused>>

(* flowStatuses: a row nobody follows is delivered if its files are stored, and
   fetched if Flow named them, and closed otherwise. It is never sent again. *)
Poll(j) ==
  /\ up /\ status[j] \notin Terminal \cup {"new"} /\ j \notin active
  /\ Break # "no-recovery"
  /\ IF Break = "resend-after-crash"
     THEN /\ status' = [status EXCEPT ![j] = "queued"] /\ active' = active \cup {j}
          /\ step' = [step EXCEPT ![j] = "waiting"] /\ UNCHANGED gallery
     ELSE IF saved[j] /\ Break # "forget-saved"
     THEN /\ status' = [status EXCEPT ![j] = "completed"]
          /\ gallery' = [gallery EXCEPT ![j] = TRUE] /\ UNCHANGED <<active, step>>
     ELSE IF sent[j]
     THEN /\ active' = active \cup {j} /\ step' = [step EXCEPT ![j] = "fetching"]
          /\ UNCHANGED <<status, gallery>>
     ELSE status' = [status EXCEPT ![j] = "failed"] /\ UNCHANGED <<active, step, gallery>>
  /\ UNCHANGED <<world, holder, cooling, known, clicks, made, sent, saved, bad, refused>>

(* Never between the last look and the press: those are one step in the code. *)
AskDisconnect ==
  /\ up /\ (linked \/ win) /\ ~asked /\ \A j \in Jobs : step[j] # "ready"
  /\ asked' = TRUE
  /\ UNCHANGED <<up, win, holder, linked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

(* It waits in the same queue, so a run already sent finishes first. *)
Disconnect ==
  /\ up /\ asked /\ (Break = "no-lock" \/ holder = None)
  /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
  /\ linked' = FALSE /\ win' = FALSE /\ asked' = FALSE /\ rights' = FALSE /\ agreed' = FALSE
  /\ known' = (known /\ Break # "disconnect-forgets-cooldown")
  /\ UNCHANGED <<up, holder, cooling, priceUp, status, active, step, clicks, made, sent, saved, gallery, refused>>

(* Google ended the session. Vicend notices when it next opens the browser. *)
SignedOut ==
  /\ up /\ linked /\ holder = None
  /\ linked' = FALSE /\ agreed' = FALSE /\ rights' = (rights /\ Break = "expiry-keeps-rights")
  /\ UNCHANGED <<up, win, holder, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused>>

PriceRises ==
  /\ ~priceUp /\ \A j \in Jobs : step[j] # "ready"
  /\ priceUp' = TRUE
  /\ UNCHANGED <<up, win, holder, linked, asked, cooling, known, status, active, step, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

CoolingEnds ==
  /\ cooling /\ cooling' = FALSE /\ known' = FALSE
  /\ UNCHANGED <<world, holder, status, active, step, clicks, made, sent, saved, gallery, bad, refused>>

(* flowCredits: reads the credits in its own browser, in the same queue. It ends
   by itself, at its time limit, or because a run arrived. *)
StartRefresh ==
  /\ up /\ linked /\ ~win /\ ~asked /\ (Break = "refresh-skips-queue" \/ holder = None)
  /\ \A j \in Jobs : step[j] # "waiting"
  /\ bad' = IF holder # None THEN bad \cup {"two browsers"} ELSE bad
  /\ holder' = "refresh"
  /\ UNCHANGED <<world, cooling, known, status, active, step, clicks, made, sent, saved, gallery, refused>>

EndRefresh ==
  /\ holder = "refresh" /\ holder' = None
  /\ UNCHANGED <<world, cooling, known, status, active, step, clicks, made, sent, saved, gallery, bad, refused>>

Crash ==
  /\ up /\ up' = FALSE /\ holder' = None /\ active' = {} /\ asked' = FALSE
  /\ known' = (known /\ Break # "cooldown-in-memory")
  /\ step' = [j \in Jobs |-> "idle"]
  /\ UNCHANGED <<win, linked, cooling, priceUp, status, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

Restart ==
  /\ ~up /\ up' = TRUE
  /\ UNCHANGED <<win, holder, linked, asked, cooling, known, priceUp, status, active, step, clicks, made, sent, saved, gallery, bad, refused, rights, agreed>>

Advance(j) ==
  Open(j) \/ Attach(j) \/ CheckPrice(j) \/ Click(j) \/ Accept(j) \/ Refused(j) \/ Lose(j) \/ OpenFetch(j) \/ Fetch(j)
  \/ GiveUp(j) \/ Collect(j) \/ WriteGallery(j) \/ Complete(j) \/ Poll(j)

Next ==
  \/ OpenLogin \/ CloseLogin \/ AgreeRights \/ SignedOut \/ AskDisconnect \/ Disconnect
  \/ PriceRises \/ CoolingEnds \/ Crash \/ Restart \/ StartRefresh \/ EndRefresh
  \/ \E j \in Jobs : Submit(j) \/ Render(j) \/ CheckAgain(j) \/ Advance(j)

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ WF_vars(Restart) /\ WF_vars(EndRefresh) /\ \A j \in Jobs : SF_vars(Advance(j))

(* Each step that can go right does so in the end, and the person presses Check again. *)
FetchSpec == FairSpec /\ WF_vars(Disconnect) /\ WF_vars(CloseLogin) /\ \A j \in Jobs :
  /\ WF_vars(Render(j)) /\ SF_vars(OpenFetch(j)) /\ SF_vars(Fetch(j)) /\ SF_vars(CheckAgain(j))
  /\ SF_vars(WriteGallery(j) /\ gallery'[j])

OneBrowserPerProfile == ~(win /\ holder # None) /\ "two browsers" \notin bad
AtMostOneClick == \A j \in Jobs : clicks[j] <= 1
NoClickAfterDisconnect == "unlinked" \notin bad
NoClickWhileCooling == "cooling" \notin bad
NoClickAbovePrice == "price" \notin bad
OwnImagesOnly == "wrong image" \notin bad
NoUploadWithoutRights == "no rights" \notin bad
OwnFilesOnly == "wrong file" \notin bad
CompletedIsInGallery == \A j \in Jobs : status[j] = "completed" => gallery[j]
DeliveredIsNotFailed == \A j \in Jobs : gallery[j] /\ j \notin active => status[j] # "failed"

(* The server may crash any number of times, but not forever. *)
StaysUpInTheEnd == <>[]up

(* Liveness: every submitted run reaches an end, also when the server crashes. *)
EveryRunEnds == StaysUpInTheEnd => \A j \in Jobs : (status[j] = "queued") ~> (status[j] \in Terminal)

(* Once Flow has named the files, they reach the gallery, whatever fails or
   crashes on the way, unless Flow refuses or the person disconnects. *)
PaidReachesGallery == StaysUpInTheEnd => \A j \in Jobs :
  (step[j] = "clicked") ~> (gallery[j] \/ j \in refused \/ ~linked)

(* Checked as violated on purpose: proves the model can deliver. *)
NeverDelivers == \A j \in Jobs : ~(status[j] = "completed" /\ gallery[j])
=============================================================================
