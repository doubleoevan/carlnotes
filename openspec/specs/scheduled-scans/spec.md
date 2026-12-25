# scheduled-scans Specification

## Purpose
TBD - created by archiving change add-scheduled-scans-digest-reuse. Update Purpose after archive.

## Requirements

### Requirement: A Topic is scheduled at its slot, without a cursor column

A Topic's slot SHALL be the instant its schedule names, read in the Topic's time zone: its `scheduledTime` on each day
for `daily`, on each Monday to Friday for `weekdays`, on its `scheduledDayOfWeek` for `weekly`, on its
`scheduledDayOfWeek` of every second week counted from its `scheduledWeekStart` for `biweekly`, and on its
`scheduledDayOfWeek` of its `scheduledWeekOfMonth` for `monthly`. A Schedule Change SHALL replace one slot with the
instant it was moved to, or remove it. A Topic SHALL be scheduled for a Scan if a slot has come, the slot is no earlier
than the last save of the Topic's schedule, the slot's period has not ended, and no completed (`succeeded` or `failed`)
scheduled Scan has recorded a slot in that period. The period SHALL be the day that holds the slot for `daily` and
`weekdays`, its Sunday to Saturday week for `weekly`, the two Sunday to Saturday weeks that start on its
`scheduledWeekStart` or an even number of weeks from it for `biweekly`, and its month for `monthly`, in the Topic's time
zone. A slot that has started no Scan by the end of its period SHALL NOT start one. A Topic with no completed Scan at
all SHALL be scheduled at once, for its first Scan. A `failed` scheduled Scan SHALL record its slot: a failed Scan means
that slot found nothing, not that the Topic is due an immediate retry, so counting only succeeded Scans would leave a
Topic whose Sources all fail permanently scheduled and re-scanned by every sweep. A `failed` Scan that was dispatched
and never picked up SHALL NOT count, because it never ran and found nothing about the Topic; its Topic stays due. A
running Scan never records a slot: the due rule reads only completed Scans, so a Topic whose only Scan is a pending
running row — whether freshly created or mid-scan — is due immediately, exactly as an unscanned Topic is. A manual Scan
and a Topic's first Scan SHALL spend no slot. No `nextScanAt` or scheduling-cursor column SHALL be added to `topics`.
Whether a Topic is scheduled is computed from its schedule, its Schedule Changes and the Scans that already exist. An
inspection Topic, a Topic whose `inspection_kind` is set, SHALL never be scheduled for a Scan, whatever its `frequency`
column holds and although it has no completed Scan. The sweep's stage for scheduled Inspections starts its Inspections
instead, by the rules of the repository-inspections capability. A Topic whose schedule is paused, one whose
`schedule_paused_at` is set, SHALL never be scheduled for a Scan while it stays paused.

#### Scenario: A recently scanned daily Topic is not scheduled

- **WHEN** a `daily` Topic's scheduled Scan for today's slot `succeeded`
- **THEN** it is not scheduled again that day, and the sweep does not scan it until tomorrow's slot comes

#### Scenario: A biweekly Topic skips its off week

- **GIVEN** a biweekly Topic on Monday at 09:00 in `UTC` whose week starts on Sunday December 13, 2026, and whose
  scheduled Scan on Monday December 14 succeeded
- **WHEN** the sweep runs on Monday December 21, 2026 at 09:00
- **THEN** the Topic is not scheduled, and it is scheduled on Monday December 28, 2026 at 09:00

#### Scenario: A recently failed daily Topic is not scheduled again until its window elapses

- **WHEN** a `daily` Topic's scheduled Scan for today's slot `failed` after a worker picked it up
- **THEN** it is not scheduled again that day, and it is scheduled again at tomorrow's slot, as it would be after a
  succeeded Scan

#### Scenario: A Scan that failed before pickup leaves the Topic due

- **WHEN** a `daily` Topic's scheduled Scan for today's slot was dispatched, never picked up, and reaped as failed
- **THEN** the Topic is scheduled on the next sweep of that day

#### Scenario: A daily Topic with no recent Scan is scheduled

- **WHEN** a `daily` Topic's slot for today has come and no completed scheduled Scan has recorded a slot today
- **THEN** it is scheduled and the sweep scans it

#### Scenario: A running Scan blocks a re-scan within the window

- **WHEN** a Topic already has a `running` Scan
- **THEN** the sweep does not open a second, concurrent Scan for it — it takes the existing running row instead, per
  the sweep-takes-a-pending-Scan requirement below

#### Scenario: A pending first Scan leaves the Topic due

- **GIVEN** a Topic created moments ago, holding only the running Scan opened at creation
- **WHEN** the sweep computes the scheduled Topics
- **THEN** the Topic is scheduled, since it has no completed Scan

#### Scenario: The weekly window is seven days

- **GIVEN** a `weekly` Topic scheduled on Monday whose Monday slot a `succeeded` scheduled Scan recorded
- **WHEN** the sweep runs on Saturday of the same week
- **THEN** it is not scheduled, and it is scheduled again at the next Monday's slot

#### Scenario: An inspection Topic is never scheduled for a Scan

- **GIVEN** an inspection Topic with no Scan, whose `frequency` column holds its default `daily`
- **WHEN** the sweep computes the scheduled Topics
- **THEN** the Topic is not scheduled, no Scan row is written for it, and no Scan starts for it

#### Scenario: A Scan starts at its slot, not a day after the last one

- **GIVEN** a `daily` Topic at 09:00 in `America/Los_Angeles` whose scheduled Scan started yesterday at 9:40 AM
  because the sweep was busy
- **WHEN** the sweep runs today at 9:00 AM in Los Angeles
- **THEN** the Topic is scheduled, although 24 hours have not passed

#### Scenario: A manual Scan spends no slot

