# Spec Delta

## ADDED Requirements

### Requirement: An Inspection's limit runs from its start or its restart

An Inspection's limit SHALL run from the time its row was written. If the reaper started the row again, the limit
SHALL run from that restart, which the reaper SHALL read from the row's `restarted_at`.

#### Scenario: An Inspection in its finding pass is inside its limit

- **GIVEN** an Inspection whose row was written 50 minutes ago and whose finding pass is still on its first attempt
- **WHEN** the sweep runs
- **THEN** the Inspection is inside its limit, is left `running`, and nothing is reported

#### Scenario: A restarted Inspection gets a full limit

- **GIVEN** an Inspection that the reaper started again two minutes ago
- **WHEN** the next sweep runs
- **THEN** the Inspection is inside its limit and is left `running`

### Requirement: An Inspection's limit is derived from its workflow through its podcast episode's publish

An Inspection's limit SHALL be derived from the timeouts of `runInspectionWorkflow` with every step it waits on until
its podcast episode publishes, plus the reaper's margin, as every reaper limit is. It SHALL include the three attempts
of the finding pass, the timeouts of `recordInspectionPodcastEpisodeWorkflow`, which are sized for 150 minutes of
audio, and the day that an Inspection may wait at its `recording` stage while an admin's recording pause is on.

#### Scenario: A third attempt of the finding pass is inside the limit

- **GIVEN** an Inspection whose row was written five hours ago and whose finding pass is on its third attempt
- **WHEN** the sweep runs
- **THEN** the Inspection is inside its limit, is left `running`, and nothing is reported

#### Scenario: An Inspection that waits on a recording pause is inside its limit

- **GIVEN** an Inspection that has waited ten hours at its `recording` stage while an admin's recording pause is on
- **WHEN** the sweep runs
- **THEN** the Inspection is inside its limit, is left `running`, and nothing is reported

#### Scenario: A long recording is inside the Inspection's limit

- **GIVEN** an Inspection at its `recording` stage whose recording workflow is inside its own timeouts, and whose
  podcast episode began recording longer ago than the limit of a manual Scan's Podcast Episode
- **WHEN** the sweep runs
- **THEN** the Inspection is inside its limit, is left `running`, and nothing is reported

### Requirement: A scheduled Inspection's limit includes its chapters' wait for speech

A scheduled Inspection's chapters wait for speech on the `episode-scheduled-chapters` queue as a scheduled Scan's do.
A scheduled Inspection's limit SHALL include that wait, as the limit of a scheduled Scan's Podcast Episode does.

#### Scenario: A scheduled Inspection's chapters wait for speech inside the limit

- **GIVEN** a scheduled Inspection at its `recording` stage whose chapters have waited five hours for speech capacity
- **WHEN** the sweep runs
- **THEN** the Inspection is inside its limit and is left `running`

### Requirement: A recording podcast episode that names an Inspection is left to its Inspection's reaping

The reaper SHALL restart the Inspection's row alone. It SHALL neither start again nor fail, as a Podcast Episode, a
Podcast Episode at `recording` that names an Inspection. The Inspection's restart SHALL go on with the recording on
the same Podcast Episode row from its saved script and stored chapters. The path that fails an Inspection SHALL fail
its recording Podcast Episode with it.

#### Scenario: An inspection podcast episode is not reaped as a Podcast Episode

- **GIVEN** a Podcast Episode of the kind `inspection` at `recording`, which has no Scan and began recording longer
  ago than the limit of a Scan's Podcast Episode, and whose Inspection is inside its limit
- **WHEN** the sweep runs
- **THEN** the Podcast Episode is left `recording`, it is not failed for having no Scan, and nothing is reported

#### Scenario: A lost recording is started again through its Inspection

- **GIVEN** an Inspection at `running` past its limit at its `recording` stage, with no workflow
- **WHEN** the sweep runs
- **THEN** the Inspection's workflow is started again under `inspection-<inspectionId>`, the recording goes on for the
  same Podcast Episode row from its saved script and stored chapters, and the Inspection's row records the time in
  `restarted_at`

#### Scenario: A second loss fails the recording with its Inspection

- **GIVEN** an Inspection at its `recording` stage that the reaper started again, past its limit again with no
  workflow
- **WHEN** the sweep runs
- **THEN** the Inspection is `failed` with the reaper's reason, and its recording Podcast Episode is failed with it

### Requirement: An Inspection started again keeps its row and its commit

An Inspection that the reaper starts again SHALL keep its row and its workflow id `inspection-<inspectionId>`, so a
restart of one row is idempotent by that id, and SHALL write no second Inspection row. It SHALL read its row's module
paths, at its row's commit SHA if its first step pinned one, and SHALL pin no newer commit. The restart SHALL bill the
Topic's owner and keep who started it.

#### Scenario: An Inspection lost before its pin reads the default branch

- **GIVEN** an Inspection at `running` past its limit, whose workflow was lost before its first step stored a commit
  SHA
- **WHEN** the sweep starts it again
- **THEN** its first step pins the default branch's commit SHA on the same row, and no second Inspection row is written

#### Scenario: Two restarts of one row start one workflow

- **GIVEN** an Inspection at `running` past its limit with no workflow
- **WHEN** two sweeps start it again a moment apart
- **THEN** one workflow starts under `inspection-<inspectionId>`, and the second start finds that workflow and starts
  no other

