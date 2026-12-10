# Spec Delta

## ADDED Requirements

### Requirement: Plan cards and estimates match inspection access

The plan cards SHALL list inspections only for Enterprise plans. The setup flow SHALL show one estimate before confirmation and charge the owner’s standard inspection budget.

#### Scenario: Compare plans

- **WHEN** the reader switches billing intervals
- **THEN** show weekly Tech Stack on Enterprise plans and the plan’s monthly or weekly code quality inspections

#### Scenario: Retired offer

- **WHEN** a previously included inspection Topic exists
- **THEN** keep the report and its original cost attribution and pause future runs without a paid conversion