- **GIVEN** a `daily` Topic at 09:00 whose owner started a manual Scan at 8:50 AM that succeeded
- **WHEN** the sweep runs at 9:00 AM
- **THEN** the Topic is scheduled, and tomorrow's slot is at 9:00 AM as before

#### Scenario: A first Scan spends no slot

- **GIVEN** a `daily` Topic at 09:00 created at 8:00 AM, whose first Scan started at creation and succeeded
- **WHEN** the sweep runs at 9:00 AM that day
- **THEN** the Topic is scheduled

#### Scenario: Weekdays are judged in the Topic's time zone

- **GIVEN** a `weekdays` Topic at 18:00 in `America/Los_Angeles`
- **WHEN** the sweep runs on Friday at 6:00 PM in Los Angeles, which is Saturday in UTC, and again on Sunday at
  6:00 PM in Los Angeles, which is Monday in UTC
- **THEN** the Topic is scheduled on Friday and is not scheduled on Sunday

#### Scenario: The time holds across daylight saving

- **GIVEN** a `daily` Topic at 09:00 in `America/Los_Angeles`
- **WHEN** its slots are read around March 14, 2027 and around November 7, 2027
- **THEN** the slot is 17:00 UTC on March 13 and 16:00 UTC on March 14, and 16:00 UTC on November 6 and 17:00 UTC on
  November 7, which is 9:00 AM in Los Angeles on each day

#### Scenario: A time that daylight saving skips or repeats

- **GIVEN** a `daily` Topic in `America/Los_Angeles`
- **WHEN** it is scheduled at 02:30 on March 14, 2027, a time the clocks skip, or at 01:30 on November 7, 2027, a
  time the clocks repeat
- **THEN** the March slot is 10:30 UTC, which reads 3:30 AM in Los Angeles, and the November slot is 08:30 UTC, the
  first 1:30 AM, and each day has one slot

#### Scenario: A monthly Topic's slot

- **WHEN** December 2026 is read for Topics scheduled `monthly` on the second, the fourth and the last Wednesday at
  09:00
- **THEN** their slots are on December 9, December 23 and December 30

#### Scenario: A slot that outlasts its period starts no Scan

- **GIVEN** a `daily` Topic whose 9:00 AM slot started no Scan all day because its owner's daily quota was spent
- **WHEN** the next day begins in the Topic's time zone
- **THEN** yesterday's slot is no longer scheduled, and one Scan starts at today's slot

#### Scenario: A schedule saved after today's slot

- **GIVEN** a `daily` Topic at 16:00 with no Scan today
- **WHEN** its owner saves 09:00 at 3:00 PM
- **THEN** the Topic is not scheduled today, because today's 9:00 AM slot is earlier than the save, and it is
  scheduled tomorrow at 9:00 AM

#### Scenario: One scheduled Scan a period after a schedule save

- **GIVEN** a `daily` Topic at 09:00 whose slot a scheduled Scan recorded today
- **WHEN** its owner saves 14:00 at 10:00 AM
- **THEN** the Topic is not scheduled at 2:00 PM today, and it is scheduled tomorrow at 2:00 PM

#### Scenario: A paused schedule starts no Scan

- **GIVEN** a daily Topic at 09:00 whose schedule was paused on Monday
- **WHEN** the sweep runs on Tuesday at 09:00
- **THEN** the Topic is not scheduled, and no Scan starts for it until the pause is turned off

#### Scenario: A moved slot and a skipped slot

- **GIVEN** a `daily` Topic at 09:00 whose Friday slot was moved to 2:00 PM and whose Saturday slot was skipped
- **WHEN** the sweep runs on Friday at 9:00 AM, on Friday at 2:00 PM, and on Saturday at 9:00 AM
- **THEN** the Topic is scheduled on Friday at 2:00 PM alone

### Requirement: Scheduled Scans respect the shared daily quota and skip when over it

Before scanning a scheduled Topic, the sweep SHALL check the owner's remaining daily scan quota — the same per-user, per-UTC-day, plan-based pool that counts scheduled and manual Scans alike, which admins bypass. The sweep SHALL read each owner's remaining quota once per sweep, on the first of their Topics it reaches, and lower its own copy by one for each Scan it starts for them, so an owner with many due Topics costs one read. A Topic whose owner has no remaining quota SHALL be skipped for this sweep: not scanned and not failed. It remains scheduled and is retried on a later sweep once the quota window rolls over. The sweep SHALL NOT wait for the month's budget reset: a Topic whose owner still holds last month's key is scanned on that key, as a key keeps working until its budget is spent. Over-quota skips SHALL be counted in the sweep summary.

#### Scenario: An over-quota owner's Topic is skipped, not failed

- **WHEN** a scheduled Topic's owner has already used their plan's daily scan limit
- **THEN** the sweep skips the Topic without scanning it, records no failed Scan, and the Topic stays scheduled

#### Scenario: A within-quota Topic is scanned

- **WHEN** a scheduled Topic's owner still has daily quota remaining
- **THEN** the sweep scans the Topic and the Scan counts against that quota like any other

#### Scenario: An admin-owned Topic bypasses the quota

- **WHEN** a scheduled Topic is owned by a platform admin
- **THEN** the sweep scans it regardless of how many Scans ran today

#### Scenario: One owner, many Topics, one read

- **WHEN** an owner with two remaining scans has five due Topics
- **THEN** the sweep reads their quota once, starts two Scans, and skips three as over quota

#### Scenario: A Scan runs on a key the reset has not replaced yet

- **WHEN** a Topic comes up on the first of the month before the reset job has replaced its owner's key
- **THEN** the sweep starts its Scan on the key the owner holds, and the reset replaces the key when it runs

### Requirement: A model call is bounded by a timeout

