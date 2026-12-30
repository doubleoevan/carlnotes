## ADDED Requirements

### Requirement: A published Skill credits its Topic

Each nonempty SKILL.md SHALL show "Tested and kept up to date by CarlNotes" below the title. Only CarlNotes links to the HTTPS Topic path for the assigned public UUID on carlnotes.com. The verifier SHALL reproduce every byte from checked data. The paid writer revision SHALL remain unchanged for this presentation update.

#### Scenario: A Topic has a verified change

- **WHEN** the publisher builds its package folder
- **THEN** the credit appears before the guide coverage, the identity comes from the assignment, and a new guide read is unnecessary

#### Scenario: A proposal redirects the link

- **WHEN** a file changes a byte of the credit or substitutes anything other than a Topic UUID in the coverage record
- **THEN** the required check rejects the proposal

### Requirement: An agent can select and navigate a checked Skill

The publisher SHALL derive a description shorter than 1,024 characters from the package and its checked versions, with no advertising. Include the lockfile, applicable range and upgrade target instructions, an index, and one link per guide. Verify all generated Markdown independently.

#### Scenario: The full document exceeds 400 lines

- **WHEN** inline details take the file above 400 lines
- **THEN** the index links directly to one-level detail files and any extra or edited file fails verification

#### Scenario: A reviewer uses the installed Skill

- **WHEN** a reviewer checks a project against its locked or target version
- **THEN** it can identify each covered break, locate the reason, fix and source, and leave unaffected code alone

#### Scenario: A package spans more than eight releases

- **WHEN** independent version checks need over eight distinct release images
- **THEN** the required job SHALL check every entry in bounded sequential batches under the original deadline, free each batch before continuing and refuse missing results

#### Scenario: A guide describes a corrected behavior

- **WHEN** a release identifies the observed operation as a correction and an example reproduces it
- **THEN** the publisher SHALL leave it out while keeping distinct breaking changes and checking the original list for concurrent edits

#### Scenario: An exported class requires constructor arguments

- **WHEN** its prototype lacks the named method and the class cannot be created without arguments
- **THEN** a constructor exception alone SHALL NOT prove a removal. Require an isolated missing-property diagnostic at that exact instance member and reject retained instance methods.
