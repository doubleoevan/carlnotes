# Spec Delta

## ADDED Requirements

### Requirement: The inspection kind enum holds security

The `inspection_kind` pg enum SHALL add `security` after the existing values. Nothing in the migration that adds the
value SHALL use it as an enum literal, and rows that name it SHALL be written only after that migration commits.
Existing rows SHALL keep their kinds.

#### Scenario: Migrate an existing database

- **WHEN** the migrations run on a database with Performance, Quality and Tech Stack Topics
- **THEN** every existing row keeps its kind and a new Security Topic can be written

### Requirement: The database refuses a public Security Topic

`topics` SHALL hold a check constraint that refuses a row whose `inspection_kind` is `security` and whose `visibility`
is `public`. The constraint SHALL compare the kind as text, so it can ship in the migration that adds the value.

#### Scenario: An insert

- **WHEN** a write inserts a public Security Topic
- **THEN** the database rejects it

#### Scenario: An update

- **WHEN** a write changes a Security Topic's visibility to `public`
- **THEN** the database rejects it and the row keeps its visibility
