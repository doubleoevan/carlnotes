## MODIFIED Requirements

### Requirement: Protect enterprise full-read quality

For all plans and kinds the system SHALL guard the finding pass at twice the confirmed estimate in cents. With no estimate use $500. Never exceed funded money after protecting finishing work. Keep provider limits, prior charges and admitted limits on resume.

#### Scenario: Generous plan balance
- **WHEN** a full or incremental read is quoted at $102.46 with sufficient funds
- **THEN** hold $204.92 for finding issues and $30 for finishing

#### Scenario: Available funds reduce the pass
- **WHEN** $120 is available against the same $102.46 estimate
- **THEN** hold at most $120, protect $30 and allow at most $90 for finding issues

#### Scenario: Minimum and maximum
- **WHEN** a fully funded read is quoted at $5.01 or $515
- **THEN** allow $10.02 or $1,030 respectively to find issues

#### Scenario: A legacy run has no estimate
- **WHEN** the worker has neither an admitted limit nor a confirmed estimate
- **THEN** use $500 for finding issues, subject to the original hold
