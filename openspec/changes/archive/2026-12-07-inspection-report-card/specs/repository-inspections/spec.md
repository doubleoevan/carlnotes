# Spec Delta

## ADDED Requirements

### Requirement: The new inspection dialog's tags start with Health Code

On web and mobile the new inspection dialog's Tags SHALL start with the tag Health Code. A user who takes it off SHALL
create the inspection Topic without it. The edit form of an inspection Topic SHALL keep the Topic's own tags.

#### Scenario: A new inspection keeps the tag

- **WHEN** a user previews a repository and presses Start inspection without changing Tags
- **THEN** the new inspection Topic has the tag Health Code

#### Scenario: A user takes the tag off

- **WHEN** a user takes Health Code off Tags and presses Start inspection
- **THEN** the new inspection Topic has no tag Health Code, and its edit form shows none

## MODIFIED Requirements

### Requirement: An inspection Topic's byline and empty lines name the inspection

An inspection Topic's byline and its Clipboard's owner label SHALL read "Inspection by" and the owner. An empty
Changelog SHALL read "No one posted yet.", and an empty notes section, to a reader who may not write one, SHALL read "No
notes on this inspection yet.". A Topic that runs Scans SHALL keep its own lines. Both apps SHALL match.

#### Scenario: An inspection Topic with no updates and no notes

- **WHEN** a follower opens a Performance inspection Topic's page with no Topic Post and no note
- **THEN** the byline reads "Inspection by" and the owner
- **AND** the Changelog reads "No one posted yet." and the notes section reads "No notes on this inspection yet."

#### Scenario: A Topic that runs Scans

- **WHEN** a follower opens a Topic that runs Scans, with no Topic Post and no note
- **THEN** its Open Mic and its notes section keep their own empty lines, and the notes line names the topic
