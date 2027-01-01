# Spec Delta

## MODIFIED Requirements

### Requirement: The stored verdicts share one list of their files

Every verdict on a lead SHALL keep the content hash of each file that it depends on, so that the next Inspection can
tell if it still holds. For a guide that the judge was shown in part, that is the hash of its first lines. The saved
position of a pass, its copy in object storage and the evidence of a finished read SHALL store each of these files once
for all verdicts. A restored verdict SHALL be equal to the saved one.

#### Scenario: A Code Quality pass with many guides

- **GIVEN** 5,565 verdicts of which many depend on the same guides
- **WHEN** the pass saves its position
- **THEN** store each guide once for every content that a verdict depends on
- **AND** a worker that restores the position SHALL find the same files on every verdict

#### Scenario: A pass that started before the deploy

- **GIVEN** a stored position in which each verdict has its own files
- **WHEN** the new release goes on from it
- **THEN** keep every verdict with its files, ask none of their leads again and pay for none of them again
- **AND** the next save SHALL store each of the files once

#### Scenario: A rollback

- **GIVEN** a position that stores the files once
- **WHEN** an earlier release goes on from it
- **THEN** keep the outcome, the reason and the shown lines of every verdict, and ask none of their leads again in the
  same Inspection

#### Scenario: A verdict whose list is missing

- **WHEN** a restored verdict names a list that is not stored with it
- **THEN** keep its outcome in this Inspection, and ask its lead again in the next one
