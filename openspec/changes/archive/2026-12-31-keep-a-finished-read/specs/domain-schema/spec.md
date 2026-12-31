# Spec Delta

## MODIFIED Requirements

### Requirement: An Inspection Repository records its last inspected commit and its last check

The repository SHALL keep the commit of the last finished read in inspected_commit_sha, initially null, and the
nullable last skipped check time in commit_checked_at. It SHALL also keep next_inspection_check_at, the nullable time
the sweep next checks it. A failed Inspection or an unfinished read SHALL NOT advance the commit or evidence. A finished
read SHALL advance both even if its report is partial, as `inspection-read-planning` rules.

#### Scenario: A succeeded Inspection stores its commit SHA

- **WHEN** an Inspection of the Topic succeeds with complete coverage
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`

#### Scenario: A failed Inspection leaves the commit SHA

- **WHEN** an Inspection of the Topic fails
- **THEN** the Inspection Repository keeps the `inspected_commit_sha` of the last complete Inspection

#### Scenario: An unchanged commit writes the check time alone

- **GIVEN** a scheduled inspection Topic whose last Inspection has a complete report and whose module paths have not
  changed since then
- **WHEN** the sweep reads the default branch and the commit equals `inspected_commit_sha`
- **THEN** `commit_checked_at` is written and no `inspections` row is

#### Scenario: A partial success

- **WHEN** an Inspection whose read did not finish succeeds at a new commit
- **THEN** preserve the last complete commit and evidence

#### Scenario: A finished read misses a follow-up check

- **WHEN** an Inspection read every area to its end and one second check has no answer
- **THEN** the Inspection Repository's `inspected_commit_sha` is that Inspection's `commit_sha`
