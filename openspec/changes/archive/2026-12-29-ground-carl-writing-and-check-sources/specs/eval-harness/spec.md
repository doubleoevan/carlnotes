## ADDED Requirements

### Requirement: Grade the answer without an added label
The rubric grader SHALL receive the exact answer string without a label added by the harness. The shared budget SHALL default to $15 and accept an explicit positive limit up to $200.

#### Scenario: A literal answer
- **WHEN** the writer returns literal JSON text, whitespace or a line break
- **THEN** the answer presented for grading preserves it and missing output still fails
- **AND** the explicit $100 limit is accepted and a limit above $200 is rejected
