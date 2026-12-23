# Spec Delta

## ADDED Requirements

### Requirement: Cited Rust lines are checked with Rust's syntax

A Performance finding that needs control evidence SHALL focus on a call, a registration or a release instruction and
never on a bare function declaration, in Rust as in the other languages. A cited line SHALL count as a worker if its
text registers one or if the source reader found one there.

#### Scenario: A Rust worker behind a release

- **WHEN** a finding cites a release instruction and a Rust line where the source reader found a worker
- **THEN** the finding keeps that line as the worker whose history moves to the release

#### Scenario: A declaration as the focus

- **WHEN** a report focuses on `pub async fn archive(storage: Storage) -> Result<(), Error> {`
- **THEN** the report is refused with the reason to focus on the actual call

#### Scenario: A module-level citation

- **WHEN** a citation runs past the end of its file and its focus line shares only `use`, `pub` or another word of
  Rust's syntax with its explanation
- **THEN** the report is refused, because no word of the explanation is about that line
