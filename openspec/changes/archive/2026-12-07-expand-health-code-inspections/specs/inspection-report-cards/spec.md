## ADDED Requirements

### Requirement: An incremental score covers the whole selected repository

A successful incremental inspection SHALL recompute the overall and subject percentages from all currently verified, counted findings and the selected repository’s current inspectable lines. Retain the existing penalty, hot-path, reopening, formatting and trend rules.

#### Scenario: Partial read

- **WHEN** a change fixes one issue and adds another while an unrelated issue remains open
- **THEN** count the unrelated issue exactly once and use all selected lines including unchanged modules

#### Scenario: Equivalent evidence

- **WHEN** a full and incremental comparison end with identical statuses, severity, line totals and hot paths
- **THEN** return the same percentages in the report, info card and MCP read

#### Scenario: Incomplete inspection

- **WHEN** work stops before comparison succeeds
- **THEN** keep the previous published report and trend intact
