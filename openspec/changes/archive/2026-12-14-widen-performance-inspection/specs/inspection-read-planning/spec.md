# Spec Delta

## ADDED Requirements

### Requirement: Performance ties the read to the selected file rules

The first eligible Performance read under wider file rules SHALL require a newly priced full read. The preview, confirmation, stored snapshot, checkpoint and incremental baseline SHALL agree on the selection and rules. An old quote, checkpoint or baseline SHALL NOT certify coverage of the new subjects. Schedule, unchanged-commit skips and owner Full re-read rules still apply.

#### Scenario: Same paths and commit under different rules

- **WHEN** an owner requests a Full re-read after Performance file selection changes
- **THEN** the preview includes the newly eligible files and rejects a confirmation for the old selection
- **AND** the new Inspection cannot resume a five-subject checkpoint or reuse its coverage

#### Scenario: Retry under the same rules

- **WHEN** a worker resumes the same Inspection at the same commit and selection
- **THEN** it retains the verified evidence, coverage, elapsed allowance and spend of the completed steps

### Requirement: An incremental Performance read follows changes to guardrails and worker placement

Performance SHALL follow changes in both directions between a call and its controls, and between a job, worker, queue, capacity signals and release. Include added, changed, renamed and removed definitions even without an import edge. Keep mandatory rechecks and the existing expansion limits. Require a fresh full-read estimate when the necessary evidence exceeds them.

#### Scenario: Only a proxy setting changes

- **GIVEN** a model call inherited its only deadline from a proxy
- **WHEN** the proxy drops that deadline and the call is unchanged
- **THEN** the incremental read checks the call, its callers and the current route for another effective deadline
- **AND** it can discover a new Inspection Finding at the unchanged call site

#### Scenario: Only the deployment or queue signal changes

- **WHEN** a release separates a long job from the interactive worker or a backlog alert starts watching the queue
- **THEN** the read revisits the unchanged registration and any affected Inspection Findings
- **AND** a later removal of that control also brings the registration back into the read

#### Scenario: Changes outside either new subject

- **WHEN** only an unrelated module changes
- **THEN** the static pre-pass on the full selection determines both subjects’ applicability without saved coverage references
- **AND** the report uses the whole selection to determine coverage even when the diff contains no relevant lines

#### Scenario: Required evidence cannot fit

- **WHEN** following a shared helper to every affected caller would exceed the existing byte allowance
- **THEN** the planner selects a full read for insufficient coverage and applies the existing estimate and confirmation rules
- **AND** a partial or failed read never advances the last complete baseline
