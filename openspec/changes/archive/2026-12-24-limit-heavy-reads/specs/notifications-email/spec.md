## ADDED Requirements

### Requirement: Notifications emails go out in batches

The sweep SHALL send notifications emails in batches of at most 100 recipients, one call a batch under an idempotency
key. It SHALL store each recipient's day before the send, so a second sweep sends nothing. A batch that fails SHALL NOT
stop another batch.

#### Scenario: A second sweep on the same day

- **WHEN** a sweep runs after another sent the day's emails
- **THEN** it sends no email to those recipients

### Requirement: A rejected notifications email goes to the next sweep

A call that fails for a reason that can pass SHALL be tried up to three times. If the mailer rejects a batch for what a
message says, the sweep SHALL send each of its messages alone. The day of each recipient whose email was not accepted
SHALL be deleted, so the next sweep sends it.

#### Scenario: One message the mailer rejects

- **GIVEN** a batch of 100 emails, one with an address the mailer rejects
- **WHEN** the sweep sends it
- **THEN** the other 99 go out, and the rejected recipient's day is deleted

#### Scenario: The mailer is down

- **WHEN** every attempt of a batch fails
- **THEN** its recipients' days are deleted, the failure is reported, and the next sweep sends their emails