Every model call routed through the LiteLLM proxy SHALL be bounded by a request timeout, configurable by the
environment. A call that outlives it SHALL abort so the Scan fails and records its error, instead of leaving the Scan
`running` indefinitely. Without this bound a single stalled proxy request holds a Scan open forever, which reads as a
Scan still in progress instead of one that broke, and blocks the Topic from being scanned again. Inside that bound, the
proxy SHALL give each model in its model list that the app calls its own timeout, set above the longest call that the
model makes. A streamed reply SHALL also get a limit on its first chunk. The proxy SHALL retry a call that times out
once. The worker's own timeout SHALL exceed the longest proxy timeout run twice, so the worker never aborts a call that
the proxy is still retrying.

#### Scenario: A stalled model call fails its Scan instead of hanging it

- **WHEN** a model request through the proxy stops responding for longer than the timeout
- **THEN** the request aborts, the Scan finishes with status `failed` and its error recorded, and the Topic is not left
  with a `running` Scan

#### Scenario: A hung call is retried

- **WHEN** a scoring call hangs past the score model's timeout at the proxy
- **THEN** the proxy sends the call again once, and the Resource is scored if the second call returns

#### Scenario: A long call is not cut off

- **WHEN** the score model takes 100 seconds to score a long Resource
- **THEN** neither the proxy nor the worker aborts the call, and the Resource is scored

### Requirement: The sweep reaps hung Scans

The sweep SHALL reap, as failed, every Scan that a worker picked up and that has since stopped reporting past the
stale scan window, measured from the pickup and never from when the row was opened, before it selects the Topics to
scan. A Scan that was never dispatched SHALL NOT be reaped, because nothing about it has failed and the relay starts
it instead. A Scan that was dispatched and not yet picked up is waiting for a scan slot and SHALL NOT be reaped
while its dispatch is younger than the queued stage timeout, a day, plus the stale margin, since the queue's backlog
alert is what reports a queue that deep. Once its dispatch is older than that it SHALL be reaped, because Temporal
has by then failed the ingest without running it, leaving a row nothing else would ever close.

The stale scan window SHALL be derived from the workflow's stage timeouts and SHALL exceed the longest duration a
healthy Scan may legally run, so that a Scan which is merely slow is never reaped and the window cannot drift from
the timeouts it depends on.

Reaping a Scan SHALL be reported as an error and not only logged. After this narrowing the report means a picked-up
workflow disappeared, which is an incident instead of routine cleanup. The same reaper SHALL also be available scoped
to one Topic, so reading that Topic can reap its own hung Scan without waiting for a sweep.

#### Scenario: A hung Scan is closed out and reported

- **GIVEN** a Scan a worker picked up that has stopped reporting past the stale scan window
- **WHEN** the sweep runs
- **THEN** the Scan is recorded as failed with the reason it was reaped, and the reaper reports it instead of only
  logging it

#### Scenario: An undispatched Scan is not closed out

- **GIVEN** a Scan row open past the stale scan window that was never dispatched
- **WHEN** the sweep runs
- **THEN** the Scan is left for the relay to start instead of recorded as failed

#### Scenario: A Scan queued inside the ingest timeout is not closed out

- **GIVEN** a Scan dispatched an hour ago, inside the queued stage timeout, that no worker has picked up
- **WHEN** the sweep runs
- **THEN** the Scan is left waiting, still counting against its owner's quota, and the queue's backlog alert is what
  reports the wait

#### Scenario: A Scan queued past the ingest timeout is closed out

- **GIVEN** a Scan dispatched longer ago than the queued stage timeout and the margin, with no pickup
- **WHEN** the sweep runs
- **THEN** the Scan is recorded as failed from its dispatch, and the reaper reports it

#### Scenario: Reading a Topic marks its own hung Scan failed

- **GIVEN** a Topic whose picked-up Scan has stopped reporting past the stale scan window
- **WHEN** that Topic's page is loaded
- **THEN** the Scan reads as failed instead of as still going, without waiting for a sweep

#### Scenario: A Scan running past the stale window is closed out

- **WHEN** a sweep runs and a picked-up Scan has stopped reporting for longer than the stale scan window
- **THEN** that Scan is marked `failed` with a reason, and its Topic becomes eligible to scan again once its frequency
  window has passed

#### Scenario: A Scan inside the stale window is left alone

- **WHEN** a sweep runs while a picked-up Scan has been running for less than the stale scan window
- **THEN** that Scan is left untouched, so a Scan that is merely slow is never cut short

### Requirement: The sweep takes a pending Scan

When a scheduled Topic already has a Scan row opened but never dispatched — the row a Topic's creation writes — the
sweep SHALL take that row, re-stamping its start to the moment work begins, instead of opening a second one. A new Scan
row SHALL be opened only when the Topic has no such row.

Taking SHALL key on the absent dispatch marker instead of on a running status, since an undispatched row is exactly what
taking is for and a running status also matches Scans that are dispatched and healthy.

The sweep SHALL NOT query for a running Scan to decide whether to skip a Topic. Starting the Topic's Scan workflow is
itself the check: the workflow engine rejects a second Scan for a Topic whose Scan is already running, and the sweep
treats that rejection as the Topic being busy.

#### Scenario: Taking instead of doubling

- **GIVEN** a Topic scheduled for this sweep with one Scan row opened at creation and never dispatched
- **WHEN** the sweep scans the Topic
- **THEN** that Scan row is the one processed, and the Topic still has exactly one Scan for this window

#### Scenario: A dispatched Scan is not taken

- **GIVEN** a Topic whose open Scan was already dispatched
- **WHEN** a caller asks for a Scan on that Topic
- **THEN** that row is not taken, and the request is rejected as already running

#### Scenario: A Topic whose Scan is already running

- **GIVEN** a scheduled Topic whose Scan workflow is already running
- **WHEN** the sweep tries to start it
- **THEN** the start is rejected, the sweep moves on, and no second Scan is opened

