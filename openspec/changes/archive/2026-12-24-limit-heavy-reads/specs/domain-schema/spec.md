## MODIFIED Requirements

### Requirement: An Inspection Repository records its last inspected commit and its last check

The repository SHALL keep the last complete commit in inspected_commit_sha, initially null, and the nullable last
skipped check time in commit_checked_at. It SHALL also keep next_inspection_check_at, the nullable time the sweep next
checks it. A failed or partial Inspection SHALL NOT advance the commit or evidence.

#### Scenario: A succeeded Inspection stores its commit SHA

- **WHEN** an Inspection of the Topic succeeds with complete coverage
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

#### Scenario: A failed Inspection leaves the commit SHA

- **WHEN** an Inspection of the Topic fails
- **THEN** the Inspection Repository keeps the `inspected_commit_sha` of the last complete Inspection

#### Scenario: An unchanged commit writes the check time alone

- **GIVEN** a scheduled inspection Topic whose module paths have not changed since its last complete Inspection
- **WHEN** the sweep reads the default branch and the commit equals `inspected_commit_sha`
- **THEN** `commit_checked_at` is written and no `inspections` row is

#### Scenario: A partial success

- **WHEN** a partial Inspection succeeds at a new commit
- **THEN** preserve the last complete commit and evidence
