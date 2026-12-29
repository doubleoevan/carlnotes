## ADDED Requirements

### Requirement: Describe only supplied attachment evidence
Attachment notes SHALL preserve useful details without assigning made-up parts, ranges or totals to a file.

#### Scenario: The document arrives in slices
- **WHEN** a slice contains a partial entry or no explicit range
- **THEN** the notes omit the incomplete entry and any implied range
