# Spec Delta

## ADDED Requirements

### Requirement: The Inspection deadline covers work through report publication

The reaper SHALL derive the Inspection limit from pre-publication activity timeouts, all finding attempts, the one-hour outage allowance and its safety margin. Exclude media timeouts.

#### Scenario: A long pass

- **WHEN** the third attempt is inside the derived limit
- **THEN** leave the running Inspection alone

#### Scenario: Long media work

- **WHEN** a paused recording waits ten hours or an active recording needs its full allowance
- **THEN** apply media deadlines separately and keep the report succeeded

### Requirement: Scheduled speech waits count toward recording time

The scheduled recording deadline SHALL include its permitted wait for speech capacity.

#### Scenario: A scheduled recording waits

- **WHEN** chapters wait five hours inside the speech allowance
- **THEN** leave the recording active and the Inspection succeeded

### Requirement: Reap an inspection podcast episode independently

A recording attached to an Inspection SHALL use its own workflow identity and timeouts. Resume a lost recording once on the same episode from stored script and chapters. Failure after that SHALL affect only media.

#### Scenario: Within the recording limit

- **WHEN** an inspection recording exceeds a Scan episode limit but remains inside its own limit
- **THEN** leave the recording alone

#### Scenario: The recording is lost

- **WHEN** the recording workflow is missing beyond its deadline
- **THEN** resume the same episode without a new report or email

#### Scenario: Recording is lost twice

- **WHEN** the restarted recording stalls again
- **THEN** end only the episode and release outstanding media funds

### Requirement: Terminal reaping preserves remaining evidence

After a second loss or termination past the grace period, the reaper SHALL report the incident and finalize once. Recover verified work before considering failure.

#### Scenario: Evidence survives

- **WHEN** an already restarted Inspection loses its workflow after one verified issue
- **THEN** publish it as partial and release the report hold

#### Scenario: Nothing survives

- **WHEN** a second loss leaves no usable work and no spend
- **THEN** record the failure and its stage and release the hold

### Requirement: Deleted Topics never restart

The reaper SHALL never restart work or deliver content for a deleted Topic. Preserve only permitted operational data. Failure requires zero spend and no usable work. Paid work SHALL have a partial outcome before erasure.

#### Scenario: An unpaid orphan

- **WHEN** the reaper discovers a detached running row with no spend or evidence
- **THEN** record failure once without dispatch or delivery

#### Scenario: A paid orphan

- **WHEN** a worker returns after its Topic was removed with paid work
- **THEN** keep the partial outcome and permitted costs without restoring evidence or sending mail

### Requirement: The sweep recovers six kinds of work with independent media handling

After stale Scans, each sweep SHALL read the rows in progress past their limit: a Podcast Episode at `recording`, a film
at `rendering`, a Topic Post Discussion at `recording`, a topic image render at `pending`, an attachment at `pending`,
and an Inspection at `running`. Inspect recording episodes separately. The reaper SHALL reap all six. A row inside its limit
SHALL be left alone and SHALL NOT be reported. The sweep SHALL log how many rows of each kind it started again and how
many it failed.

#### Scenario: A row inside its limit is left alone

- **GIVEN** a Podcast Episode that began recording an hour ago
- **WHEN** the sweep runs
- **THEN** the Podcast Episode is left recording, and nothing is reported

#### Scenario: The first sweep after a Temporal loss logs its restarts

- **GIVEN** a Podcast Episode, a film, and a discussion each past its limit with no workflow
- **WHEN** the sweep runs
- **THEN** each is started again, and the sweep's log has the count of each kind

#### Scenario: A lost Inspection is started again

- **GIVEN** an Inspection at `running` past its limit with no workflow, spend or usable work yet
- **WHEN** the sweep runs
- **THEN** it is started again once, and the sweep's log has the count of Inspections started again

#### Scenario: A recording is counted separately

- **WHEN** a published report has a stalled recording past its own limit
- **THEN** count recovery under podcast work and leave the Inspection succeeded

### Requirement: The reaper publishes recoverable reports on the original row

At its deadline the reaper SHALL publish unresolved usage as partial with recorded spend even if zero. After checking workflow liveness, the reaper SHALL publish recoverable work as partial on the original row. Resume once under the existing restart rules only where no usable report exists and recovery is possible. Keep the pinned selection, saved results and spend, reconciling later receipts. Never repeat finished steps, publication or delivery.

