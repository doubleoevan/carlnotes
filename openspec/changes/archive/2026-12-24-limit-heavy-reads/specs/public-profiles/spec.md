## MODIFIED Requirements

### Requirement: A person's own profile reads their Topics from its page read

A person's own profile page SHALL draw its topics table from the Topic rows its page read returns, and SHALL NOT read
the Activity page's payload for them. The Activity read SHALL send the reads that do not depend on one another together,
where it sent each after the one before it. It SHALL return the first 50 followed Topics and the first 50 sent invites
with the count of each.

#### Scenario: One's own profile sends no Activity read

- **WHEN** a signed-in person opens their own profile
- **THEN** the topics table, with its email and active controls, is drawn from the page read, and no `GET /api/activity`
  is sent

#### Scenario: The Activity read runs its reads together

- **WHEN** `GET /api/activity` loads for a person with Topics
- **THEN** its independent reads run together, and the response holds the first 50 followed Topics and the first 50 sent
  invites with the count of each
