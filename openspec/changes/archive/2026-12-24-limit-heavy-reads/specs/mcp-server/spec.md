## MODIFIED Requirements

### Requirement: read_activity returns the caller's own activity

The server SHALL expose `read_activity`, returning what the activity page shows the caller: the topics they follow, the
invites they received with each invite's id, and the invites they sent. Followed Topics and sent invites SHALL return
their first 50 rows with the count of all, and an optional `table` input SHALL return another page or order of one of
them. A visitor SHALL get the connect-an-account result.

#### Scenario: A pending invite includes its id

- **WHEN** a user with a pending team invite calls `read_activity`
- **THEN** the result lists the invite with the id `respond_to_invite` takes

#### Scenario: An agent reads past the first 50 followed Topics

- **GIVEN** a user who follows 70 Topics
- **WHEN** an agent calls `read_activity` with the `table` input naming the second page of followed Topics
- **THEN** the result lists the other 20
