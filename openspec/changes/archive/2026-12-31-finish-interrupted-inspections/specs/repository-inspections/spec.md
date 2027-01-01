# Spec Delta

## MODIFIED Requirements

### Requirement: An Inspection pins the default branch's commit SHA

The pin SHALL be the workflow's first activity. It SHALL read the default branch's commit SHA through the repository
reader and store it as `inspections.commit_sha`. Every later step SHALL read the repository at that commit alone. A pin
that is tried again, or started again by the reaper, SHALL keep the commit SHA that is already on the row. A full read
that continues an interrupted one, as `inspection-findings` rules, SHALL pin the commit of the interrupted read.

#### Scenario: A push during an Inspection

- **GIVEN** an Inspection that pinned `abc1234`
- **WHEN** a commit is pushed to the default branch before its snapshot is stored
- **THEN** the snapshot, the Inspection Findings, and the podcast episode are all of `abc1234`

#### Scenario: A retried step keeps the commit

- **WHEN** a later step of an Inspection is tried again
- **THEN** it reads the commit SHA on the row and asks GitHub for no newer one

#### Scenario: A retried pin keeps the commit

- **GIVEN** an Inspection whose row holds the commit SHA `abc1234`
- **WHEN** its pin is tried again after a newer commit was pushed
- **THEN** the row still holds `abc1234`, so the snapshot and the checkpoint stay of one commit

#### Scenario: A new Inspection continues an interrupted one

- **GIVEN** a full read of `abc1234` that a provider outage ended, and a default branch that is at `def5678` now
- **WHEN** the owner confirms the estimate for `def5678` and starts a full read within seven days
- **THEN** the row holds `abc1234` with the size measured at that commit, and the estimate's commit refuses nothing
- **AND** the report shows `abc1234`, so the next incremental read covers every later commit

### Requirement: Each step records its cost before any checkpoint save

A paid step SHALL record its charge and adjust the remaining reservation before queuing a checkpoint. An Inspection that
continues an earlier one SHALL keep the earlier spend as a record, and count only its own against its limits.

#### Scenario: A pass is ahead of storage

- **WHEN** twenty steps cost 1100 cents and no upload has finished
- **THEN** the month includes 1100 cents and the hold covers only the remainder

#### Scenario: A new row resumes

- **WHEN** a permitted retry adds 400 cents to a pass that already spent 2300 cents
- **THEN** the new row's cost and its Budget count 400 cents, and its record of the earlier spend says 2300 cents

### Requirement: A failed scheduled Inspection is scheduled again a day later, once

A scheduled Inspection that fails SHALL be scheduled again one day after it started, once. A failed Inspection is not
counted by the month rule, so that rule SHALL NOT hold the retry back. A retry at the same commit SHALL resume the
finding pass from its checkpoint, as `inspection-findings` rules. If the retry fails too, the Topic SHALL wait for its
next scheduled moment after the retry started.

#### Scenario: The retry starts

- **GIVEN** a scheduled Inspection that started and failed on day 30
- **WHEN** the sweep reaches the Topic on day 31
- **THEN** one more scheduled Inspection starts, in the same month or the next

#### Scenario: The retry resumes at the same commit

- **GIVEN** a scheduled Inspection that failed at step 31 of its finding pass at `abc1234`
- **WHEN** its retry pins `abc1234` a day later with the same module paths
- **THEN** the finding pass goes on from the stored step, under a Budget of its own

#### Scenario: The retry fails

- **GIVEN** a Topic scheduled on the first Monday whose scheduled Performance Inspection failed on Monday March 1,
  2027 and whose retry failed on March 2
- **WHEN** the sweep reaches the Topic on March 3
- **THEN** it starts nothing, and the Topic is next scheduled on Monday April 5, 2027
