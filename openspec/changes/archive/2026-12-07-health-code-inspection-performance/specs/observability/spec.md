# Spec Delta

## MODIFIED Requirements

### Requirement: A Podcast Episode render is traced with its cost, duration, and retries

Every published Podcast Episode's render SHALL be one trace in the existing telemetry, named for the render and grouped
by its Topic and by its Scan, or by its Inspection for an inspection podcast episode, which has no Scan. The trace
SHALL record how long the render took, how many attempts each chapter needed, the speech tier it used, the cost, and
the cost per minute of audio. A render that fails SHALL record its failure reason on the Podcast Episode, and SHALL be
reported to Sentry under an `episode` stage with the Scan, the Topic, and the reason. A failed render of an inspection
podcast episode SHALL be reported with its Inspection in place of the Scan. A render that is skipped SHALL log which
check skipped it. Telemetry SHALL stay optional, and a render with no telemetry keys runs the same.

#### Scenario: A published Podcast Episode's trace shows its cost per minute

- **WHEN** a Podcast Episode publishes
- **THEN** its trace records the render's duration, each chapter's attempt count, the tier, the cost, and the cost per
  audio minute

#### Scenario: A failed render is reported

- **WHEN** no chapter renders, or a script call fails for good
- **THEN** the Podcast Episode is saved as failed with the reason, and Sentry receives a report under the `episode`
  stage naming the Scan and the Topic
- **AND** the report of an inspection podcast episode names its Inspection in place of the Scan

#### Scenario: A left-out chapter is reported

- **WHEN** a chapter is left out
- **THEN** the Podcast Episode publishes, and Sentry receives a report under the `episode` stage naming the Podcast
  Episode, the Topic, the Scan, and how many chapters were left out
- **AND** the report of an inspection podcast episode names its Inspection in place of the Scan

#### Scenario: A skipped render says why

- **WHEN** the budget check skips a render
- **THEN** the worker's log names the Scan and the budget check, and no Podcast Episode row is written

#### Scenario: An inspection podcast episode's trace is grouped by its Inspection

- **WHEN** an inspection podcast episode publishes
- **THEN** its trace is grouped by its Topic and its Inspection and names no Scan
- **AND** it records the render's duration, each chapter's attempt count, the tier, the cost, and the cost per audio
  minute

#### Scenario: A failed inspection podcast episode is reported with its Inspection

- **WHEN** an inspection podcast episode fails to record
- **THEN** it is saved as failed with the reason, and Sentry receives a report under the `episode` stage naming the
  Inspection and the Topic
