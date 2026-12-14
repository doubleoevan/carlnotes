## MODIFIED Requirements

### Requirement: A script call waits out a model rate limit

The outline call and each script segment call SHALL be tried again with a backoff that starts at 30 seconds and
doubles, for up to an hour from the time the call was scheduled, in place of three attempts a second or two apart. A
rate limit or an overloaded model SHALL delay a Podcast Episode and SHALL NOT fail it. A draft that fails its schema
on every try and a script call that finds the budget spent SHALL still fail the Podcast Episode with no further
attempt. A script call that the provider refuses as invalid with a 400, such as a schema it does not take, SHALL
fail the Podcast Episode with no further attempt too, because the same request fails the same way on every attempt,
and the failure SHALL be reported once.

#### Scenario: A two-minute rate limit delays the Podcast Episode

- **GIVEN** a model that answers every script call with a 429 for two minutes
- **WHEN** a Podcast Episode's outline is written
- **THEN** the outline is written on a later attempt, and the Podcast Episode records and publishes

#### Scenario: A spent budget still fails with no retry

- **WHEN** an outline call finds the budget spent
- **THEN** no further attempt is made, and the Podcast Episode is saved as failed with that reason

#### Scenario: A schema the provider refuses fails with no retry

- **GIVEN** a provider that answers every chapter call with a 400 that names an invalid schema
- **WHEN** an Inspection's podcast episode writes its chapters
- **THEN** each chapter call is made once, the Podcast Episode is saved as failed once, and nothing is recorded or
  published
