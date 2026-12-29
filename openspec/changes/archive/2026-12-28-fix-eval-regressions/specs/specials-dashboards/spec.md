## ADDED Requirements

### Requirement: Blank Dashboard batches use the existing retry allowance
A writer SHALL retry an empty set of usable notes inside its two-attempt limit, subject to the daily allowance. The selected writer's price SHALL bound the daily spend at $2.

#### Scenario: An empty Dashboard AI summary can retry
- **WHEN** the first attempt returns no usable note and the allowance permits another attempt
- **THEN** the second attempt can supply the note

#### Scenario: A retry is denied
- **WHEN** no allowance remains
- **THEN** the writer sends no further request and preserves the page fallback

#### Scenario: Account for actual usage
- **WHEN** 23 ordinary inexpensive calls have settled and a 24th Dashboard requests a note
- **THEN** it can still receive a note if the remaining budget covers the request
- **AND** the shared $2 daily limit includes concurrent reservations and unresolved calls

#### Scenario: Write platform notes first
- **WHEN** a scheduled build covers the public windows and subject Dashboards
- **THEN** the platform Dashboard has its opportunity to write both windows before subject summaries draw from the allowance

#### Scenario: Lose the shared spending record
- **WHEN** Redis loses the balance after a worker initializes the day
- **THEN** neither public nor subject requests can start a second budget that day

#### Scenario: Public work is delayed
- **WHEN** the public build is still pending 15 minutes after midnight UTC
- **THEN** the sweep can start subject snapshots, images and retention without allowing early spending
