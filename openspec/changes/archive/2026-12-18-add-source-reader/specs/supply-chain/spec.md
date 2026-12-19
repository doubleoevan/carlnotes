# Spec Delta

## ADDED Requirements

### Requirement: The source reader's Rust dependencies are pinned, updated and audited

The crate SHALL commit its lockfile and build with it locked. One file SHALL pin the Rust toolchain, and preflight
SHALL fail if it differs from the Dockerfile's Rust image. Dependabot SHALL keep the crate's dependencies current,
and the advisory audit SHALL cover the crate's lockfile under the existing allowlist rules.

#### Scenario: A build with a stale lockfile

- **WHEN** `Cargo.toml` names a dependency the lockfile does not hold
- **THEN** the image build and the CI build fail

#### Scenario: The toolchain pin differs from the image

- **WHEN** the pinned toolchain and the Dockerfile's Rust image tag name different versions
- **THEN** the dependency pin check fails in preflight

#### Scenario: A week's crate updates arrive grouped

- **WHEN** several crates publish patch releases in one week
- **THEN** one Dependabot pull request for the crate holds them together

#### Scenario: An advisory in a crate

- **WHEN** a high or critical advisory that is not allowlisted affects a crate in the lockfile
- **THEN** the `advisories` job fails

### Requirement: CodeQL analyzes the source reader's Rust

CodeQL SHALL analyze the crate's Rust on the same triggers as the JavaScript and TypeScript analysis.

#### Scenario: A pull request changes the crate

- **WHEN** a pull request changes a file of the crate
- **THEN** its new Rust findings show on the pull request