#### Scenario: A restart is no second Inspection

- **GIVEN** a scheduled Inspection that the reaper started again
- **WHEN** it succeeds
- **THEN** the Topic has one Inspection row for that start, at the commit SHA the first attempt pinned

### Requirement: An Inspection started again resumes what it stored

An Inspection that the reaper starts again SHALL pay for nothing twice: each step whose output is already stored SHALL
return at once. It SHALL reuse its stored snapshot, resume its finding pass from the messages, the step number, and
the Budget that its checkpoint object holds, and skip each recheck whose result that object holds. It SHALL write its
Inspection Findings at most once, and its podcast episode SHALL record on the same row from what it stored.

#### Scenario: A lost Inspection resumes its finding pass

- **GIVEN** an Inspection at `running` past its limit, whose workflow was lost after its finding pass stored step 31
- **WHEN** the sweep runs
- **THEN** its workflow starts again for the same row, the finding pass goes on from the messages it stored through
  step 31 and repeats none of those steps, and the row records the time in `restarted_at`

#### Scenario: A restarted finding pass keeps the Budget it spent

- **GIVEN** an Inspection whose workflow was lost after its finding pass spent 1800 cents of its 3000 cent Budget
- **WHEN** the sweep starts it again
- **THEN** the pass reads the messages, the step number, and the Budget from its checkpoint object, and stops once 1200
  more cents are spent

#### Scenario: A restart during the rechecks repeats no stored recheck

- **GIVEN** an Inspection whose workflow was lost after its recheck activity stored the results of 4 of 9 Inspection
  Findings
- **WHEN** the sweep starts it again
- **THEN** the finding pass is not repeated, the 4 stored results are kept with the Budget they spent, and the recheck
  calls go on with the fifth Inspection Finding

#### Scenario: A restart after the comparison writes no Inspection Finding twice

- **GIVEN** an Inspection whose `findings_written_at` is set, lost while its podcast episode recorded
- **WHEN** the sweep starts it again
- **THEN** no Inspection Finding and no Inspection Finding Event is written again, and the recording reuses the
  chapters already stored

### Requirement: An Inspection whose Topic was deleted is failed with no restart

An Inspection at `running` past its limit whose Topic was deleted has no workflow id to start, because its row's Topic
is cleared. The reaper SHALL fail it with no restart, whether or not it was started again before, and SHALL report the
failure. Its row and the cost on it SHALL stay.

#### Scenario: A deleted Topic's Inspection is failed with no restart

- **GIVEN** an Inspection at `running` past its limit whose Topic was deleted during its finding pass
- **WHEN** the sweep runs
- **THEN** the Inspection is `failed` with the reaper's reason, no workflow is started for it, and its row keeps its
  cost

### Requirement: An Inspection that was already started again is failed for good

An Inspection that the reaper already started again, and that passes its limit again with no workflow, SHALL be
marked failed through the path that its own workflow fails it by. The failure SHALL be reported, not only
logged.

#### Scenario: A second loss fails the Inspection

- **GIVEN** an Inspection that the reaper started again, past its limit again with no workflow
- **WHEN** the sweep runs
- **THEN** the Inspection is `failed` with the reaper's reason, the failure is reported, and the Inspection's status
  read returns `failed` with the stage it had reached

### Requirement: A finished Inspection is never reaped

The reaper SHALL never change a `succeeded` or `failed` Inspection. An Inspection is `succeeded` once its podcast
episode publishes, so the reaper SHALL NOT read an Inspection at its `rendering` stage whose topic video still renders.
That topic video SHALL be reaped by a film's own rule.

#### Scenario: A succeeded Inspection whose topic video renders is left alone

- **GIVEN** an Inspection that is `succeeded` at its `rendering` stage, whose topic video has rendered for five hours
- **WHEN** the sweep runs
- **THEN** the Inspection's row is unchanged

#### Scenario: A lost topic video render is reaped as a film

- **GIVEN** a `succeeded` Inspection whose topic video is at `rendering` past a film's limit with no workflow
- **WHEN** the sweep runs
- **THEN** the film is reaped by a film's own rule, and the Inspection stays `succeeded`

## MODIFIED Requirements

### Requirement: The sweep reaps six kinds of row left in progress

After stale Scans, each sweep SHALL read the rows in progress past their limit: a Podcast Episode at `recording`, a film
at `rendering`, a Topic Post Discussion at `recording`, a topic image render at `pending`, an attachment at `pending`,
and an Inspection at `running`, which covers its Podcast Episode. The reaper SHALL reap all six. A row inside its limit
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

- **GIVEN** an Inspection at `running` past its limit with no workflow
- **WHEN** the sweep runs
- **THEN** it is started again once, and the sweep's log has the count of Inspections started again

#### Scenario: A recording that names an Inspection is counted with its Inspection

- **GIVEN** an Inspection at `running` past its limit with no workflow, whose podcast episode is at `recording`
- **WHEN** the sweep runs
- **THEN** the sweep's log counts one Inspection started again and no Podcast Episode

## RENAMED Requirements

- FROM: `### Requirement: The sweep reaps five kinds of row left in progress`
- TO: `### Requirement: The sweep reaps six kinds of row left in progress`
