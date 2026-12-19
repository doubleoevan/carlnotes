# development-database Specification

## Purpose
Keep shared development data recoverable and its schema reproducible from committed migrations.
Isolate feature work on separate database branches and report migration lag separately from schema drift.

## Requirements

### Requirement: Preserve development state during replacement
The system SHALL preserve the original dev state, isolate schema-changing worktrees, and verify every shared row and sequence before switching dev.

#### Scenario: Copy mismatch
- **WHEN** a count, key set, checksum, foreign key or sequence differs
- **THEN** dev retains its existing connection and the mismatch identifies its table or sequence

#### Scenario: Successful copy
- **WHEN** all checks pass with dev writers stopped
- **THEN** shared dev uses the replayed database and the archive remains available for rollback

### Requirement: Enforce migration targets
The migration entry point SHALL reject an unknown target or a feature checkout targeting shared dev before making any changes.

#### Scenario: Isolated feature work
- **WHEN** the owner provisions a worktree
- **THEN** its local environment selects its own Neon branch without changing tracked files

### Requirement: Detect drift
CI SHALL compare committed upgrades and fresh installations against each other and the model, protect released migrations and check live dev after migration and nightly.

#### Scenario: Dev is behind
- **WHEN** dev records a valid prefix of committed migrations
- **THEN** check that prefix against the live catalog and report the remaining lag separately

#### Scenario: History changed
- **WHEN** a released migration changes or disappears
- **THEN** replay fails without requiring hosted credentials