### Requirement: Topic creation opens the first Scan atomically

Creating a Topic SHALL write the Topic, its subscription, invitees, sources, and its first running Scan in one
transaction. A creation failure SHALL leave none of those rows.

Once that transaction commits, creation SHALL start the Scan's workflow rather than leaving the row for the sweep to
find, unless the owner's key budget is spent or the first Scan dispatch limit applies to the first Scan. A Topic created
while no sweep is due therefore begins scanning immediately, and the row can never sit open waiting for a process that
may not be running, except as a Waiting Scan that a sweep starts under the first Scan dispatch limit. Creation SHALL NOT
wait for the Scan, which takes minutes.

Before it starts the workflow, creation SHALL read the owner's key budget from the LiteLLM proxy: the key's recorded
spend and its maximum budget, the same check that the scheduled sweep runs. The read SHALL come before the wait for the
Topic's Sources to finish their screens. If the key's spend has reached its maximum budget, creation SHALL start no
workflow, and no Source of the Topic SHALL run. The first Scan SHALL instead be marked `failed` with a reason that the
budget failure check recognizes, so the Topic page shows the existing budget copy with its link to the plans page. The
Topic SHALL still be created, and its Sources SHALL still be screened. A first Scan that a sweep already dispatched
SHALL be left running, and its row SHALL NOT be deleted. If the owner has no key yet, or the budget read fails or times
out, the first Scan SHALL start as before.

After the budget reads, if the first Scan dispatch limit applies to the first Scan, creation SHALL start no workflow and
SHALL leave the row running and undispatched for a sweep to start with the creation trigger. Creation SHALL still start
the screens of the Topic's url Sources, without waiting for them. A failed read of the cutoff state or the settings
SHALL start the first Scan as before.

The first Scan SHALL be marked failed only if the Scan is still running, no user started the Scan by hand, the Scan has
no dispatch marker, and no worker has picked the Scan up. A workflow that starts for a Scan after the Scan was marked
failed SHALL run no Source, and the Scan SHALL stay failed with the same reason.

The creation of an inspection Topic SHALL write no Sources and no Scan, and SHALL start the Topic's first Inspection by
the rules of the repository-inspections capability.

#### Scenario: Creation is all-or-nothing

- **GIVEN** a topic create request that fails after the Topic row is written
- **WHEN** the transaction aborts
- **THEN** neither the Topic nor its first Scan exists

#### Scenario: The first Scan starts without a sweep

- **GIVEN** a newly created Topic, no sweep due, and a first Scan that the first Scan dispatch limit does not apply to
- **WHEN** creation commits
- **THEN** its first Scan begins, rather than the row staying open until a sweep runs

#### Scenario: A spent key budget fails the first Scan without starting it

- **GIVEN** an owner whose key has spent its whole budget
- **WHEN** the owner creates a Topic
- **THEN** the Topic exists, its first Scan is failed with the budget reason, no Source runs, and the Topic page shows
  "Carl hit this month's coffee budget." with a link to the plans page

#### Scenario: A first Scan that a sweep already started keeps its row

- **GIVEN** a newly created Topic whose open first Scan a sweep started before creation reached the start
- **WHEN** creation tries to start the first Scan and the start is rejected as already running
- **THEN** the first Scan's row is kept and marked dispatched, and the running Scan continues

#### Scenario: A workflow that starts for a failed Scan runs no Source

- **GIVEN** a Scan that was marked failed because of the budget before any worker picked it up
- **WHEN** a workflow that was started for the same Scan reaches its ingest stage
- **THEN** no Source runs, and the Scan stays failed with the budget reason

#### Scenario: An unreadable budget starts the first Scan

- **GIVEN** an owner whose budget read fails, or an owner with no key yet
- **WHEN** the owner creates a Topic
- **THEN** the Topic's first Scan starts as before

#### Scenario: A first Scan the dispatch limit applies to waits for a sweep

- **GIVEN** a free owner and a passed scheduled scans cutoff
- **WHEN** the owner creates a Topic
- **THEN** its first Scan row stays running and undispatched, its url Sources are screened, and no workflow starts until
  a sweep starts it under the first Scan dispatch limit

#### Scenario: An unreadable cutoff state starts the first Scan

- **GIVEN** a free owner and a cutoff state read that fails
- **WHEN** the owner creates a Topic
- **THEN** the Topic's first Scan starts at once, as it would below every cutoff

#### Scenario: An inspection Topic's creation opens no Scan

- **WHEN** a user creates an inspection Topic
- **THEN** the Topic has no Source and no `scans` row, no Scan workflow starts, and its first Inspection starts by the
  rules of the repository-inspections capability

### Requirement: Manual scan rejected while running

A manual scan request for a Topic that already has a Scan running SHALL be rejected with a conflict, so a user cannot
burn a quota slot racing the sweep on work already in progress. The rejection SHALL come from the workflow engine
declining to start a second Scan for that Topic, instead of from reading a running row, so a stale row can neither cause
a false rejection nor allow a duplicate.

#### Scenario: Manual fire during a running Scan

- **GIVEN** a Topic with a Scan running
- **WHEN** the owner requests a manual scan
- **THEN** the request is rejected with a conflict and no second Scan is opened

### Requirement: The sweep dispatches Scans that were never started

The sweep SHALL start the workflow for each Scan that is still open and has no dispatch marker, before it selects the
Topics to scan, with two exceptions. A Scan that no user started by hand, that is not a Waiting Scan, and whose owner's
key budget is spent SHALL be marked failed with the budget reason instead of started. A Waiting Scan SHALL be left to
the first Scan dispatch limit, which starts the oldest Waiting Scans up to its number, with no key budget read. This is
the backstop for the gap between writing a Scan row and starting its workflow, and it SHALL rely on the marker alone
instead of on how long the row has been open.

