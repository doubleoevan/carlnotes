## MODIFIED Requirements

### Requirement: Customer language describes verified findings

Customer copy, docs, emails and MCP descriptions SHALL present Health Code Inspections as reports of issues Carl
verified within the stated scope. Health Code customer copy SHALL never use “audit”, and the list of Inspections on an
inspection Topic SHALL be called the “Inspection log”. An Inspection, a finding and a report SHALL never be called an
audit, a certification or a guarantee. The Binder SHALL keep “inspection note”.

#### Scenario: Branding stays in customer copy

- **WHEN** the report identifies who read the repository or found an issue
- **THEN** the reader sees “Carl”, including “Files Carl could not read” for an unread file
- **AND** code identifiers, variables and test names describe the Inspection role or operation

#### Scenario: The Inspection log has one customer name

- **WHEN** web, mobile, an accessible label, an email, the guide or an MCP description names that list
- **THEN** the reader sees or hears “Inspection log” and the pagination label says “Inspection log pages”
- **AND** code, tests and spec names use Inspection log

#### Scenario: A reader checks incomplete work

- **WHEN** the reader opens the guide, report or Inspection log
- **THEN** explain what finished and what did not, without claiming a clean result from missing evidence

#### Scenario: A reader rates a note

- **WHEN** the guide describes the Binder feedback control
- **THEN** the text refers to an inspection note
