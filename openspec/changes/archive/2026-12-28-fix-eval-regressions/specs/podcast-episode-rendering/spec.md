## ADDED Requirements

### Requirement: Check drafts for unquoted copies of stored text
The script validator SHALL reject a long run of unquoted words from the stored content of the Finding’s Resource before delivery. Named sources and permitted attributed quotations SHALL remain available.

#### Scenario: A chapter repeats a passage
- **WHEN** a draft copies a passage with punctuation changes
- **THEN** the existing repair path receives the rejection and the copied draft cannot be accepted

#### Scenario: A speaker credits the source
- **WHEN** a draft uses a short attributed quotation within the existing limits
- **THEN** the overlap check permits it

#### Scenario: A rewrite spoils a previously sound chapter
- **WHEN** a final attempt copies a passage and an earlier attempt for the same segment and Finding passed all chapter checks
- **THEN** the checked earlier chapter may replace it after verification against the source
- **AND** a different segment or episode cannot supply a chapter
