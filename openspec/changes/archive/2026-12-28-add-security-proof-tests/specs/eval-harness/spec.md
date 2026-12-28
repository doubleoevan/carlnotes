# Spec Delta

## MODIFIED Requirements

### Requirement: The Security suite checks its model and its redaction

The Security suite SHALL assert that every Security call it makes names a Security alias that resolves to Claude Opus,
and that no finding or architecture read it stores holds the fixture's planted secret value. The suite SHALL check its guidance and any rechecks for the same marker. Unit tests SHALL cover titles and Fix Prompts.

#### Scenario: A planted secret

- **WHEN** the fixture commits a fake key with a unique marker
- **THEN** the suite finds the `hardcodedSecret` issue and fails if the marker appears in a finding or the architecture
  read it stores

#### Scenario: A wrong alias

- **WHEN** a Security call names any alias outside the Security set
- **THEN** the suite fails before scoring
