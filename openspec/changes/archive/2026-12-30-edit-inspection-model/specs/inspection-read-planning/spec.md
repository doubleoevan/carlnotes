## MODIFIED Requirements

### Requirement: Estimate the relevant read

All kinds SHALL use the same relevant file selection for estimates, limits, snapshots, maps and reads, count exclusions separately, and present one estimated price or measured range. Worker contention shall queue work.

#### Scenario: A broad subject needs more time

- **WHEN** the estimate is exhausted and eligible files remain
- **THEN** continue within the measured runaway guard, share unused funds and preserve verification funds

#### Scenario: Estimate calculation fails

- **WHEN** a live estimate fails
- **THEN** use the default and show one Run button with an overage line where needed

#### Scenario: A new Inspection uses a qualified reader
- **WHEN** the owner chooses Opus in New inspection
- **THEN** use the measured file count and bytes for the shared read and include applicable reviews before computing the range
- **AND** use the same cents at confirmation and creation

#### Scenario: A model change needs a full read
- **WHEN** the next read follows a saved model change, including a change on the same commit
- **THEN** perform a full read and show “The inspection model changed.” ahead of any generic reason about the last inspection
- **AND** allow incremental reads again after a complete compatible result
