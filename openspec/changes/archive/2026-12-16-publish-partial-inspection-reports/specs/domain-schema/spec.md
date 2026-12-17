# Spec Delta

## ADDED Requirements

### Requirement: Finding and charge records commit atomically

For every step the system SHALL commit the private reported findings, cursor, pass fields, usage and step charge together in Postgres. Scope deduplication to the authorized resume chain. Keep physical attempt measurements separate from once-only step charging. No API, cache, MCP or media read can expose unpublished records.

#### Scenario: A write fails halfway

- **WHEN** a transient failure interrupts the transaction after the charge statement
- **THEN** commit neither the charge nor the reports until the complete transaction succeeds

#### Scenario: An acknowledgement is lost

- **WHEN** the same completed step is submitted after a connection loss
- **THEN** return its committed progress without another charge, duplicate issue, tool measurement or public event

#### Scenario: An issue is awaiting publication

- **WHEN** a reader opens a Topic that has new private progress
- **THEN** the reader sees only previously published issues until the new report commits

### Requirement: Inspection queries retry transient Postgres failures

Every query in an Inspection activity and every per-step database write SHALL retry connection errors, terminated connections, serialization failures and deadlocks. Retry an interrupted transaction as a unit with jittered exponential backoff for about 60 seconds or the remaining activity time if shorter. Keep stable step and dispatch identities. Suppress additional spending while a required result or charge remains unsettled.

#### Scenario: An activity loses a connection

- **WHEN** a query fails twice with a transient connection error
- **THEN** retry and return the third result

#### Scenario: A failover lasts several seconds

- **WHEN** Neon recovers after more than five transient failures inside the time limit
- **THEN** the activity continues and commits the step exactly once

#### Scenario: A step write conflicts

- **WHEN** a charge, pass update, finding write or tool measurement encounters a deadlock or serialization failure
- **THEN** retry safely and retain exactly one committed effect

#### Scenario: A permanent database error

- **WHEN** a query has invalid input
- **THEN** do not retry as a transient failure or dispatch a second paid call

### Requirement: Inspection progress survives cache loss

Each Inspection SHALL retain its selected scope, coverage, reason codes, current revision, verified result deltas and once-only step receipts independently of checkpoint objects. Result pages SHALL reside only in the private Postgres tables. Distinguish new charges from inherited Budget spend. Encrypt protected data, support rotation and remove temporary evidence on expiry or deletion. Preserve permitted billing records.

#### Scenario: An error interrupts a pass

- **WHEN** a paid step commits but its save fails
- **THEN** its output and charge can be recovered and the error does not set a Budget-stop flag

#### Scenario: A reader lists omissions

- **WHEN** coverage contains private paths or package names
- **THEN** only authorized readers can access details and no protected names appear in numeric metrics

#### Scenario: A Topic is removed

- **WHEN** temporary progress exists when the Topic is deleted
- **THEN** erase its content, prohibit resume and retain only permitted non-content history

#### Scenario: A historical row

- **WHEN** a client reads an Inspection predating these fields
- **THEN** return the historical status without inventing detailed coverage or billable steps

## MODIFIED Requirements

### Requirement: An Inspection Repository and an Inspection store the measured size

At creation and pin the Inspection Repository SHALL hold the selected whole-file byte sum in inspectable_bytes. Preserve the requested scope separately. The Inspection’s measured size stays null until pin, then holds that same selected size.

#### Scenario: A pin writes both

- **WHEN** an Inspection's pin measures 15,100,000 bytes
- **THEN** the Inspection's `inspectable_bytes` and its Inspection Repository's `inspectable_bytes` are both 15,100,000

#### Scenario: An oversized request

- **WHEN** 60 MB are eligible and 49,980,000 bytes fit
- **THEN** store 49,980,000 as the measured size and record the omitted scope separately

### Requirement: An Inspection Repository records its last inspected commit and its last check

The repository SHALL keep the last complete commit in inspected_commit_sha, initially null, and the nullable last skipped check time in commit_checked_at. A failed or partial Inspection SHALL NOT advance the commit or evidence.

#### Scenario: A succeeded Inspection stores its commit SHA

- **WHEN** an Inspection of the Topic succeeds with complete coverage
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

#### Scenario: A failed Inspection leaves the commit SHA

- **WHEN** an Inspection of the Topic fails
- **THEN** the Inspection Repository keeps the `inspected_commit_sha` of the last complete Inspection

#### Scenario: An unchanged commit writes the check time alone

- **GIVEN** a scheduled inspection Topic whose module paths have not changed since its last complete Inspection
- **WHEN** the sweep reads the default branch and the commit equals `inspected_commit_sha`
- **THEN** `commit_checked_at` is written and no `inspections` row is

#### Scenario: A partial success

- **WHEN** a partial Inspection succeeds at a new commit
- **THEN** preserve the last complete commit and evidence

### Requirement: An Inspection is one execution at one commit SHA

The schema SHALL hold `inspections`, one row for each Inspection: its Topic, its inspection kind, a trigger of
`creation`, `scheduled`, or `manual`, a status of `running`, `succeeded`, or `failed` with a failure reason, its
stage, its `commit_sha`, null until the pin stores it, when it started, its cost in dollars, whether its finding
pass stopped at its Budget, and `finding_usage`, a nullable `jsonb` of the pass's turns, compactions, and input, cache
read, cache write, and output tokens.

#### Scenario: A Topic's first Inspection

- **WHEN** an inspection Topic is created
- **THEN** an `inspections` row exists for it with the trigger `creation` and the status `running`

#### Scenario: A failed Inspection keeps its reason and its cost

- **WHEN** an Inspection spends nothing and cannot recover any usable read or verified issue at the stage `finding`
- **THEN** its row reads `failed` with the failure reason, and its recorded spend is zero

#### Scenario: A pin that pauses the Inspection Repository ends the row failed

- **WHEN** the pin of an Inspection, its workflow's first activity, finds that the repository is archived
- **THEN** the row reads `failed` with a failure reason that names the pause, and its cost is 0

### Requirement: An Inspection's stage is apart from its status

The stage SHALL remain separate from status. Keep pinning, snapshotting, reading, finding, comparing, recording, rendering and done. Failed Inspections retain the reached stage. A report SHALL be succeeded at publication even during recording, rendering or a media pause.

#### Scenario: An Inspection that waited out the recording pause keeps its reason

- **WHEN** a historical failed Inspection with a recording pause reason is read
- **THEN** leave the historical reason intact without assigning it to a new Inspection

#### Scenario: A day-long pause ends only media work

- **WHEN** a recording remains paused for a day after publication
- **THEN** the report remains succeeded without a failure reason and the stage reaches done

#### Scenario: A succeeded Inspection may still be rendering

- **WHEN** an Inspection's podcast episode publishes while its topic video is still rendering
- **THEN** its row reads `succeeded` with the stage `rendering`, and the stage reads `done` once the topic video is
  ready or has failed

### Requirement: An Inspection records its restart

The nullable restarted_at SHALL record the first reaper restart. Recover available work before deciding whether a restart is needed. A second loss SHALL publish remaining work or fail only if nothing usable exists and spend is zero.

#### Scenario: A new row has no restart

- **WHEN** an `inspections` row is written
- **THEN** its `restarted_at` is null

#### Scenario: A restart by the reaper is recorded on the row

- **WHEN** the reaper restarts an Inspection
- **THEN** that row's `restarted_at` holds the time, and no other row changes