The rows that are not Waiting Scans SHALL start oldest first, up to `SCAN_DISPATCH_LIMIT` less the scan queue's
backlog, and a row left over SHALL wait for the next sweep with its Topic counted as waiting.

The relay SHALL start each Scan with the trigger it was opened for: manual for a Scan a user started by hand, creation
for a Topic's first Scan, and scheduled for any other.

Starting the workflow inline SHALL remain the ordinary path, so a Scan asked for by hand or at Topic creation begins
immediately instead of waiting for a sweep, unless it is a Waiting Scan. The relay SHALL only pick up what that path
failed to dispatch or left waiting.

A relay start that the workflow engine rejects as already started means the Scan is already running. The relay SHALL
record it as dispatched and leave the row in place, instead of removing the row the way a caller opening a fresh one
does.

The relay SHALL start no workflow for a row that stopped running after the sweep read the row.

#### Scenario: An undispatched Scan is picked up

- **GIVEN** a Scan row opened by a caller that died before starting its workflow
- **WHEN** the sweep runs
- **THEN** that Scan's workflow is started and the Scan is recorded as dispatched

#### Scenario: A Scan dispatched inline is left alone

- **GIVEN** a Scan whose workflow was started by whoever asked for it
- **WHEN** the sweep runs
- **THEN** the relay does not start it a second time

#### Scenario: The relay meets a Scan already running

- **GIVEN** an undispatched row whose Topic already has a Scan running
- **WHEN** the relay starts its workflow
- **THEN** the start is rejected, the row is recorded as dispatched, and the row is kept

#### Scenario: Finished Scans are never re-dispatched

- **GIVEN** Scans that reached a terminal status before dispatch was recorded at all
- **WHEN** the sweep runs
- **THEN** none of them is dispatched

#### Scenario: The relay skips a Scan that stopped running

- **GIVEN** an undispatched row that was marked failed after the sweep read it
- **WHEN** the relay reaches that row
- **THEN** no workflow is started for it

#### Scenario: The relay does not start a Scan whose owner's key budget is spent

- **GIVEN** an undispatched row that no user started by hand and that is not a Waiting Scan, whose owner's key has
  spent its whole budget
- **WHEN** the sweep runs
- **THEN** the row is marked failed with the budget reason, and no workflow is started for it

#### Scenario: Undispatched Scans past the dispatch limit start on the next sweep

- **GIVEN** 150 undispatched Scans that are not Waiting Scans and an empty scan queue
- **WHEN** the sweep runs with the default dispatch limit
- **THEN** the 100 oldest start, and the other 50 start on the next sweep

#### Scenario: The relay starts an orphaned first Scan with the creation trigger

- **GIVEN** a Topic's first Scan row whose creator died before starting it, and no first Scan dispatch limit that
  applies to it
- **WHEN** the sweep runs
- **THEN** the first Scan starts with the creation trigger, and its Podcast Episode records on the standard speech tier

### Requirement: A scheduled sweep starts Scans for scheduled Topics

The worker SHALL expose a `runScheduledTopicScans` sweep that selects scheduled Topics by reading each Topic's
schedule, its Schedule Changes and the slot its last scheduled Scan recorded, and applying the slot rule, so the sweep
loads no Topic and reads no owner's limits for a Topic that is not scheduled. It SHALL read them a page at a time,
the Topic whose slot came first before the others, Topics that share a slot in the order of their ids whatever their
owners' plans, and a Topic due its first Scan before any other, and SHALL stop reading once it has started as many
Scans as its dispatch limit allows. A
page SHALL hold as many Topics as the sweep may still start, and no fewer than 20 or more than 200, so an owner's limits
are read for the Topics of the pages that the sweep reads and for no Topic behind them. Until the sweep has started as
many Scans as its dispatch limit allows, it starts a scheduled (non-manual) Scan for each scheduled Topic through
`startTopicScan`, which runs the Scan's Temporal workflow on the scheduled Scans' task queue, and that workflow sends
the topic-scan email once the Scan succeeds. The sweep SHALL run under a job lease: a sweep that starts while another
holds the lease SHALL exit at once, having done nothing, and return null. A sweep SHALL be idempotent: a second sweep
never starts a second Scan for a Topic, since the Scan's workflow id rejects a Topic whose Scan is still running, and a
Topic whose Scan completed is no longer scheduled. The sweep SHALL isolate per-Topic failures so one Topic's error
neither aborts the sweep nor stops the remaining Topics, with one exception: a start that fails because Temporal cannot
be reached SHALL end that sweep's scheduled starts, because every later start would meet the same failure. It SHALL emit
a per-sweep summary of how many Topics were scheduled, started, skipped over quota, skipped past the daily topic limit,
skipped over budget, skipped over the backlog, left because Temporal could not be reached, and could not start. A Topic
counts as could not start if starting its Scan threw, and as left because Temporal could not be reached if it came after
such a start in that sweep or if the sweep could not read the queue. A Scan that starts and then fails is recorded on
its own row by its workflow, and the sweep does not wait for it.

#### Scenario: A scheduled Topic is scanned on its frequency

- **WHEN** a sweep runs and a Topic's slot has come
- **THEN** a non-manual Scan starts for that Topic through `startTopicScan`, records the slot it ran for, and appears
  in the Topic's history

#### Scenario: Only scheduled Topics are loaded

- **WHEN** a sweep runs against a thousand Topics of which forty are scheduled
- **THEN** the sweep reads one schedule row for each of the thousand, and it loads the Topic and reads its owner's
  limits for at most those forty

#### Scenario: One Topic's failure does not abort the sweep

- **WHEN** starting one scheduled Topic's Scan throws for a reason other than a Temporal that cannot be reached
- **THEN** the error is logged and reported, the sweep continues, and the remaining scheduled Topics' Scans still start

