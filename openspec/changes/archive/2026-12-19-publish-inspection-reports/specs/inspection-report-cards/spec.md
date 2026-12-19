## MODIFIED Requirements

### Requirement: Only complete reads change comparable scores

All four kinds SHALL publish coverage and issue counts, grade only finished applicable areas and show a trend only for identical coverage. Preserve every reported issue.

#### Scenario: An incomplete read appears better or worse

- **WHEN** the latest read finishes two of seven areas and the previous one finished seven
- **THEN** show the partial score and coverage on the card and badge without a change value

#### Scenario: No complete read exists

- **WHEN** only one partial report exists
- **THEN** show its score without a trend if an area finished, otherwise show the issue count, coverage and no numeric score

### Requirement: A stopped read reports work without moving the score

A stopped read SHALL publish its own report without moving the previous complete baseline. Show the issue count and coverage. Grade only finished applicable areas. Count distinct lines, name unfinished areas once with file counts and distinguish missed current and earlier checks.

#### Scenario: No prior score

- **WHEN** Carl stops before double-checking a new issue
- **THEN** show that issue as unverified with its Fix Prompt and the report card. Show no score if no applicable area finished

#### Scenario: Repeated source reads before Stop

- **WHEN** read ranges overlap
- **THEN** grade against their union once
