# Spec Delta

## ADDED Requirements

### Requirement: The sweep starts scheduled Inspections under its job lease

The sweep SHALL have one stage, `startScheduledInspections`, that starts the scheduled Inspections of inspection
Topics. The stage SHALL run under the job lease the sweep already takes, with no lease and no cron of its own, and
SHALL check the lease's abort signal before each Topic. Which Topic is scheduled and whether its Inspection starts
SHALL follow the repository-inspections capability alone. A Topic whose check or start throws SHALL be reported, and
the stage SHALL go on to the next Topic.

#### Scenario: A concurrent sweep starts no Inspection

- **WHEN** a second sweep starts while a first still holds the lease
- **THEN** the second reads no inspection Topic, reads no commit, and starts no Inspection

#### Scenario: One Topic's failure does not stop the stage

- **GIVEN** two scheduled inspection Topics
- **WHEN** the read of the first Topic's commit throws
- **THEN** the error is reported, and the stage goes on to the second Topic

#### Scenario: A sweep that loses its lease starts no further Inspection

- **GIVEN** two scheduled inspection Topics
- **WHEN** the sweep loses its lease after it starts the first Topic's Inspection
- **THEN** no Inspection starts for the second Topic in that sweep

#### Scenario: The stage is safe to repeat

- **WHEN** a second sweep comes right after a first that started a Topic's scheduled Inspection
- **THEN** the Topic is no longer scheduled, and no second Inspection row is written for it

#### Scenario: A commit read that pauses a Topic Repository does not stop the stage

- **GIVEN** two scheduled inspection Topics, the first with a repository archived after its last Inspection
- **WHEN** the stage's commit read pauses the first Topic Repository, as the repository-inspections capability rules
- **THEN** the stage starts nothing for the first Topic and goes on to the second Topic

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

## MODIFIED Requirements

### Requirement: A Topic is scheduled by its frequency and its recent Scans, without a cursor column

A Topic SHALL be scheduled for a Scan if it has no completed (`succeeded` or `failed`) Scan whose `started_at`
falls within its frequency window — 24 hours for `daily`, 7 days for `weekly` — or if it has no completed Scan at
all. A Topic with an in-window `succeeded` Scan SHALL NOT be scheduled. A Topic with an in-window `failed` Scan
SHALL NOT be scheduled either: a failed Scan means that frequency window found nothing, not that the Topic is owed
an immediate retry, so counting only succeeded Scans would leave a Topic whose Sources all fail permanently
scheduled and re-scanned by every sweep. A `failed` Scan that was dispatched and never picked up SHALL NOT count,
since it never ran and found nothing about the Topic; its Topic stays due. A running Scan never spends the window:
due-ness reads only completed Scans, so a Topic whose only Scan is a pending running row — whether freshly created
or mid-scan — is due immediately, exactly as an unscanned Topic is. No `nextScanAt` or scheduling-cursor column
SHALL be added to `topics`. Whether a Topic is scheduled is computed from `frequency` and the Scans that already
exist. An inspection Topic, a Topic whose `inspection_kind` is set, SHALL never be scheduled for a Scan, whatever
its `frequency` column holds and although it has no completed Scan. The sweep's stage for scheduled Inspections
starts its Inspections instead, by the rules of the repository-inspections capability.

#### Scenario: A recently scanned daily Topic is not scheduled

- **WHEN** a `daily` Topic has a `succeeded` Scan started less than 24 hours ago
- **THEN** it is not scheduled and the sweep does not scan it

#### Scenario: A recently failed daily Topic is not scheduled again until its window elapses

- **WHEN** a `daily` Topic's most recent Scan `failed` less than 24 hours ago after a worker picked it up
- **THEN** it is not scheduled, and it is scheduled again once 24 hours have passed, on the same window a succeeded Scan
  would set

#### Scenario: A Scan that failed before pickup leaves the Topic due

- **WHEN** a `daily` Topic's only recent Scan was dispatched, never picked up, and reaped as failed
- **THEN** the Topic is scheduled on the next sweep

#### Scenario: A daily Topic with no recent Scan is scheduled

- **WHEN** a `daily` Topic has no completed Scan started within the last 24 hours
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

- **WHEN** a `weekly` Topic's most recent `succeeded` Scan started six days ago
- **THEN** it is not scheduled, and it is scheduled again once seven days have passed

#### Scenario: An inspection Topic is never scheduled for a Scan

- **GIVEN** an inspection Topic with no Scan, whose `frequency` column holds its default `daily`
- **WHEN** the sweep computes the scheduled Topics
- **THEN** the Topic is not scheduled, no Scan row is written for it, and no Scan starts for it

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
