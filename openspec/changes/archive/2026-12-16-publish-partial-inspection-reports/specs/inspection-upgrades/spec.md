# Spec Delta

## MODIFIED Requirements

### Requirement: Explain incomplete package checks

Tech Stack SHALL retry transient registry and package failures independently. After exhaustion, skip the affected lookup, preserve verified changes and record each gap with its package or file and a safe reason. Exclude synthetic evaluation projects. Show gaps alongside the grade and in the Inspection log on web and mobile.

#### Scenario: A dependency has missing release notes
- **WHEN** an inspection can verify one release but lacks evidence for another
- **THEN** retain verified changes and name the package and the missing evidence in the report

#### Scenario: A workspace cannot be read
- **WHEN** a file cannot be parsed or selected
- **THEN** identify the affected path and reason without guessing a package or revealing raw errors

#### Scenario: A synthetic project is present
- **WHEN** a repository includes eval fixture projects alongside real workspaces
- **THEN** their declarations and calls contribute neither findings nor coverage gaps

#### Scenario: An older report only records partial coverage
- **WHEN** no detailed reasons were stored
- **THEN** show a plain partial coverage line without inventing reasons

#### Scenario: A library or optional workspace file cannot be read
- **WHEN** a package lookup or an optional metadata request fails temporarily
- **THEN** finish the independent checks, keep verified findings and report the gap without suppressing cancellation or loss of repository access

#### Scenario: A registry lookup recovers

- **WHEN** the first lookup fails transiently and its retry succeeds
- **THEN** evaluate that evidence once and record no outstanding gap

#### Scenario: A registry remains unavailable

- **WHEN** one package fails all retries and another has a verifiable change
- **THEN** publish the other change, name the unchecked package and keep its prior evidence intact
