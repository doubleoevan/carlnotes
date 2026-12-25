# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: A Topic is scheduled by its frequency and its recent Scans, without a cursor column`
- TO: `### Requirement: A Topic is scheduled at its slot, without a cursor column`

## MODIFIED Requirements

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


## ADDED Requirements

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
