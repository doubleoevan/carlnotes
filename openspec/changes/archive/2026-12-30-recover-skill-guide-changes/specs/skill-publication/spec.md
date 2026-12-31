## ADDED Requirements

### Requirement: Describe every indexed change

Each installed index row SHALL describe the change using checked data. The verifier SHALL rebuild every file exactly and retain verification of earlier published files.

#### Scenario: Multiple entries share an API

- **WHEN** a reader sees multiple rows for the same API
- **THEN** each row states what changed and links to its own reason, fix and range

#### Scenario: A proposal alters the summary

- **WHEN** supplied summary text differs from the trusted renderer
- **THEN** verification fails even if all example programs pass