#### Scenario: A start that throws is counted as could not start

- **WHEN** starting a scheduled Topic's Scan throws
- **THEN** the sweep summary counts that Topic under could not start instead of started

#### Scenario: The sweep is safe to run repeatedly

- **WHEN** a second sweep runs right after a first that started a Topic's Scan
- **THEN** no second Scan starts for that Topic

#### Scenario: A concurrent sweep exits

- **WHEN** a second sweep starts while a first still holds the lease
- **THEN** the second returns null without reading a Topic or starting a Scan

#### Scenario: The Topic that waited longest starts first

- **GIVEN** 2,700 scheduled Topics and a sweep that may start five Scans
- **WHEN** the sweep runs
- **THEN** it starts the five whose slots came first, a Topic due its first Scan before any other, and reads no
  owner's limits past the page it stopped on

#### Scenario: Topics that share a slot start in one order, whatever the plan

- **GIVEN** 300 Topics at the same slot, some owned on the Free plan and some on a paid plan, and a sweep that may
  start 100 Scans
- **WHEN** the sweep runs
- **THEN** it starts the 100 with the lowest ids, and no owner's plan moves a Topic ahead of another

#### Scenario: An unreachable Temporal ends the scheduled starts

- **GIVEN** 500 scheduled Topics and a Temporal that cannot be reached
- **WHEN** the sweep's first start fails on the connection
- **THEN** the sweep makes no further start in that run, reports the failure once, counts the first Topic as could not
  start and the other 499 as left because Temporal could not be reached, and every Topic stays scheduled

### Requirement: The sweep starts no Scan for an owner whose key budget is spent
Before it starts the Scans of a page of scheduled Topics, the sweep SHALL read the key budget of each owner on that page
from the LiteLLM proxy once: the key's recorded spend and its maximum budget, which are the numbers that the proxy
compares when it rejects a call. A read SHALL go through a cache of at most one minute, so sweeps a minute apart do not
each call the proxy for the same owner. The reads SHALL run a few owners at a time, each under the five-second timeout
on proxy admin calls. For an owner whose key's spend has reached its maximum budget, the sweep SHALL start no Scan for
that owner's scheduled Topics, and no Source of those Topics SHALL run. Each of that owner's scheduled Topics SHALL
instead get a Scan row with status `failed`, no dispatch, a cost of zero, the slot it was scheduled for, and a reason
that the budget failure check recognizes, so the Topic page shows the existing budget copy. A Topic whose Scan is
still running SHALL get no row. The
budget check SHALL come after the daily scan limit and the daily topic limit, so a Topic skipped for either of those
gets no row. A Scan row that was opened earlier and never dispatched SHALL take the same check before the sweep starts
it, with its own read of the owner's budget: if the key budget of the row's owner is spent, the sweep SHALL mark the row
`failed` with the budget reason and SHALL start no workflow for it. A row that a user started by hand SHALL still be
started, since the manual scan route checked the budget when it opened the row. The scheduled Topics of an owner with no
key yet, or of an owner whose budget read fails or times out, SHALL be scanned as before. The ingest spend on Exa,
TwitterAPI.io, and Firecrawl SHALL stay on the operator's account and SHALL NOT count toward the user's budget.

#### Scenario: An owner over budget gets no Scan
- **WHEN** a sweep runs and an owner's key has spent its whole budget
- **THEN** none of that owner's scheduled Topics start a Scan, none of their Sources run, and each Topic gets a failed
  Scan that the Topic page labels "Carl hit this month's coffee budget."

#### Scenario: The skip is recorded once per frequency window
- **WHEN** a sweep saved a failed Scan for a Topic because of the budget, and the next sweep runs before that slot's
  day, week or month ends
- **THEN** the Topic is not selected, because the failed Scan recorded the slot

#### Scenario: A Topic with a running Scan gets no failed Scan row
- **WHEN** a sweep runs, an owner's key has spent its whole budget, and one of their scheduled Topics has a Scan still
  running
- **THEN** that Topic gets no failed Scan row and no second Scan starts

#### Scenario: An unreadable budget fails open
- **WHEN** the proxy does not answer an owner's budget read in time, or the owner has no key yet
- **THEN** that owner's scheduled Topics start their Scans as before

#### Scenario: Each owner's budget is read once a sweep
- **WHEN** one owner has several scheduled Topics in a sweep
- **THEN** the sweep reads that owner's budget at most once, and a sweep inside the same minute reads it from the cache

#### Scenario: An undispatched Scan row whose owner's key budget is spent is marked failed
- **WHEN** a sweep finds a Scan row that was opened and never dispatched, no user started that Scan by hand, and its
  owner's key has spent its whole budget
- **THEN** the sweep marks the row failed with the budget reason and starts no workflow for it

#### Scenario: An undispatched manual Scan row still starts
- **WHEN** a sweep finds a manual Scan row that was opened and never dispatched
- **THEN** the sweep starts the row's workflow as before

### Requirement: A sweep hands Temporal no more Scans than its dispatch limit allows

A sweep SHALL start at most `SCAN_DISPATCH_LIMIT` scheduled Scans, 100 by default, minus the current backlog of the
scheduled Scans' task queue, and none if the backlog is at or past the limit. A Topic left over SHALL stay due for the
next sweep and SHALL be counted as skipped over the backlog. If the read of that backlog fails, the sweep SHALL start no
scheduled Scan in that run, because a start would meet the same Temporal, and the failed read SHALL be reported. The
relay of the rows whose workflow never started SHALL have its own allowance of the same size and SHALL NOT count against
the scheduled Scans' limit.

#### Scenario: A deep backlog slows dispatch

