---
name: verify-studio-builds
description: Model-checks how Starpod Studio's production builds go out and settle when Publish, the hourly pass, billing and Update from feed overlap. Use before and after changing deploy, takeOffline, refreshDeployment, redeployIfStale, syncWithPlan or the submit lock in apps/starpod.dev/src/server/publish.ts, the deployment, publication or lock writes in db/store.ts, or when a site shows old settings, stays offline after paying, or stays online after its plan ended.
---

# Verify Studio builds

`model/Builds.tla` is a TLA+ model of one show's production builds. TLC tries
every order in which the steps of overlapping requests can fall, with crashes,
lost requests, failed builds and stalls. `apps/starpod.dev/tests/together.test.ts`
runs the real code against random bad luck, but one request at a time, so it
never reaches these overlaps. Run both.

CI runs the check on every pull request that touches `apps/starpod.dev/src` or
this folder (`.github/workflows/verify-studio-builds.yml`).

## Run it

```sh
node .claude/skills/verify-studio-builds/check.mjs           # everything, about 30 seconds
node .claude/skills/verify-studio-builds/check.mjs --drift   # only: did the covered code change?
node .claude/skills/verify-studio-builds/check.mjs --confirm # record that the model describes the code as it is
node .claude/skills/verify-studio-builds/check.mjs order     # one check by name
```

It needs Java 11 or later (on the `PATH`, or `JAVA=/path/to/java`) or a running
Docker. It downloads TLC 1.7.4 once, by checksum, to `~/.cache/starpod-tla/`.

| Exit | Meaning |
| --- | --- |
| 0 | Every check came out as expected, and the covered code is as it was |
| 1 | A check did not: its line names the rule and TLC's output file |
| 2 | It could not run |
| 3 | The checks are fine, but the covered code changed: they describe the old code |

**TLC never reads the TypeScript.** After a change to the covered code, exit 3
is not a pass. Follow "When the covered code changed".

## The rules

| Rule | What it promises | If it breaks |
| --- | --- | --- |
| `NeverStuckWrong` | Once everything is quiet, visitors get the published site (or the offline page, once the plan ended), or the next hourly pass acts on it | A paid site stays offline or old, or an unpaid one stays online, and nothing repairs it |
| `NewestPublishKept` | Once everything is quiet, the published settings are those of the newest Publish that built | An owner's Publish is lost, and every rebuild brings back the old settings |
| `NoPublishOvertaken` | The host never gets older settings after a newer Publish that works | Visitors see the old site again after the new one, until an hourly pass |
| `RebuildsEnd`, `OneBuildEach` | The hourly pass stops rebuilding, and with nothing going wrong only what was asked for is built | A build every hour for nothing |
| `SettlesRight` | When nothing more goes wrong, the site ends up right and stays so | The hourly pass keeps acting and never gets there |

Bounds, by check (`SCENARIOS` in `check.mjs`):

| Check | Publishes | Plan changes | New episodes | Direct rebuilds | Faults | Rules |
| --- | --- | --- | --- | --- | --- | --- |
| `publishes` | 2 | 1 | 0 | 1 | 1 | the three "quiet" rules |
| `plan` | 1 | 2 | 1 | 0 | 1 | the three "quiet" rules |
| `order` | 2 | 0 | 0 | 1 | 2 | `NoPublishOvertaken`, `NewestPublishKept` |
| `once` | 1 | 0 | 0 | 1 | 0 | `OneBuildEach` |
| `settles` | 1 | 1 | 1 | 0 | 1 | `SettlesRight` |

The three "quiet" rules are `NeverStuckWrong`, `NewestPublishKept` and
`RebuildsEnd`. The hourly pass runs any number of times. A fault is a crash, a
lost request, a lost answer, a failed build, or a stall past the lock's lease.

