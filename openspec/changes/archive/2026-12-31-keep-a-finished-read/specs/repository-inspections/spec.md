# Spec Delta

## MODIFIED Requirements

### Requirement: A manual Inspection on an unchanged commit is refused

Except for an owner's confirmed Full re-read, a manual start SHALL be refused without a row or charge when the latest successful inspection fully covered the same commit and module paths. A previous budget stop or incomplete read SHALL allow another inspection. Web and mobile SHALL label incomplete reads **Partial read**.

#### Scenario: Nothing was pushed

- **WHEN** a completed inspection covered the same commit and module paths
- **THEN** refuse an ordinary manual start as unchanged without writing a row or charging

#### Scenario: A manual Inspection after a failed one

- **WHEN** only a failed inspection exists for the current commit
- **THEN** allow another inspection

#### Scenario: A new commit

- **WHEN** the default branch advances
- **THEN** allow another inspection

#### Scenario: The last pass stopped at a limit

- **WHEN** the latest successful inspection stopped at its budget
- **THEN** allow another inspection at the same commit and selection

#### Scenario: Guidance or rechecks were incomplete

- **WHEN** an inspection publishes verified results with an incomplete read
- **THEN** allow a manual inspection at the same commit
- **AND** that inspection judges no file again if the read had finished, and makes the missed checks

### Requirement: A scheduled Inspection is skipped while the commit has not moved

Except for the weekly Tech Stack refresh, the sweep SHALL check the default branch commit of a scheduled Inspection Topic at most once a day before asking the start gate.

#### Scenario: The last complete read still covers the selection

- **WHEN** the commit equals the Inspection Repository's `inspected_commit_sha` from the last complete Inspection
- **AND** the module paths have not changed and no later read was partial
- **THEN** write `commit_checked_at` on the Inspection Repository, start nothing, write no `inspections` row and send no notice
- **AND** keep the Topic scheduled

#### Scenario: A quiet repository

- **GIVEN** a scheduled Performance inspection Topic whose default branch is still at its `inspected_commit_sha`
- **WHEN** the sweep reaches it
- **THEN** `commit_checked_at` is written, no Inspection starts, and no row is written

#### Scenario: A quiet repository on a short budget sends no notice

- **GIVEN** a scheduled inspection Topic whose commit has not moved and whose owner's remaining monthly budget is under
  its inspection estimate
- **WHEN** the sweep reaches it
- **THEN** the start gate is not asked, and no skipped notice is sent

#### Scenario: The check is once a day

- **GIVEN** a scheduled inspection Topic whose `commit_checked_at` is two hours old
- **WHEN** the sweep reaches it again
- **THEN** it asks GitHub nothing for that Topic

#### Scenario: The commit moves after a skip

- **GIVEN** a Topic skipped on day 30 through day 34
- **WHEN** a commit is pushed and the sweep checks on day 35
- **THEN** a scheduled Inspection starts on day 35, and the 30 days are counted again from that start

#### Scenario: Changed module paths start an Inspection

- **GIVEN** a scheduled Performance or Quality inspection Topic whose commit has not moved and whose module paths an editor changed
- **WHEN** the sweep reaches it
- **THEN** a scheduled Inspection starts

#### Scenario: A Topic with no succeeded Inspection

- **GIVEN** a scheduled inspection Topic whose `inspected_commit_sha` is null, because its only Inspection failed
- **WHEN** the sweep reaches it
- **THEN** no commit is equal to it, and a scheduled Inspection starts

#### Scenario: The last report misses a check

- **GIVEN** a scheduled Performance inspection Topic whose finished read left one second check open
- **WHEN** the sweep reaches it and the commit equals its `inspected_commit_sha`
- **THEN** a scheduled Inspection starts and makes the missed check