- **GIVEN** a backlog of 80 scheduled Scans waiting on their queue and 500 Topics due
- **WHEN** the sweep runs with the default limit
- **THEN** it starts 20 Scans and counts 480 Topics as skipped over the backlog

#### Scenario: A backlog of first Scans does not slow scheduled dispatch

- **GIVEN** 300 first Scans waiting on `topic-scans`, an empty scheduled queue, and 500 Topics due
- **WHEN** the sweep runs with the default limit
- **THEN** it starts 100 scheduled Scans

#### Scenario: An unreadable backlog starts no scheduled Scan

- **WHEN** the sweep's read of the scheduled queue's backlog fails
- **THEN** it starts no scheduled Scan in that run, the failed read is reported, and every Topic stays due

### Requirement: The sweep reports the day's spend

Each sweep SHALL read the spend the app recorded since midnight UTC across every user and the platform, and the day's
signups, and log them as a `daily-spend` gauge line. The spend SHALL sum every table that records a cost: Scans, chat
turns, Podcast Episodes, Topic Post Discussions, films, Personal sources summaries, topic image renders, Inspections,
and the `spends` table, whose rows with no user are logged as the platform's spend. An Inspection's cost SHALL be read
from `inspections.cost`. An Inspection's podcast episode and its topic video SHALL be summed where every Podcast Episode
and its topic video are summed, so each cost is counted once. The report SHALL count each owner-billed film charge once
under Podcast Episodes on the UTC day incurred. Costs accumulated before release SHALL count once on the film's creation
day. The read SHALL go through a cache of at most five minutes that never outlives its UTC day, and a failed read SHALL
NOT be cached. If `GLOBAL_DAILY_SPEND_ALERT_USD` is set above zero and the day's total reaches it, the sweep SHALL cross
the `daily-spend` threshold. A failed read SHALL be reported and SHALL NOT stop the sweep.

#### Scenario: A day's spend is logged

- **WHEN** a sweep runs
- **THEN** its log has the day's spend by kind, the platform's spend among the kinds, the total, and the signups

#### Scenario: The platform's film cost is in the day's total

- **GIVEN** a backfill that re-rendered films today on the platform's bill
- **WHEN** a sweep logs the day's spend
- **THEN** the total includes the platform's spend, and the alert threshold reads that total

#### Scenario: Two sweeps a minute apart sum the spend once

- **WHEN** two sweeps run a minute apart
- **THEN** the second logs the day's spend from the cache, with no new sum

#### Scenario: One film has owner and platform charges on the same day

- **GIVEN** today's only spend is a $2 owner-billed rebuild, a $1 platform-billed animation for that film, and a
  $0.25 user-billed url fetch
- **WHEN** the sweep reads the day's spend
- **THEN** it reports $2 for Podcast Episodes, $1 for the platform, $0.25 for other user spend, and $3.25 total

#### Scenario: An Inspection's cost is in the day's total

- **GIVEN** an Inspection that cost $21 today and its podcast episode that cost $2
- **WHEN** a sweep logs the day's spend
- **THEN** the total includes $23, each cost counted once, and the alert threshold reads that total

### Requirement: A manual Scan that cannot be started responds as unavailable

A manual Scan whose start throws, such as against a Temporal that cannot be reached, SHALL be reported and respond 503
with a message to try again in a minute, never a 500, and the Scan row the start opened SHALL be deleted, so the owner
can start the Scan again. A start that fails on the Temporal client's ten-second deadline may still have started the
workflow, so its row SHALL be kept.

#### Scenario: Temporal is down

- **WHEN** an owner asks for a manual Scan while the start throws
- **THEN** the response is a 503 asking them to try again in a minute, the failure is reported, and no Scan row is left

#### Scenario: A start that hits its deadline keeps its row

- **WHEN** an owner's manual Scan start fails on the Temporal client's ten-second deadline
- **THEN** the response is a 503 asking them to try again in a minute, and the Scan row the start opened is kept

### Requirement: A sweep runs under a job lease

The sweep SHALL take a job lease before it does any work. The lease SHALL be a row in the `job_leases` table, keyed
by the job's name, holding the holder's id, when it was taken, and when it expires. The runner SHALL renew the lease
while the sweep runs. No transaction SHALL stay open between statements, so the lease works through the connection
pooler and pins no server connection. The sweep SHALL keep no in-memory guard.

#### Scenario: Two crons overlap

- **WHEN** a cron starts a sweep while the previous cron's sweep still holds a live lease
- **THEN** the second takes no lease, reads no Topic, starts no Scan, exits at once, and returns null

#### Scenario: Taking the lease is one statement

- **WHEN** a sweep takes the lease
- **THEN** one statement inserts the row, or takes the row over only if its lease has expired, and the expiry is read
  from the database clock

#### Scenario: The lease renews inside its expiry

- **WHEN** a sweep runs
- **THEN** the runner renews the lease well inside its expiry

#### Scenario: A dead sweep releases its lease

- **WHEN** a sweep's process dies mid-run
- **THEN** its lease expires within the lease length, which is short enough that a sweep killed at its job's time limit
  frees the lease before the next scheduled sweep, and the next sweep takes the lease over

#### Scenario: A sweep that loses its lease stops

- **WHEN** a sweep's renewal finds that its lease expired and another sweep took the lease
- **THEN** the renewal aborts the first sweep through the abort signal the lease passes to it, the first sweep checks
  that signal between its stages and before each Topic it starts, and it starts no further Scan and fails with an
  error naming the lost lease

#### Scenario: Releasing touches only the holder's own row

- **WHEN** a sweep ends, however it ends, while another sweep holds the lease
- **THEN** its release deletes nothing, and the other sweep's lease stands

### Requirement: The sweep reports an hour of signups past a threshold

Each sweep SHALL count the accounts created in the past hour and, at or above the signup alert threshold, 50 by
default, cross the `hourly-signups` threshold through the existing threshold reporting. The signup alert SHALL pause,
slow, or skip nothing. A failed count SHALL be reported and SHALL NOT stop the sweep.

