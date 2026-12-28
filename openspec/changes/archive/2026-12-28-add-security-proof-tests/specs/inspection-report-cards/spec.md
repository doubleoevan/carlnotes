# Spec Delta

## ADDED Requirements

### Requirement: The private Security report counts fixes with proof tests

The Security report card SHALL count the issues in its confirmed fixed count for which every case was asserted at that Inspection. Its API and MCP report reads SHALL return only the aggregate for proof tests after Topic authorization. Web and mobile SHALL show a positive count beside the confirmed fixes. The score, change, grade, badge and public surfaces SHALL stay unchanged.

#### Scenario: Five confirmed fixes

- **WHEN** two have every case asserted, one has some cases, one has none and one was fixed locally
- **THEN** the report counts five confirmed fixes and two with proof tests, without disclosing issue details
- **AND** a later change to a test leaves that historical count intact

#### Scenario: No qualifying fixes

- **WHEN** a new Security report counts no qualifying fix
- **THEN** return zero privately and add no visual callout
- **AND** omit the field on older cards and other inspection kinds

#### Scenario: A public or unauthorized read

- **WHEN** a caller lacks Topic access or requests the public badge
- **THEN** disclose no test count or proof details
