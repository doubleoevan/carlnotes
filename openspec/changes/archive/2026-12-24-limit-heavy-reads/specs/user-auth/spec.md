## ADDED Requirements

### Requirement: The sweep deletes expired sessions

The scheduled sweep SHALL delete expired session rows, oldest first and at most 1,000 a sweep. It SHALL delete no
session that has not expired.

#### Scenario: A backlog of expired sessions

- **GIVEN** 1,500 expired sessions and one current session
- **WHEN** two sweeps run
- **THEN** the first deletes the 1,000 oldest, the second deletes the other 500, and the current session stays
