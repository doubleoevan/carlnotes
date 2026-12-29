## ADDED Requirements

### Requirement: Confirm New Topic edits from tool results
The New Topic reply SHALL correct direct claims of changes unsupported by the relevant completed tool before speech, display and storage. The check SHALL distinguish a draft edit from creating a Topic.

#### Scenario: The draft contains an instruction
- **WHEN** the reply says a line is gone from the draft after a suggestion alone
- **THEN** Carl reports that he did not remove it and keeps the rest of the answer

#### Scenario: A different field was saved
- **WHEN** a successful draft call changes the title and the reply claims to have edited the prompt
- **THEN** the claim about the prompt is corrected

#### Scenario: A true reply
- **WHEN** a reply describes a confirmed save, current value, release, or list of changes in another product
- **THEN** the reply keeps that text
