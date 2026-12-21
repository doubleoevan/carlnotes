## MODIFIED Requirements

### Requirement: Only complete reads change comparable scores

All four kinds SHALL publish coverage and issue counts, grade only finished applicable areas and show a trend only
for identical coverage. Preserve every reported issue.

#### Scenario: An incomplete read appears better or worse

- **WHEN** the latest read finishes two of seven areas and the previous one finished seven
- **THEN** show the partial score and coverage on the card, and the score alone on the badge, without a change value

#### Scenario: No complete read exists

- **WHEN** only one partial report exists
- **THEN** show its score without a trend if an area finished, otherwise show the issue count, coverage and no numeric
  score on the card, and the issue count on the badge
