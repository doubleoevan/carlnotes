## ADDED Requirements

### Requirement: Verify readable suggestions
A suggested Source SHALL be checked for readability through its actual read path. The evaluated five-slot request SHALL return at least three readable suggestions when tested.

#### Scenario: Some candidates cannot be read
- **WHEN** a proposed page cannot be read
- **THEN** it earns no credit and other matching candidates can fill the remaining slots
