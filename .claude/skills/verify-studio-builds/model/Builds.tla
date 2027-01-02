------------------------------- MODULE Builds -------------------------------
(***************************************************************************)
(* How one show's production builds go out and settle in Starpod Studio.   *)
(*                                                                         *)
(* Code: apps/starpod.dev/src/server/publish.ts (deploy, takeOffline,      *)
(* refreshDeployment, serving, outOfPlace, syncWithPlan, redeployIfStale)  *)
(* and src/server/db/store.ts (the writes they make).                      *)
(*                                                                         *)
(* One action is one database statement or one call to the host. Anything  *)
(* else may happen between two of them. Each action names its code.        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Publishes,   \* how many times the owner presses Publish
  PlanChanges, \* how many times the plan ends or starts again
  Episodes,    \* how many new episodes appear in the feed
  Updates,     \* how many rebuilds are asked for directly (Update from feed, a domain change)
  Faults,      \* how many crashes, lost requests, failed builds and stalls past the lease, in all
  SendsLandInLease, \* TRUE: a request reaches the host, or is lost, before the submit lock can be taken over
  Broken       \* "" for the code as it is, or the name of one deliberate break (see check.mjs)

VARIABLES
  live,      \* canGoLive(show.plan)
  feed,      \* the newest episode in the feed
  published, \* show.publication, as the row whose build it names; 0 for none
  counter,   \* show.buildSeq
  lock,      \* show.submitLock: who holds it, and whether its lease ran out
  rows,      \* the deployment table's production rows, in created_at order, with the host's side of each
  landed,    \* the rows whose build the host accepted, in the order it did
  served,    \* the row whose build visitors get; 0 for the "not live yet" placeholder
  pc, at,    \* where each request is, and what it has read
  syncDue,   \* a billing event was saved, and its syncAfterBilling has not started
  left       \* what may still happen, of the constants above

vars == <<live, feed, published, counter, lock, rows, landed, served, pc, at, syncDue, left>>

Publishers == {"publish1", "publish2"}
\* hourly: the cron. other: a billing sync, an Update from feed or a domain's rebuild.
Requests == Publishers \cup {"hourly", "other"}

Nothing == [kind |-> "none", rebuild |-> FALSE, looked |-> FALSE, from |-> 0, feed |-> 0, row |-> 0, seen |-> 0, build |-> 0]

Init ==
  /\ live = TRUE /\ feed = 1 /\ published = 0 /\ counter = 0
  /\ lock = [by |-> "nobody", lapsed |-> FALSE]
  /\ rows = <<>> /\ landed = <<>> /\ served = 0
  /\ pc = [p \in Requests |-> "idle"] /\ at = [p \in Requests |-> Nothing]
  /\ syncDue = FALSE
  /\ left = [publishes |-> Publishes, plan |-> PlanChanges, episodes |-> Episodes, updates |-> Updates, faults |-> Faults]

-----------------------------------------------------------------------------
(* What the code works out from what it read *)

SeqOf(r) == IF r = 0 THEN 0 ELSE rows[r].seq
BuildOf(r) == IF r = 0 THEN 0 ELSE rows[r].build
Building(r) == rows[r].state = "building"
AnyBuilding == \E r \in DOMAIN rows : Building(r)

\* serving(): what the host says production is, against the first `seen` rows and the publication `pub`.
\* The caller has already stopped if one of those rows was building, so none of them changes any more.
Serving(seen, pub) ==
  IF landed = <<>> THEN "unsettled"
  ELSE LET target == landed[Len(landed)] IN
    CASE rows[target].host = "building" -> "unsettled"
      [] rows[target].host = "failed" -> "failed"
      [] OTHER ->
        IF served > seen THEN "other"
        ELSE IF rows[served].kind = "offline" THEN "offline"
        ELSE IF rows[served].state = "ready" /\ pub # 0 /\ rows[served].build = BuildOf(pub) THEN "published"
        ELSE "other"

\* Break: go by Studio's own newest ready row rather than what the host says.
OwnRecords(pub) ==
  LET ready == {r \in DOMAIN rows : rows[r].state = "ready"} IN
  IF ready = {} THEN "unsettled"
  ELSE LET last == CHOOSE r \in ready : \A s \in ready : s <= r IN
    IF rows[last].kind = "offline" THEN "offline" ELSE IF last = pub THEN "published" ELSE "other"

Asked(seen, pub) == IF Broken = "trust-own-records" THEN OwnRecords(pub) ELSE Serving(seen, pub)

\* mayServe()
MayServe ==
  \/ published # 0
  \/ \E r \in DOMAIN rows : rows[r].state \in {"building", "ready"} \/ (rows[r].state = "error" /\ ~rows[r].recorded)

-----------------------------------------------------------------------------
(* Moving a request along *)

Go(p, where) == pc' = [pc EXCEPT ![p] = where]
Stop(p) == Go(p, "idle") /\ at' = [at EXCEPT ![p] = Nothing]
Free == [by |-> "nobody", lapsed |-> FALSE]
Fault == left.faults > 0 /\ left' = [left EXCEPT !.faults = @ - 1]

\* releaseLock(), in deploy()'s and takeOffline()'s finally
Release(p) ==
  /\ pc[p] = "release"
  /\ lock' = IF lock.by = p THEN Free ELSE lock
  /\ Stop(p)
  /\ UNCHANGED <<live, feed, published, counter, rows, landed, served, syncDue, left>>

-----------------------------------------------------------------------------
(* What starts a build *)

\* POST publish, then deploy()'s first canGoLive and readEpisodes
PressPublish(p) ==
  /\ p \in Publishers /\ pc[p] = "idle" /\ left.publishes > 0 /\ live
  /\ (p = "publish2" => pc["publish1"] # "idle") \* the two are alike
  /\ left' = [left EXCEPT !.publishes = @ - 1]
  /\ at' = [at EXCEPT ![p] = [Nothing EXCEPT !.kind = "site", !.feed = feed]]
  /\ Go(p, "lock")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue>>

\* rebuildPublished(show) called directly: update.ts, and domains.ts once an address changes
AskForRebuild ==
  /\ pc["other"] = "idle" /\ left.updates > 0 /\ live /\ published # 0
  /\ left' = [left EXCEPT !.updates = @ - 1]
  /\ at' = [at EXCEPT !["other"] = [Nothing EXCEPT !.kind = "site", !.rebuild = TRUE, !.from = published, !.feed = feed]]
  /\ Go("other", "lock")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue>>

\* syncWithPlan() and the hourly pass read the show: an ended plan goes to takeOffline, a live one
\* is compared with what is served. The hourly pass has read the feed by then.
LookAtShow(p) ==
  /\ pc[p] = "idle"
  /\ \/ p = "hourly" /\ UNCHANGED syncDue
     \/ p = "other" /\ syncDue /\ syncDue' = FALSE
  /\ IF live
     THEN /\ published # 0
          /\ at' = [at EXCEPT ![p] = [Nothing EXCEPT !.kind = "site", !.rebuild = TRUE, !.looked = TRUE, !.from = published, !.feed = feed]]
          /\ Go(p, "look-rows")
     ELSE /\ at' = [at EXCEPT ![p] = [Nothing EXCEPT !.kind = "offline"]]
          /\ Go(p, "lock")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, left>>

\* redeployIfStale() and syncWithPlan(): deploymentsOf
LookAtRows(p) ==
  /\ pc[p] = "look-rows"
  /\ IF AnyBuilding THEN Stop(p)
     ELSE Go(p, "look-host") /\ at' = [at EXCEPT ![p].seen = Len(rows)]
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue, left>>

\* outOfPlace(), then rebuildPublished(show). Only the hourly pass also compares the feed.
\* It builds from the read it compared. (If the host said the feed hasn't changed since the read the site was built
\* from, it reads again: a newer episode is all that could differ, and not having it is the harder case.)
\* The waits of rebuilds.ts (retryDue), and an edit's wait for a second read, only put this off to a later pass.
Settling == 99 \* for `seen`: one of the rows was building
Stale(p) ==
  LET replaced == at[p].seen # Settling /\ Asked(at[p].seen, at[p].from) \notin {"unsettled", "published"}
      newEpisode == p = "hourly" /\ rows[at[p].from].feed # at[p].feed
  IN replaced \/ newEpisode
LookAtHost(p) ==
  /\ pc[p] = "look-host"
  /\ IF Stale(p) THEN Go(p, "lock") /\ UNCHANGED at ELSE Stop(p)
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue, left>>

-----------------------------------------------------------------------------
(* Under the submit lock: deploy() and takeOffline() *)

\* takeLock(). A Publish waits (or gives up as Busy); the rest give up at once.
TakeLock(p) ==
  /\ pc[p] = "lock"
  /\ IF lock.by = "nobody" \/ (lock.lapsed /\ Broken # "lease-never-lapses")
     THEN lock' = [by |-> p, lapsed |-> FALSE] /\ UNCHANGED at
          /\ Go(p, IF Broken = "publication-before-builds" /\ at[p].kind = "site" THEN "check-show" ELSE "check-rows")
     ELSE Stop(p) /\ UNCHANGED lock
  /\ UNCHANGED <<live, feed, published, counter, rows, landed, served, syncDue, left>>

\* deploymentsOf(). For a rebuild, `ahead`: a newer Publish, or this same rebuild, is building.
CheckRows(p) ==
  /\ pc[p] = "check-rows"
  /\ LET next == IF Broken = "publication-before-builds" /\ at[p].kind = "site" THEN "number" ELSE "check-show"
         ahead == \E r \in DOMAIN rows : Building(r) /\ rows[r].kind = "site" /\ rows[r].seq >= SeqOf(at[p].from)
     IN CASE at[p].kind = "offline" ->
               \* mayServe(), and serving()'s first line
               IF MayServe /\ ~AnyBuilding
               THEN Go(p, "check-show") /\ at' = [at EXCEPT ![p].seen = Len(rows)]
               ELSE Go(p, "release") /\ UNCHANGED at
          [] at[p].rebuild /\ ahead /\ Broken # "no-ahead-check" -> Go(p, "release") /\ UNCHANGED at
          [] OTHER -> Go(p, next) /\ at' = [at EXCEPT ![p].seen = IF ~at[p].looked THEN 0 ELSE IF AnyBuilding THEN Settling ELSE Len(rows)]
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue, left>>

\* getShow(): the plan again and, for a rebuild, that its settings are still the published ones
CheckShow(p) ==
  /\ pc[p] = "check-show"
  /\ LET next == IF Broken = "publication-before-builds" THEN "check-rows"
                 ELSE IF at[p].looked /\ Broken # "resend-published" THEN "look-again" ELSE "number"
         \* The hourly pass's read may be older than one published since (publishedSince), so that one stays.
         \* It is part of the same check as LookAgain, so the mistake that leaves that out leaves this out too.
         stop == \/ ~live
                 \/ at[p].rebuild /\ SeqOf(published) # SeqOf(at[p].from)
                 \/ p = "hourly" /\ published # at[p].from /\ Broken # "resend-published"
     IN IF at[p].kind = "offline" THEN Go(p, IF live THEN "release" ELSE "check-host") /\ UNCHANGED at
        ELSE IF stop THEN Go(p, "release") /\ UNCHANGED at
        ELSE Go(p, next) /\ at' = [at EXCEPT ![p].from = IF at[p].rebuild THEN published ELSE 0]
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, syncDue, left>>

\* ifStill(): a rebuild that Studio starts by itself looks again, as the same one may have been published
LookAgain(p) ==
  /\ pc[p] = "look-again"
  /\ Go(p, IF Stale(p) THEN "number" ELSE "release")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue, left>>

\* The `check` that a Publish or an Update from feed brings: past the day's limit it throws, and
\* nothing is recorded. The count is not modeled, so it may happen to any of them.
OverLimit(p) ==
  /\ pc[p] = "number" /\ ~at[p].looked
  /\ Go(p, "release")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue, left>>

\* takeOffline() asks the host what is served
CheckHost(p) ==
  /\ pc[p] = "check-host"
  /\ Go(p, IF Asked(at[p].seen, published) \in {"unsettled", "offline"} THEN "release" ELSE "save")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue, left>>

\* nextBuildSeq()
TakeNumber(p) ==
  /\ pc[p] = "number"
  /\ counter' = counter + 1
  /\ at' = [at EXCEPT ![p].build = counter + 1]
  /\ Go(p, "save")
  /\ UNCHANGED <<live, feed, published, lock, rows, landed, served, syncDue, left>>

\* saveDeployment(): the pending row, before the host hears of the build
SavePending(p) ==
  /\ pc[p] = "save"
  /\ rows' = Append(rows, [
       kind |-> at[p].kind,
       build |-> at[p].build,
       seq |-> IF at[p].kind = "offline" THEN 0 ELSE IF at[p].rebuild THEN SeqOf(at[p].from) ELSE at[p].build,
       rebuild |-> at[p].rebuild,
       feed |-> at[p].feed,
       state |-> "building", \* what Studio has: building, ready, error or deleted
       recorded |-> FALSE,   \* under the host's id, not `pending:`
       offered |-> FALSE,    \* publishIfNewer has run for it
       host |-> "unsent"])   \* the host's side: unsent, on its way, lost, building, ready or failed
  /\ at' = [at EXCEPT ![p].row = Len(rows) + 1]
  /\ Go(p, IF Broken = "no-renewal" THEN "check-plan" ELSE "renew")
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, syncDue, left>>

\* renewLock(): lands while no one else took the lock, even if the lease ran out
Renew(p) ==
  /\ pc[p] = "renew"
  /\ IF lock.by = p THEN lock' = [lock EXCEPT !.lapsed = FALSE] /\ Go(p, "check-plan")
     ELSE UNCHANGED lock /\ Go(p, "delete")
  /\ UNCHANGED <<live, feed, published, counter, rows, landed, served, at, syncDue, left>>

\* getShow(): the plan once more, as close to the host as it gets
CheckPlan(p) ==
  /\ pc[p] = "check-plan"
  /\ Go(p, IF live = (at[p].kind = "site") THEN "send" ELSE "delete")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue, left>>

\* deleteDeployment() of a pending row that was never sent
DeletePending(p) ==
  /\ pc[p] = "delete"
  /\ rows' = [rows EXCEPT ![at[p].row].state = "deleted"]
  /\ Go(p, "release")
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, at, syncDue, left>>

\* platform.hosting.deploy() or takeOffline() goes out
Send(p) ==
  /\ pc[p] = "send"
  /\ rows' = [rows EXCEPT ![at[p].row].host = "on its way"]
  /\ Go(p, "answer")
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, at, syncDue, left>>

\* The host answered, or the request was lost or refused: then the pending row stays
HearAnswer(p) ==
  /\ pc[p] = "answer"
  /\ rows[at[p].row].host \notin {"unsent", "on its way"}
  /\ Go(p, IF rows[at[p].row].host = "lost" THEN "release" ELSE "record")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue, left>>

\* The host call throws though the host has the request, or will: the answer was lost, or timed out.
\* The pending row stays, for refreshDeployment to find the build by.
AnswerLost(p) ==
  /\ pc[p] = "answer" /\ Fault
  /\ rows[at[p].row].host # "lost"
  /\ SendsLandInLease => rows[at[p].row].host # "on its way"
  /\ Go(p, IF Broken = "delete-on-throw" THEN "delete" ELSE "release")
  /\ UNCHANGED <<live, feed, published, counter, lock, rows, landed, served, at, syncDue>>

\* recordSubmitted()'s batch. `on conflict do nothing`: refreshDeployment may have found it first.
Record(p) ==
  /\ pc[p] = "record"
  /\ rows' = [rows EXCEPT ![at[p].row].recorded = TRUE]
  /\ Go(p, "release")
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, at, syncDue, left>>

RequestStep(p) ==
  \/ LookAtRows(p) \/ LookAtHost(p) \/ TakeLock(p) \/ CheckRows(p) \/ CheckShow(p) \/ LookAgain(p) \/ CheckHost(p)
  \/ TakeNumber(p) \/ SavePending(p) \/ Renew(p) \/ CheckPlan(p) \/ DeletePending(p)
  \/ Send(p) \/ HearAnswer(p) \/ Record(p) \/ Release(p)

-----------------------------------------------------------------------------
(* The host *)

Position(r) == CHOOSE i \in DOMAIN landed : landed[i] = r

HostAccepts(r) ==
  /\ rows[r].host = "on its way"
  /\ rows' = [rows EXCEPT ![r].host = "building"]
  /\ landed' = Append(landed, r)
  /\ UNCHANGED <<live, feed, published, counter, lock, served, pc, at, syncDue, left>>

\* A build that finishes goes to production. If one accepted later is there already, the host may
\* keep that one or not: both are checked.
BuildWorks(r) ==
  /\ rows[r].host = "building"
  /\ rows' = [rows EXCEPT ![r].host = "ready"]
  /\ served' \in (IF served # 0 /\ Position(served) > Position(r) THEN {served, r} ELSE {r})
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, pc, at, syncDue, left>>

-----------------------------------------------------------------------------
(* refreshDeployment(), from an open settings page or the hourly pass *)

\* findDeployment() finds a build whose answer was lost, and recordSubmitted() records it
FindLost(r) ==
  /\ Building(r) /\ ~rows[r].recorded /\ rows[r].host \in {"building", "ready", "failed"}
  /\ rows' = [rows EXCEPT ![r].recorded = TRUE]
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, pc, at, syncDue, left>>

\* PENDING_MS on, and not on the host. A request is over by then (Assumption 2 in SKILL.md).
GiveUpOn(r) ==
  /\ Building(r) /\ ~rows[r].recorded /\ rows[r].host \in {"unsent", "lost"}
  /\ \A p \in Requests : at[p].row # r
  /\ rows' = [rows EXCEPT ![r].state = "error"]
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, pc, at, syncDue, left>>

Newer(r) ==
  \/ published = 0
  \/ rows[r].seq > rows[published].seq
  \/ rows[r].seq = rows[published].seq /\ rows[r].build > rows[published].build

\* publishIfNewer(), once deploymentStatus() says ready
PublishIfNewer(r) ==
  /\ Building(r) /\ rows[r].recorded /\ rows[r].host = "ready" /\ rows[r].kind = "site"
  /\ published' = IF Newer(r) \/ Broken = "publish-any" THEN r ELSE published
  /\ rows' = [rows EXCEPT ![r].offered = TRUE]
  /\ UNCHANGED <<live, feed, counter, lock, landed, served, pc, at, syncDue, left>>

\* moveDeployment(id, 'building', next), after publishIfNewer() for a build that is ready
\* A build deleted at the host before it finished is one that failed: visitors never get it, and
\* refreshDeployment() settles it as an error, once it has been out for PENDING_MS
Settle(r) ==
  /\ Building(r) /\ rows[r].recorded /\ rows[r].host \in {"ready", "failed"}
  /\ rows[r].host = "ready" /\ rows[r].kind = "site" => rows[r].offered \/ Broken = "settle-before-publish"
  /\ rows' = [rows EXCEPT ![r].state = IF rows[r].host = "ready" THEN "ready" ELSE "error"]
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, pc, at, syncDue, left>>

-----------------------------------------------------------------------------
(* The world *)

\* changePlan() saves the plan without the submit lock; the webhook then runs syncAfterBilling
PlanChangesNow ==
  /\ left.plan > 0 /\ left' = [left EXCEPT !.plan = @ - 1]
  /\ live' = ~live /\ syncDue' = TRUE
  /\ UNCHANGED <<feed, published, counter, lock, rows, landed, served, pc, at>>

NewEpisode ==
  /\ left.episodes > 0 /\ left' = [left EXCEPT !.episodes = @ - 1]
  /\ feed' = feed + 1
  /\ UNCHANGED <<live, published, counter, lock, rows, landed, served, pc, at, syncDue>>

\* A function that is killed, or throws. Its lock stays until the lease runs out.
Crash(p) ==
  /\ pc[p] # "idle" /\ Fault /\ Stop(p)
  /\ lock' = IF lock.by = p THEN [lock EXCEPT !.by = "a dead request"] ELSE lock
  /\ UNCHANGED <<live, feed, published, counter, rows, landed, served, syncDue>>

RequestLost(r) ==
  /\ rows[r].host = "on its way" /\ Fault
  /\ rows' = [rows EXCEPT ![r].host = "lost"]
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, pc, at, syncDue>>

BuildFails(r) ==
  /\ rows[r].host = "building" /\ Fault
  /\ rows' = [rows EXCEPT ![r].host = "failed"]
  /\ UNCHANGED <<live, feed, published, counter, lock, landed, served, pc, at, syncDue>>

MayLapse ==
  /\ lock.by # "nobody" /\ ~lock.lapsed
  /\ SendsLandInLease =>
       /\ \A r \in DOMAIN rows : rows[r].host # "on its way"
       /\ lock.by \in Requests => pc[lock.by] \notin {"check-plan", "send"}

Lapsed == lock' = [lock EXCEPT !.lapsed = TRUE] /\ UNCHANGED <<live, feed, published, counter, rows, landed, served, pc, at, syncDue>>
DeadLockLapses == MayLapse /\ lock.by = "a dead request" /\ Lapsed /\ UNCHANGED left
\* LOCK_MS pass while a request that holds the lock is still going
Stall == MayLapse /\ lock.by \in Requests /\ Fault /\ Lapsed

-----------------------------------------------------------------------------
Next ==
  \/ \E p \in Requests : PressPublish(p)
  \/ \E p \in Requests : LookAtShow(p)
  \/ \E p \in Requests : RequestStep(p)
  \/ \E p \in Requests : OverLimit(p)
  \/ \E p \in Requests : AnswerLost(p)
  \/ \E p \in Requests : Crash(p)
  \/ AskForRebuild
  \/ \E r \in DOMAIN rows : HostAccepts(r)
  \/ \E r \in DOMAIN rows : BuildWorks(r)
  \/ \E r \in DOMAIN rows : BuildFails(r)
  \/ \E r \in DOMAIN rows : RequestLost(r)
  \/ \E r \in DOMAIN rows : FindLost(r)
  \/ \E r \in DOMAIN rows : GiveUpOn(r)
  \/ \E r \in DOMAIN rows : PublishIfNewer(r)
  \/ \E r \in DOMAIN rows : Settle(r)
  \/ PlanChangesNow \/ NewEpisode \/ DeadLockLapses \/ Stall

\* What does not depend on luck goes on happening: the cron runs, requests end, builds finish.
MaxRows == 12
Fairness ==
  /\ \A p \in Requests : WF_vars(RequestStep(p))
  /\ WF_vars(LookAtShow("hourly"))
  /\ WF_vars(DeadLockLapses)
  \* Each of these happens once to a row, so doing any of them often enough does them all
  /\ WF_vars(\E r \in DOMAIN rows : HostAccepts(r) \/ BuildWorks(r) \/ FindLost(r) \/ GiveUpOn(r) \/ Settle(r))
  /\ WF_vars(\E r \in DOMAIN rows : PublishIfNewer(r))

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ Fairness

-----------------------------------------------------------------------------
(* The rules *)

\* What visitors should get: the published build with the newest episode, or no site once the plan ended.
Right ==
  IF live THEN published = 0 \/ (served = published /\ rows[published].feed = feed)
  ELSE served = 0 \/ rows[served].kind = "offline"

AtRest ==
  /\ \A p \in Requests : pc[p] = "idle"
  /\ \A r \in DOMAIN rows : ~Building(r) /\ rows[r].host \notin {"on its way", "building"}

HourlyPassActs ==
  LET now == Asked(Len(rows), published) IN
  IF live THEN published # 0 /\ (now \notin {"unsettled", "published"} \/ rows[published].feed # feed)
  ELSE MayServe /\ now \notin {"unsettled", "offline"}

\* RULE 1. Once everything is quiet, visitors get the right thing, or the next hourly pass acts on it.
NeverStuckWrong == AtRest => Right \/ HourlyPassActs

\* RULE 2. Once everything is quiet, what is published is the newest Publish that built.
NewestPublishKept ==
  AtRest => \A r \in DOMAIN rows : rows[r].host = "ready" /\ rows[r].kind = "site" => published # 0 /\ rows[r].seq <= SeqOf(published)

\* RULE 3. The host never gets older settings after a newer Publish that works.
\* Only when SendsLandInLease: otherwise a stalled request can land late, and rule 1 is what repairs it.
NoPublishOvertaken ==
  \A i, j \in DOMAIN landed :
    i < j /\ rows[landed[i]].kind = "site" /\ rows[landed[j]].kind = "site" /\ rows[landed[j]].seq < rows[landed[i]].seq
      => rows[landed[i]].host = "failed"

\* RULE 4. The hourly pass stops rebuilding, however the timing falls.
RebuildsEnd == Len(rows) <= MaxRows

\* The same rule at its smallest: with no faults, plan changes or episodes, only what was asked for is built.
OneBuildEach == Len(rows) <= Publishes + Updates

\* RULE 5. When nothing more goes wrong, the site ends up right and stays so.
SettlesRight == <>[]Right
=============================================================================