The `break:` checks each put one deliberate mistake in the model, and pass when
the rule catches it. Two of them were in the code until 2026-12-30:
`break:resend-published` (a rebuild published while a pass looked at the show was
sent again) and `break:send-outlives-lease` (an upload could take as long as the
submit lock's lease, so an old rebuild could land after a newer Publish).

## What a pass does not cover

- Anything past the bounds above, and more than one show (shows share no state).
- These assumptions, which no check tests:
  1. In `order` only: a request reaches the host, or is lost, before the lease
     runs out (`SendsLandInLease = TRUE`). `deploy` and `takeOffline` in
     `vercel-hosting.ts` give up well inside `LOCK_MS`, and a test holds them to
     it. A function that freezes between `renewLock` and the call can still
     break this; `NeverStuckWrong`, checked without the assumption, says that the
     hourly pass repairs it.
  2. By the time a pending build is given up on (`PENDING_MS`, ten minutes) its
     request is over. The function's `maxDuration` is 300 seconds.
  3. The host reports as production's target its newest production build, and,
     once that is ready, what it serves. A build that finishes after a newer
     one may or may not replace it: both are checked. Nobody rolls the project
     back by hand.
- Deleting a show (`delete-show.ts`). The covered code does nothing for a deleted
  show; whether every part of it goes is not checked here.
- Previews, claims, the project's placeholder (`projectOf`), legacy rows with no
  publication number, and a refused build that the owner retries.
- The address: a domain going live rebuilds as an episode does, but the model
  has only episodes. So the comparisons of `siteUrl`
  in `ahead` and in `ifStill`'s second look are not modeled.
- How long the hourly pass waits after failures (`retryDue`) and its emails.
  The model tries again on any pass.
- Guards that back up another one. `publishIfNewer` compares the settings
  version before the build number, but the submit lock already keeps a build of
  older settings from getting the higher number, so no rule breaks if it
  compares build numbers alone. That is no reason to remove it.
- The second look at the plan just before a build is sent. Without it the
  hourly pass still repairs the site, so no rule here breaks if it is removed.

## When the covered code changed

1. Run the check. It lists the functions that changed since the model was last
   confirmed. Read the change with `git diff origin/main -- <file>`, or
   `git log -p -- <file>` if it is already merged.
2. Find each changed step in the model. Every action's comment names its code:

   | Code | Actions |
   | --- | --- |
   | `redeployIfStale`, `syncWithPlan`, `outOfPlace`, `ifStill` | `LookAtShow`, `LookAtRows`, `LookAtHost`, `LookAgain` |
   | `serving`, `mayServe` | `Serving`, `MayServe` |
   | `deploy`, `takeOffline`, in the order they run | `TakeLock`, `CheckRows`, `CheckShow`, `OverLimit`, `CheckHost`, `TakeNumber`, `SavePending`, `Renew`, `CheckPlan`, `DeletePending`, `Send`, `HearAnswer`, `AnswerLost`, `Record`, `Release` |
   | `refreshDeployment` | `FindLost`, `GiveUpOn`, `PublishIfNewer`, `Settle` |
   | `publishIfNewer`'s `where` | `Newer` |
   | `takeLock`, `renewLock`, `releaseLock`, `LOCK_MS` | `TakeLock`, `Renew`, `Release`, `MayLapse` |

3. Change the model to do what the new code does, whether or not you think it is
   right. One database statement or one call to the host is one action. If two
   `await`s became one statement, merge their actions; if one became two, split
   it. A change with no effect on the order of steps or their conditions (a
   message, a log line) needs no model change.
4. Run everything again.
   - A rule breaks: go to "When a rule breaks".
   - A `break:` check no longer breaks: the change may have made that guard
     unnecessary, or the model may have lost it. Find out which.
   - All as expected: run `check.mjs --confirm`, and commit `covered.json` with
     the code and the model.

Run `--confirm` only once you have checked that the model describes the code as it
is now, never just to make the message go away. If you added a function that
sends production builds or writes their rows, add it to the model, and to
`covered.json` with an empty hash, then confirm.

## When a rule breaks

1. Read the result with pstack's `/statechart` skill, on a copy of the
   `Builds.tla` and `Builds.cfg` beside the `tlc.out` that the check names. It
   gives the shortest path to the bug. Without it, read the states in `tlc.out`:
   each begins with the action that led to it, and `pc` says where each request
   is.
2. Tell the path as steps in the code's words: "The hourly pass renews the lock.
   It stalls. The owner publishes…"
3. Replay it on the real code before you call it a bug: one step per action, in a
   scratch test like those in `apps/starpod.dev/tests/stale-write.test.ts`. Mock
   `platform.hosting`, and use `mockImplementationOnce` on a host call, or on a
   `store` function, to run the other request at that point. Run it with
   `pnpm --filter starpod.dev test tests/<file>`.
   - It happens: it is a bug. Report it or fix the code. Keep the replay as a
     regression test with the fix.
   - It does not: the model is wrong. Correct the action that differs from the
     code.
4. Never weaken a rule, lower a bound or add an assumption to get a pass. If a
   rule should change because the product did, ask the user, and say so here.

## Coverage

`covered.json` lists the functions and constants that the model describes, by
file, each with a hash of its code (comments don't count) from when someone last
confirmed the model against it. `callers` are the files that send production
builds or write their rows: a new one is reported too.
