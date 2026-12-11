# Spec Delta

## ADDED Requirements

### Requirement: Security grades six subjects with bounded severity

The Security report card SHALL use the existing percent formula, weights, hot path and reopened multipliers and trend,
overall and for Injection, Access control, Secrets in code, Input handling, Cryptography and Configuration. Enforce
the Security severity limits on reports and rechecks before ranking and scoring.

#### Scenario: Inflated severities

- **WHEN** a model returns critical for a Configuration and a Cryptography issue
- **THEN** the accepted severity of each is high

#### Scenario: Incremental score

- **WHEN** a later Inspection changes only one module
- **THEN** show all six rows and overall using the full selected line count and the change since the previous successful
  score

#### Scenario: A clean subject

- **WHEN** no open Secrets in code issue exists
- **THEN** that row shows 100% with its trend

### Requirement: Security Fix all keeps the Security ranking

Security Fix all and a subject row's Fix SHALL use the existing dialog, permission check and 500-issue limit over
eligible open and reopened issues from the latest read, in the Security ranking and restricted by subject where
selected.

#### Scenario: One subject

- **WHEN** a reader selects Access control
- **THEN** the export keeps the relative order and excludes other subjects, dismissed, fixed and marked-fixed issues

### Requirement: The Security report card stays inside the Topic

The Security report card SHALL be readable only through the Topic's existing access check on web, mobile, the info
popup and the MCP report card tool.

#### Scenario: A signed-out visitor

- **WHEN** a signed-out visitor requests a Security Topic's report card
- **THEN** return the same response as for a missing Topic
