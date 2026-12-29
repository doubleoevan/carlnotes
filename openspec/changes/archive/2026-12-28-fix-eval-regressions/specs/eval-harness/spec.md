## ADDED Requirements

### Requirement: Compare Dashboard writers with an independent grader
The Dashboard AI summary eval SHALL use a grader whose deployed model differs from all compared writers. A comparison SHALL keep the same rubrics, cases and 90% thresholds for original and added cases. Saved-output grading SHALL be distinguished from new writer calls.

#### Scenario: Compare previously measured notes
- **WHEN** the grader changes
- **THEN** the same saved notes can be judged without regenerating them
- **AND** the results distinguish the original grader from the new one

#### Scenario: Aliases resolve to the same model
- **WHEN** a writer and the grader would use the same underlying model
- **THEN** the shared harness rejects the run before any paid request
