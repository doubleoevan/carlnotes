# Spec Delta

## MODIFIED Requirements

### Requirement: A refusal by the model ends the finding pass as a limit does

Performance and Code Quality SHALL end the affected session on refusal and retain verified evidence. Continue any independent subject sessions within the approved budget. The inspection SHALL retain a partial result when any subject was left unfinished. A single-session read SHALL proceed directly to the architecture read, rechecks and comparison. A refusal alone SHALL NOT mark any issue fixed.

#### Scenario: The model refuses mid-pass

- **GIVEN** a subject has produced three verified findings
- **WHEN** the model refuses its next turn
- **THEN** keep the three findings, stop that subject and start the next independent subject if the budget permits

#### Scenario: A stored finding the pass had not reached

- **WHEN** a refused session leaves an existing issue unreported
- **THEN** recheck it and keep its status unless the recheck verifies a change

#### Scenario: A subject repeatedly returns a truncated response

- **WHEN** the retry of a truncated response also ends early
- **THEN** record the unfinished subject and continue the next independent subject with a fresh conversation and the remaining budget

## ADDED Requirements

### Requirement: Independent checks preserve confirmed inspection findings

An inspection SHALL keep verified work after an isolated request failure, an incomplete confirmation or a skipped recheck. It SHALL retain its last complete baseline when a required check is incomplete. It SHALL NOT turn cancelled work, failed storage or a complete provider outage into a successful empty report.

#### Scenario: One recheck fails

- **WHEN** the provider returns a server error for one recheck after retries
- **THEN** preserve the issue's status, evaluate the next issue and record a partial read

#### Scenario: Invalid guidance

- **WHEN** one new report lacks a usable confirmation and another receives valid fix guidance
- **THEN** publish only the confirmed report and count both paid responses against the budget

#### Scenario: Preliminary checks fail

- **WHEN** preliminary hints cannot be produced from the approved selection
- **THEN** continue the model read on that selection and mark the read partial

#### Scenario: Optional context is missing

- **WHEN** the homepage or README is unavailable
- **THEN** retain the other permitted context sources under the existing URL rules
