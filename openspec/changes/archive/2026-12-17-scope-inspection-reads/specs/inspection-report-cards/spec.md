# Spec Delta

## MODIFIED Requirements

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

- **WHEN** Secrets in code was applicable and fully inspected and no open Secrets in code issue exists
- **THEN** that row shows 100% with its trend

### Requirement: Coverage of each new subject is independent of issue counts

Every graded subject SHALL distinguish a proven empty scope (`noEvidence`) from applicable work left unfinished (`incomplete`). Neither receives a grade. Grade a completed applicable subject normally, including 100% when clean. Determine applicability on the selected snapshot. AI guardrails requires a model call in source or config. Worker reliability requires a worker, queue, schedule or release candidate. Exclude comments and documentation as proof of those operations.

#### Scenario: Ungraded rows share one presentation

- **WHEN** the report has an entry in `ungradedSubjects` for either reason
- **THEN** reuse the existing muted row on web, mobile and the info popup with “Not inspected” and no score, count, link or Fix action
- **AND** MCP returns the same subjects and reasons without invented numbers or actions

#### Scenario: Neither subject applies

- **WHEN** a library contains a provider dependency and a README example but no model invocation or deployment or worker configuration
- **THEN** both new rows show “Not inspected” on web and mobile, in the report and the info popup
- **AND** the API and MCP identify both ungraded subjects without encoding either as 0 or 100

#### Scenario: Each subject can apply alone

- **WHEN** only a guarded model call is present and the read completes
- **THEN** the AI guardrails row scores 100% and Worker reliability reads “Not inspected”
- **AND** a clean worker-only snapshot gives the opposite result

#### Scenario: The last relevant path leaves the selection

- **WHEN** a later Inspection covers no model calls after a module change
- **THEN** the AI guardrails row reads “Not inspected” even if a historical issue remains outside the selection
- **AND** the issue contributes no penalty and its exclusion alone never proves a fix

#### Scenario: An applicable check stops short

- **WHEN** an applicable subject session is incomplete even with a verified issue
- **THEN** return it in `ungradedSubjects` with reason `incomplete` and retain the partial-read explanation
- **AND** a failed comparison preserves the prior grade separately while publishing current issues

#### Scenario: An empty scope outside the control subjects

- **WHEN** a successfully mapped service has no frontend code or bundler configuration
- **THEN** skip Frontend rendering and bundle with zero turns, no Budget share and no grade
- **AND** this absence alone does not make the report partial

#### Scenario: A read runs out of Budget

- **WHEN** the Inspection cannot start two applicable subjects or finish a third
- **THEN** list all three as incomplete in the existing coverage details and preserve verified issues without grading those subjects

#### Scenario: No changes affect an applicable subject

- **WHEN** incremental evidence contains no affected paths for a subject that still applies to the selection
- **THEN** preserve its supported coverage under the existing baseline rules without marking it inapplicable

## ADDED Requirements

### Requirement: A stopped read reports work without moving the score

A stopped Inspection SHALL store the count of distinct eligible source lines actually returned to the finder. Exclude map entries, scanner-only observations, repeated ranges and Quality guides. Keep complete-read scoring on the existing full denominator. Every partial read SHALL preserve the last complete overall score, README badge and trend even if its comparison succeeds.

#### Scenario: Repeated source reads before Stop

- **WHEN** two sessions read lines 1–10 and 6–15 of the same source file, then a retry replays the second read and the owner stops
- **THEN** store 15 inspected lines and publish current issues and gaps without moving the prior score, badge or trend

#### Scenario: No prior score

- **WHEN** the first read ends partial without any issue
- **THEN** show the partial coverage and leave the overall score, badge value and trend unavailable
