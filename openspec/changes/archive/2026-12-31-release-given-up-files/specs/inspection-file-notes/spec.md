## ADDED Requirements

### Requirement: A file that one Inspection gives up is free for the others

An Inspection SHALL release its claim on a file once a range of it has failed twice and none of its file reads is open.
Another Inspection of the same owner and repository SHALL then read the file at its own charge. A late answer of the
first Inspection SHALL NOT replace the new reader's note or end its claim.

#### Scenario: Another Inspection waits for the file

- **WHEN** a Performance Inspection has given up a file and still judges the others, and a Security Inspection waits for
  that file
- **THEN** the Security Inspection reads that file alone and goes on before the Performance Inspection ends

#### Scenario: File reads are still open

- **WHEN** an Inspection has given up a file while other file reads are open
- **THEN** it keeps the claim until these reads have ended, so no two Inspections pay for one file

#### Scenario: The worker restarts after the read

- **WHEN** an Inspection that has given up a file restarts
- **THEN** it releases the file without another read, also a claim that an earlier version left in place
- **AND** it goes on without waiting for the new reader, which keeps its claim and saves its note

#### Scenario: The next Inspection fails on the file too

- **WHEN** two reads of the file fail in each of the two Inspections
- **THEN** each one sends the file to the ordinary finder
- **AND** if the finder cannot read it either, that Inspection ends with the subjects of the file as unfinished

#### Scenario: One Inspection saves while the other one asks

- **WHEN** an Inspection saves the notes of several files while another one asks for the same files
- **THEN** both succeed at their first attempt
