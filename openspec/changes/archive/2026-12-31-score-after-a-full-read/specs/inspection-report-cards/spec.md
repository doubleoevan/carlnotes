# Spec Delta

## MODIFIED Requirements

### Requirement: Only verified open findings count toward the score

The score SHALL count the Topic's `open` and `reopened` findings in files the Inspection inspected. A dismissed finding,
a false positive or won't fix, SHALL never count, and the report card SHALL show how many are dismissed. A fixed, fixed
unverified, or not inspected finding SHALL not count. A finding that repeats another one's query SHALL not count either,
as `inspection-findings` rules.

#### Scenario: A false positive leaves the score

- **GIVEN** an inspected Topic with two `open` findings and one dismissed as a false positive
- **WHEN** the next Inspection grades it with the same two still open
- **THEN** the score counts the two `open` findings alone

#### Scenario: A dismissed finding counts as dismissed

- **WHEN** a Topic holds one finding dismissed as won't fix and one dismissed as a false positive
- **THEN** the score counts neither, and the report card's dismissed count reads 2

#### Scenario: One query with three findings

- **GIVEN** one open finding at a query and two at functions that only call it
- **WHEN** the comparison grades them
- **THEN** the counts and the score hold one finding

### Requirement: The score is penalty points over the inspected lines

Code alone SHALL compute scores. Each counted Inspection Finding costs 20, 8, 3 or 1 points for critical, high, medium
or low, times 1.5 on the hot path and 1.5 once reopened. Within one finding type and subject, the findings SHALL be
sorted by their points, the costliest first, and the finding at place `k` SHALL add its points times `√k − √(k − 1)`. So
`n` equal findings cost as much as `√n`. The sum over all types SHALL be divided by the square root of the inspected
lines in units of 10,000. The score SHALL be `100 × e^(−density / 100)` rounded down to two decimals, from 0.00% to
100.00%. Each scored subject uses its own points over the same lines.

Fixing a finding SHALL never lower a score. A critical finding SHALL always cost visibly, also among many other
findings. Only a subject or an Inspection with no counted finding SHALL score 100.00%.

#### Scenario: No issue scores 100%

- **WHEN** an Inspection of 12,000 lines counts no finding
- **THEN** its score is 100.00%

#### Scenario: One critical hot path issue per 10,000 lines

- **WHEN** an Inspection of 10,000 lines counts one `critical` finding on the hot path
- **THEN** its density is 30 and its score is 74.08%

#### Scenario: A larger codebase earns less room than its size

- **WHEN** an Inspection of 100,000 lines counts the same `critical` finding on the hot path
- **THEN** its density is about 9.49 and its score is 90.94%

#### Scenario: A reopened issue

- **WHEN** an Inspection of 10,000 lines counts one reopened `high` finding off the hot path
- **THEN** its density is 12 and its score is 88.69%

#### Scenario: A subject with no issue

- **WHEN** an Inspection counts findings in database queries alone
- **THEN** each other fully inspected subject scores 100.00%

#### Scenario: Both new subjects move the overall percent

- **GIVEN** 10,000 inspected lines and only two verified open issues, a medium AI guardrails issue on the hot path and a high Worker reliability issue off it
- **WHEN** the comparison grades them
- **THEN** the AI guardrails row scores 95.59% from 4.5 points, Worker reliability scores 92.31% from 8 points, and overall scores 88.24% from 12.5 points
- **AND** dismissing the capacity issue leaves the next overall score at 95.59% for the same lines

#### Scenario: One mistake in four places

- **WHEN** an Inspection of 10,000 lines counts four `medium` findings of one type and subject off the hot path
- **THEN** they cost 6 points, as much as two `medium` findings of different types, and the score is 94.17%

#### Scenario: A codebase with ten times the lines and ten times the findings

- **WHEN** ten times the lines hold ten times the findings of each type, subject and severity
- **THEN** the score stays the same

#### Scenario: A critical finding among 300 others

- **GIVEN** 1,000,000 inspected lines with 300 `high` findings of one type on the hot path
- **WHEN** a `critical` finding of the same type off the hot path is added
- **THEN** the score falls by more than half a percentage point

