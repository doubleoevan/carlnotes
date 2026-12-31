## MODIFIED Requirements

### Requirement: A Performance inspection's finding pass stops at its Budget and keeps what it verified

The Performance finding pass SHALL have no step limit. Bound new passes by twice the confirmed estimate and the funded reservation after protecting finishing work. Legacy runs keep their original limits. Do not authorize a call that can exceed the remaining pass Budget. At the limit stop locally, retain verified findings and continue reporting. Record unfinished subjects and preserve the last complete baseline.

#### Scenario: A long pass has no step limit

- **GIVEN** a finding pass with a Budget of 103,000 cents that has made 500 turns and spent 9,000 cents
- **WHEN** the model asks for another tool call
- **THEN** the pass SHALL make it

#### Scenario: The pass reaches its Budget

- **GIVEN** a fully funded Inspection quoted at 51,500 cents that reserved 106,000 cents
- **WHEN** the pass's model calls have cost 103,000 cents at step 1,410
- **THEN** it SHALL stop without another paid call
- **AND** the findings it had reported and verified SHALL be kept

#### Scenario: A smaller reservation lowers the pass's Budget

- **GIVEN** a new Inspection quoted at 10,000 cents that reserved 12,000 cents
- **WHEN** the pass's model calls have cost 9,000 cents
- **THEN** it SHALL stop without another paid call
- **AND** 3,000 cents SHALL stay for the architecture read, the rechecks, the podcast episode, and the topic video

#### Scenario: A limit is not a failure

- **WHEN** a finding pass stops at its Budget
- **THEN** the Inspection SHALL NOT fail for that reason
- **AND** the architecture read SHALL still be made

#### Scenario: A worker resumes beyond $500
- **WHEN** a fully funded $515 read resumes after spending $600 on finding issues
- **THEN** carry forward that spend and let the pass finish inside its $1,030 allowance
- **AND** after reaching that allowance, run no more finding calls and keep the verified work