#### Scenario: An hour of signups past the threshold is reported

- **GIVEN** the default signup alert threshold of 50
- **WHEN** a sweep counts 64 accounts created in the past hour
- **THEN** the `hourly-signups` threshold is crossed with the count, and every Scan the sweep would start still starts

#### Scenario: An hour under the threshold is quiet

- **WHEN** a sweep counts 12 accounts created in the past hour
- **THEN** no threshold is crossed

### Requirement: The sweep starts scheduled Inspections under its job lease

The sweep SHALL have one stage, `startScheduledInspections`, that starts the scheduled Inspections of inspection Topics.
The stage SHALL run under the job lease the sweep already takes, with no lease and no cron of its own, and SHALL check
the lease's abort signal before each Topic. It SHALL inspect at most 50 due Topics a sweep, longest waiting first, four
at a time. A sweep that loses its lease SHALL start no Topic it has not begun. Which Topic is scheduled and whether its
Inspection starts SHALL follow the repository-inspections capability alone. A Topic whose check or start throws SHALL be
reported, and the stage SHALL go on to the next Topic.

#### Scenario: A concurrent sweep starts no Inspection

- **WHEN** a second sweep starts while a first still holds the lease
- **THEN** the second reads no inspection Topic, reads no commit, and starts no Inspection

#### Scenario: One Topic's failure does not stop the stage

- **GIVEN** two scheduled inspection Topics
- **WHEN** the read of the first Topic's commit throws
- **THEN** the error is reported, and the stage goes on to the second Topic

#### Scenario: A sweep that loses its lease starts no further Inspection

- **GIVEN** six scheduled inspection Topics
- **WHEN** the sweep loses its lease while it checks the first four
- **THEN** no Inspection starts for the last two Topics in that sweep

#### Scenario: The stage is safe to repeat

- **WHEN** a second sweep comes right after a first that started a Topic's scheduled Inspection
- **THEN** the Topic is no longer scheduled, and no second Inspection row is written for it

#### Scenario: A commit read that pauses an Inspection Repository does not stop the stage

- **GIVEN** two scheduled inspection Topics, the first with a repository archived after its last Inspection
- **WHEN** the stage's commit read pauses the first Inspection Repository, as the repository-inspections capability
  rules
- **THEN** the stage starts nothing for the first Topic and goes on to the second Topic

#### Scenario: A backlog larger than one sweep

- **GIVEN** 60 inspection Topics that are due
- **WHEN** a sweep runs
- **THEN** it checks the 50 that have waited longest, and the next sweep checks the other ten

### Requirement: The stage reads a Topic's commit before it asks the start gate

For each scheduled inspection Topic the stage SHALL make the once-a-day commit read of the repository-inspections
capability before it asks that capability's start gate. A Topic whose commit has not moved SHALL NOT reach the start
gate, so its owner is never sent a skipped-for-budget notice for an Inspection that would not have started.

#### Scenario: An unchanged commit sends no skipped-for-budget notice

- **GIVEN** a scheduled inspection Topic whose commit has not moved, and whose owner's remaining monthly budget is
  under the Topic's inspection estimate
- **WHEN** the stage reaches the Topic
- **THEN** the stage starts nothing, the start gate is not asked, and no notice is sent

#### Scenario: A moved commit reaches the start gate

- **GIVEN** a scheduled inspection Topic whose commit has moved, and whose owner's remaining monthly budget is under
  the Topic's inspection estimate
- **WHEN** the stage reaches the Topic
- **THEN** the start gate refuses the Inspection, no Inspection row is written, and the owner's notice follows the
  repository-inspections capability

### Requirement: The sweep deletes old snapshots under its job lease

Each sweep SHALL delete every snapshot that is 90 days past its write, which is the repository-inspections
capability's rule, under the job lease the sweep already takes. The sweep SHALL read a snapshot's age from its
object's own last modified time in object storage, and SHALL read and write no table for it. A failed listing or
delete SHALL be reported and SHALL NOT stop the sweep.

#### Scenario: A snapshot's age is read from its object

- **GIVEN** a snapshot whose object was last modified 91 days ago
- **WHEN** the sweep runs
- **THEN** the object is deleted, and no table row is read or written for it

#### Scenario: A failed delete does not stop the sweep

- **WHEN** the delete of one snapshot's object fails
- **THEN** the error is reported, the sweep goes on, and the next sweep tries that object again

#### Scenario: A concurrent sweep deletes no snapshot

- **WHEN** a second sweep starts while a first still holds the lease
- **THEN** the second lists no snapshot and deletes none

### Requirement: The sweep reports how late scheduled Scans start

The sweep's summary SHALL count the scheduled Topics that it left waiting for a later sweep because its dispatch
limit was reached, and SHALL give the longest wait past a slot in minutes. The sweep SHALL report once a sweep if that
wait passes a setting, 60 minutes by default. A Topic that waits SHALL stay scheduled until its period ends, so a
shared slot is met by the sweep's capacity and by no new limit.

#### Scenario: Many Topics share one slot

- **GIVEN** 300 Topics scheduled at the same 9:00 AM slot, and a sweep that may start 100 Scans a run every 15
  minutes and whose backlog drains between runs
- **WHEN** the sweep runs at 9:00, 9:15 and 9:30
- **THEN** each run starts 100 Scans, the 9:00 summary counts 200 Topics waiting, every Topic's Scan has started by
  9:30, and no Topic is skipped

#### Scenario: A wait past the setting is reported

- **WHEN** a sweep leaves a Topic waiting whose slot came 75 minutes earlier, with the setting at 60 minutes
- **THEN** the sweep reports the wait once for that run, with the count of waiting Topics
