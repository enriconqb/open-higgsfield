---------------------------- MODULE FlowSession ----------------------------
(* Proposed design, not yet code. One Vicend user, one browser profile.
   Two browsers may want that profile: the plain login window, and the
   Playwright worker. The server can crash at any step, and both browsers
   outlive it. Job status is a database row, so it survives a crash. *)

EXTENDS Integers, FiniteSets

CONSTANTS Jobs, Break   \* Break = "none", or one guard removed

VARIABLES
  up,        \* server process is running
  win,       \* login window is open
  worker,    \* "off", "on", or "orphan" (its server died)
  signedIn,  \* the profile holds a Google session
  linked,    \* the user has not pressed Disconnect since the last login
  cooling,   \* Flow refused a submit, and the user has not resumed
  status,    \* api_jobs row
  mem,       \* worker progress held in memory: "none", "ready"
  clicks,    \* times Generate was pressed for the job
  bad        \* history: promises broken by a click

vars == <<up, win, worker, signedIn, linked, cooling, status, mem, clicks, bad>>

Active == {"submitting", "running"}
Busy == \E j \in Jobs : status[j] \in Active

Init ==
  /\ up = TRUE /\ win = FALSE /\ worker = "off" /\ signedIn = FALSE
  /\ linked = FALSE /\ cooling = FALSE /\ bad = {}
  /\ status = [j \in Jobs |-> "queued"]
  /\ mem = [j \in Jobs |-> "none"]
  /\ clicks = [j \in Jobs |-> 0]

(* The login button closes an idle worker first and is refused during a job. *)
OpenLogin ==
  /\ up /\ ~win /\ ~Busy
  /\ win' = TRUE /\ worker' = "off"
  /\ UNCHANGED <<up, signedIn, linked, cooling, status, mem, clicks, bad>>

(* The person may close it signed in or not, even while the server is down. *)
CloseLogin ==
  /\ win
  /\ win' = FALSE
  /\ \E s \in BOOLEAN : signedIn' = s /\ linked' = s
  /\ UNCHANGED <<up, worker, cooling, status, mem, clicks, bad>>

(* The process id on disk tells a restarted server that a browser is left. *)
StartWorker ==
  /\ up /\ worker # "on" /\ linked
  /\ (Break = "no-pid-file" \/ ~win)
  /\ worker' = "on"
  /\ UNCHANGED <<up, win, signedIn, linked, cooling, status, mem, clicks, bad>>

(* The row says "submitting" before the click, one job at a time. *)
Claim(j) ==
  /\ up /\ worker = "on" /\ signedIn /\ linked
  /\ (Break = "no-cooldown" \/ ~cooling)
  /\ status[j] = "queued" /\ ~Busy
  /\ status' = [status EXCEPT ![j] = "submitting"]
  /\ mem' = [mem EXCEPT ![j] = "ready"]
  /\ UNCHANGED <<up, win, worker, signedIn, linked, cooling, clicks, bad>>

Click(j) ==
  /\ up /\ mem[j] = "ready" /\ clicks[j] < 2
  /\ clicks' = [clicks EXCEPT ![j] = @ + 1]
  /\ bad' = bad \cup (IF cooling THEN {"cooling"} ELSE {})
                \cup (IF ~linked THEN {"unlinked"} ELSE {})
  /\ mem' = [mem EXCEPT ![j] = "clicked"]
  /\ UNCHANGED <<up, win, worker, signedIn, linked, cooling, status>>

Accepted(j) ==
  /\ up /\ mem[j] = "clicked"
  /\ status' = [status EXCEPT ![j] = "running"]
  /\ mem' = [mem EXCEPT ![j] = "none"]
  /\ UNCHANGED <<up, win, worker, signedIn, linked, cooling, clicks, bad>>

Refused(j) ==
  /\ up /\ mem[j] = "clicked"
  /\ status' = [status EXCEPT ![j] = "failed"]
  /\ mem' = [mem EXCEPT ![j] = "none"]
  /\ cooling' = TRUE
  /\ UNCHANGED <<up, win, worker, signedIn, linked, clicks, bad>>

Finish(j) ==
  /\ up /\ worker = "on" /\ status[j] = "running"
  /\ \E s \in {"completed", "failed"} : status' = [status EXCEPT ![j] = s]
  /\ UNCHANGED <<up, win, worker, signedIn, linked, cooling, mem, clicks, bad>>

Resume ==
  /\ up /\ cooling /\ cooling' = FALSE
  /\ UNCHANGED <<up, win, worker, signedIn, linked, status, mem, clicks, bad>>

SessionExpires ==
  /\ signedIn /\ signedIn' = FALSE
  /\ UNCHANGED <<up, win, worker, linked, cooling, status, mem, clicks, bad>>

(* Disconnect takes the same per-user lock as Claim..Accepted. *)
Disconnect ==
  /\ up /\ linked
  /\ (Break = "no-lock" \/ \A j \in Jobs : status[j] # "submitting")
  /\ linked' = FALSE /\ signedIn' = FALSE /\ win' = FALSE /\ worker' = "off"
  /\ status' = [j \in Jobs |-> IF status[j] = "queued" THEN "canceled"
                               ELSE IF status[j] = "running" THEN "unknown"
                               ELSE status[j]]
  /\ UNCHANGED <<up, cooling, mem, clicks, bad>>

Crash ==
  /\ up /\ up' = FALSE
  /\ worker' = IF worker = "on" THEN "orphan" ELSE worker
  /\ mem' = [j \in Jobs |-> "none"]
  /\ UNCHANGED <<win, signedIn, linked, cooling, status, clicks, bad>>

(* Nobody knows whether a "submitting" job was clicked, so it is never resent. *)
Restart ==
  /\ ~up /\ up' = TRUE
  /\ status' = [j \in Jobs |->
       IF status[j] # "submitting" THEN status[j]
       ELSE IF Break = "resend-after-crash" THEN "queued"
       ELSE IF Break = "no-recovery" THEN "submitting"
       ELSE "unknown"]
  /\ UNCHANGED <<win, worker, signedIn, linked, cooling, mem, clicks, bad>>

Next ==
  \/ OpenLogin \/ CloseLogin \/ StartWorker \/ Resume \/ SessionExpires
  \/ Disconnect \/ Crash \/ Restart
  \/ \E j \in Jobs : Claim(j) \/ Click(j) \/ Accepted(j) \/ Refused(j) \/ Finish(j)

Spec == Init /\ [][Next]_vars

OneBrowserPerProfile == ~(win /\ worker # "off")
AtMostOneClick == \A j \in Jobs : clicks[j] <= 1
NoClickAfterDisconnect == "unlinked" \notin bad
NoClickWhileCooling == "cooling" \notin bad
NoStuckSubmit == up => \A j \in Jobs : status[j] = "submitting" => mem[j] # "none"

(* Checked as violated on purpose: proves the model can finish a job. *)
NeverCompletes == \A j \in Jobs : status[j] # "completed"
=============================================================================
