## ADDED Requirements

### Requirement: Migration replay gates production builds
The start-release job SHALL require a successful isolated migration replay.

#### Scenario: Failed or skipped replay
- **WHEN** replay fails, is cancelled or is skipped
- **THEN** no release is started
