# Spec Delta

## ADDED Requirements

### Requirement: Subject scopes are reproducible

A read SHALL bind each subject to a deterministic set of paths in the pinned selection. Include relevant static candidates, direct imports and callers for issues that cross files. Respect module boundaries, file groups and incremental evidence limits after expansion. Use the eligible domain when a detector cannot resolve the scope reliably. Never run repository code, tools or configuration.

#### Scenario: A shared query changes

- **WHEN** an unchanged handler loops over a changed query in a selected package
- **THEN** the Database queries scope includes the handler, the query and its direct local imports
- **AND** no dependency traversal admits an unselected package, a test helper or an unrelated transitive import

#### Scenario: Incremental evidence cannot fit

- **WHEN** a mandatory caller or control cannot be checked within the incremental allowance
- **THEN** obtain a new full-read estimate before charging for broader traversal and preserve mandatory rechecks

#### Scenario: A monitoring policy changes without an import edge

- **WHEN** a queue enters or leaves a monitor and its consumer is unchanged
- **THEN** include the affected registration at its original source location, within the incremental allowance
- **AND** require a Full quote if the registration cannot be resolved or will not fit

#### Scenario: Incomplete mapping

- **WHEN** a map is truncated or an unsupported language makes a relevant operation uncertain
- **THEN** widen the affected subject within its permitted domain and record any unresolved gap instead of claiming absence

### Requirement: Performance reads the evidence for each subject

Performance SHALL limit Database queries to database and ORM operations and callers, Frontend rendering and bundle to frontend and bundler files, Concurrency and jobs to workers, jobs and fan-out candidates, AI guardrails to model calls, and Worker reliability to workers, queues, schedules and release or deployment configuration. Include related control evidence. Hot-path I/O and Memory and allocation SHALL each keep the whole eligible selection.

#### Scenario: A mixed application

- **WHEN** a selection has a view, bundler config, ORM, queue consumer, unbounded fan-out, model client, release job and unrelated arithmetic module
- **THEN** each narrow subject receives its applicable files and supporting context only
- **AND** both broad subjects receive all eligible files including the arithmetic module

#### Scenario: A model client and a deployment live in different places

- **WHEN** a job calls a client through a wrapper and a release file controls worker shutdown
- **THEN** AI guardrails can read the call, wrapper and guards and Worker reliability can read the job, worker and deployment
- **AND** neither subject needs to read unrelated frontend code to finish

### Requirement: Evidence policy versions travel with the read

The system SHALL record file, subject scope and individual scanner rules versions with the subject roster and selection. Bind preview, confirmation, pinned evidence, recovery and baseline compatibility to that policy. A scope change SHALL retain complete baseline coverage and add only newly uncovered files to the incremental read. Only narrow subjects whose every finding type is covered. Preserve the unchanged-commit rule and explicit Full inspection option.

#### Scenario: One scanner changes

- **WHEN** a Cleanup rules version changes while the commit and module paths stay the same
- **THEN** reject an old confirmation before manual spend but reuse prior complete coverage and read only newly uncovered files plus normal changes
- **AND** an already running Inspection continues under its pinned policy

#### Scenario: A reader model changes

- **WHEN** a Topic moves from Fable to Opus
- **THEN** require a fresh full read before using incremental evidence on the new model

#### Scenario: A compatible retry loses its checkpoint

- **WHEN** the same authorized read resumes using committed progress after the checkpoint disappears
- **THEN** recover its scope, findings, reads, elapsed allowance and charges once without expanding the evidence or renewing the Budget