#### Scenario: A lost pass

- **WHEN** a missing workflow left paid progress and verified reports at step 31
- **THEN** publish all recovered issues once with an interruption reason and retain its spend

#### Scenario: A lost attempt before meaningful work

- **WHEN** the only recovery point records 1800 cents spent of 3000 with no publishable evaluation
- **THEN** publish a partial report explaining the interruption and retain 1800 cents on the original row

#### Scenario: A lost recheck activity

- **WHEN** four of nine rechecks finished before the workflow was lost
- **THEN** preserve those judgments and mark the other five incomplete without assuming a fix

#### Scenario: A previous publication

- **WHEN** the publication marker already exists
- **THEN** write no duplicate findings, events or email and handle media independently

## MODIFIED Requirements

### Requirement: A row whose workflow is gone is started again once

Except for an Inspection with spend, recoverable work or a deleted Topic, a row past its limit whose workflow is closed or not found SHALL have its work started again once, on the same row
and under the same workflow id, and the row SHALL record the time in `restarted_at`. The restart SHALL reuse what
the first run stored: a Podcast Episode's saved script and stored chapters, and a film's stored shots. It SHALL
write no second row, so a discussion started again counts as no second regeneration and bills the user who started
it.

#### Scenario: A lost workflow's Podcast Episode records again

- **GIVEN** a Topic's first Podcast Episode at `recording` past its limit, whose workflow was lost with the Temporal
  database
- **WHEN** the sweep runs
- **THEN** its recording starts again on the same row, the row records the restart, and the chapters already stored
  are not recorded again

#### Scenario: A restarted discussion is no second regeneration

- **GIVEN** a Free user who regenerated one discussion this month, which is stuck at `recording` with no workflow
- **WHEN** the sweep starts it again
- **THEN** the post still has one discussion row for that recording, and the control reads 1 of 2 used this month

#### Scenario: A pending attachment is processed again

- **GIVEN** an attachment at `pending` past its limit whose processing workflow is gone
- **WHEN** the sweep runs
- **THEN** its processing starts again on the same row and the same stored file

### Requirement: A finished Inspection is never reaped

The reaper SHALL preserve every terminal Inspection. Report publication establishes success. Recover or end later media under its own deadlines without modifying that outcome.

#### Scenario: A succeeded Inspection whose topic video renders is left alone

- **GIVEN** an Inspection that is `succeeded` at its `rendering` stage, whose topic video has rendered for five hours
- **WHEN** the sweep runs
- **THEN** the Inspection's row is unchanged

#### Scenario: A lost topic video render is reaped as a film

- **GIVEN** a `succeeded` Inspection whose topic video is at `rendering` past a film's limit with no workflow
- **WHEN** the sweep runs
- **THEN** the film is reaped by a film's own rule, and the Inspection stays `succeeded`

## REMOVED Requirements

### Requirement: An Inspection whose Topic was deleted is failed with no restart

**Reason**: Deletion cannot turn paid work into a failure.

**Migration**: Use “Deleted Topics never restart”.

### Requirement: An Inspection's limit is derived from its workflow through its podcast episode's publish

**Reason**: Publication now precedes the podcast.

**Migration**: Use “The Inspection deadline covers work through report publication”.

### Requirement: A scheduled Inspection's limit includes its chapters' wait for speech

**Reason**: Only the episode depends on speech capacity.

**Migration**: Use “Scheduled speech waits count toward recording time”.

### Requirement: A recording podcast episode that names an Inspection is left to its Inspection's reaping

**Reason**: A published Inspection must survive a stalled recording.

**Migration**: Use “Reap an inspection podcast episode independently”.

### Requirement: An Inspection that was already started again is failed for good

**Reason**: A second loss cannot discard recovered results.

**Migration**: Use “Terminal reaping preserves remaining evidence”.

### Requirement: The sweep reaps six kinds of row left in progress

**Reason**: Stalled recording and unfinished inspection work now have separate recovery outcomes.

**Migration**: Use “The sweep recovers six kinds of work with independent media handling”.

### Requirement: An Inspection started again resumes what it stored

**Reason**: Resuming the whole pass would delay or repeat recoverable work.

**Migration**: Use “The reaper publishes recoverable reports on the original row”.