### Requirement: Each score shows as a percent and no letter

The report card SHALL show each numeric score as a percent with up to two decimals, from 0.00% to 100.00%, and no letter grade. A subject marked “Not inspected” SHALL show no percentage.

#### Scenario: A nearly clean codebase

- **WHEN** an Inspection of 100,000 lines counts one `low` finding off the hot path
- **THEN** its score reads 99.68%, because the score rounds down

#### Scenario: No counted issue

- **WHEN** a fully inspected subject counts no finding
- **THEN** its row has a score of 100.00%, shown as 100%

### Requirement: Each succeeded Inspection stores its report card

Publication SHALL store available inspected lines and report card with the Inspection Findings. Store supported overall
and subject scores, the version of the score formula, the findings merged into another one, open counts by severity,
confirmed fixes, dismissals and ungraded subjects. Report grading failures and leave the card null without losing
findings or coverage.

#### Scenario: A succeeded Inspection holds its report card

- **WHEN** a new Performance Inspection compares its findings
- **THEN** its row holds its inspected lines and a report card with a grade or an explicit coverage status for each of the seven Performance subjects

#### Scenario: Failed grading does not stop the Inspection

- **WHEN** grading throws an error
- **THEN** the error is reported, `report_card` stays null, and the findings and coverage publish before any recording

#### Scenario: A historical report has five rows

- **WHEN** the latest stored Performance report predates the two new subjects
- **THEN** return the five saved rows and original overall score without reconstructing coverage
- **AND** the next report shows no change against that saved score, because it covers other subjects

### Requirement: The trend compares the latest two report cards

The trend SHALL compare the scores of the Topic's latest two Inspections that hold a report card and SHALL read the
change in percentage points to two decimals with no trailing zero: Up with a green up arrow if the latest rose, Down
with a red down arrow if it fell, and none if it held or if there is no earlier one. Two scores of different formulas
SHALL have no trend, because their difference says nothing about the code.

#### Scenario: A better inspection points up

- **GIVEN** a Topic whose Inspections scored 46.92% and then 80.16%
- **WHEN** its report card is read
- **THEN** the trend reads Up 33.24% with a green up arrow

#### Scenario: A worse inspection points down

- **GIVEN** a Topic whose Inspections scored 80.16% and then 77.73%
- **WHEN** its report card is read
- **THEN** the trend reads Down 2.43% with a red down arrow

#### Scenario: A first inspection has no trend

- **WHEN** a Topic's one report card is read
- **THEN** the trend is none

#### Scenario: The score formula changed

- **GIVEN** a Topic whose last report card has a score of an earlier formula
- **WHEN** the next Inspection stores its report card
- **THEN** the trend is none, and the Inspection after it has one again

### Requirement: The docs page explains the score

The inspection docs page SHALL explain how the report card computes its score, what counts, what the trend compares and
how Fix all exports open issues. The Performance section SHALL explain AI guardrails, Worker reliability, guard checks
and the distinction between a clean subject and missing coverage.

#### Scenario: A reader looks up the score

- **WHEN** a reader looks for what the score on an inspection report means
- **THEN** the page explains the severity weights, the hot path, repeated issues, the lines, the trend, and dismissed
  issues

#### Scenario: A reader wants to know what a clean check means

- **WHEN** the reader looks up the two new subjects
- **THEN** the page gives an example of each, explains what the selected snapshot can prove and distinguishes “Not inspected” from 100%

### Requirement: Only complete reads change comparable scores

All four kinds SHALL publish coverage and issue counts, grade only finished applicable areas and show a trend only
for identical coverage and one score formula. Preserve every reported issue.

#### Scenario: An incomplete read appears better or worse

- **WHEN** the latest read finishes two of seven areas and the previous one finished seven
- **THEN** show the partial score and coverage on the card, and the score alone on the badge, without a change value

#### Scenario: No complete read exists

- **WHEN** only one partial report exists
- **THEN** show its score without a trend if an area finished, otherwise show the issue count, coverage and no numeric
  score on the card, and the issue count on the badge
