## ADDED Requirements

### Requirement: Estimate the relevant read

All kinds SHALL use the same relevant file selection for estimates, limits, snapshots, maps and reads, count exclusions separately, and present one estimated price. Worker contention shall queue work.

#### Scenario: A broad subject needs more time

- **WHEN** the estimate is exhausted and eligible files remain
- **THEN** continue within the measured runaway guard, share unused funds and preserve verification funds

#### Scenario: Estimate calculation fails

- **WHEN** a live estimate fails
- **THEN** use the default and show one Run button with an overage line where needed
