# Spec Delta

## MODIFIED Requirements

### Requirement: Each finding names one of its inspection kind's subjects

Each report SHALL name a subject of its inspection kind. Refuse other subjects. Performance SHALL grade Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, Concurrency and jobs, AI guardrails (`aiCalls`) and Worker reliability (`capacityAndDeploys`), in that order. A stored Inspection Finding without a subject SHALL use the default for its finding type.

#### Scenario: A finding type in another subject

- **WHEN** a report names an `nPlusOneQuery` in a React component with the subject `frontendRenderingAndBundle`
- **THEN** the finding is stored and graded under frontend rendering and bundle

#### Scenario: A finding from before the change

- **WHEN** an `unboundedFanOut` finding with no subject is graded
- **THEN** it counts under concurrency and jobs

#### Scenario: Default mapping and permitted subjects

- **WHEN** the stored subject is absent
- **THEN** `nPlusOneQuery` and `unboundedQuery` default to Database queries, `synchronousIoOnHotPath` to Hot-path I/O and `unboundedFanOut` to Concurrency and jobs
- **AND** all six model mechanisms default to AI guardrails and the three worker and release mechanisms to Worker reliability
- **AND** new reports cannot put a legacy mechanism under either new subject or move a new mechanism to another subject

### Requirement: The score is penalty points over the inspected lines

Code alone SHALL compute scores. Each counted Inspection Finding costs 20, 8, 3 or 1 points for critical, high, medium or low, times 1.5 on the hot path and 1.5 once reopened. Divide points by the inspected lines in units of 10,000 raised to 0.8. The score SHALL be `100 × e^(−density / 30)` rounded down to two decimals, from 0.00% to 100.00%. Each scored subject uses its own points over the same lines.

#### Scenario: No issue scores 100%

- **WHEN** an Inspection of 12,000 lines counts no finding
- **THEN** its score is 100.00%

#### Scenario: One critical hot path issue per 10,000 lines

- **WHEN** an Inspection of 10,000 lines counts one `critical` finding on the hot path
- **THEN** its density is 30 and its score is 36.78%

#### Scenario: A larger codebase earns less room than its size

- **WHEN** an Inspection of 100,000 lines counts the same `critical` finding on the hot path
- **THEN** its density is about 4.75 and its score is 85.34%

#### Scenario: A reopened issue

- **WHEN** an Inspection of 10,000 lines counts one reopened `high` finding off the hot path
- **THEN** its density is 12 and its score is 67.03%

#### Scenario: A subject with no issue

- **WHEN** an Inspection counts findings in database queries alone
- **THEN** each other fully inspected subject scores 100.00%

#### Scenario: Both new subjects move the overall percent

- **GIVEN** 10,000 inspected lines and only two verified open issues, a medium AI guardrails issue on the hot path and a high Worker reliability issue off it
- **WHEN** the comparison grades them
- **THEN** the AI guardrails row scores 86.07% from 4.5 points, Worker reliability scores 76.59% from 8 points, and overall scores 65.92% from 12.5 points
- **AND** dismissing the capacity issue leaves the next overall score at 86.07% for the same lines

### Requirement: Each score shows as a percent and no letter

The report card SHALL show each numeric score as a percent with up to two decimals, from 0.00% to 100.00%, and no letter grade. A subject marked “Not inspected” SHALL show no percentage.

#### Scenario: A nearly clean codebase

- **WHEN** an Inspection of 100,000 lines counts one `low` finding off the hot path
- **THEN** its score reads 99.47%, because the score rounds down

#### Scenario: No counted issue

- **WHEN** a fully inspected subject counts no finding
- **THEN** its row has a score of 100.00%, shown as 100%

### Requirement: Each succeeded Inspection stores its report card

The comparison SHALL store the snapshot line count in `inspections.inspected_line_count` and the report card in `inspections.report_card` in the transaction that writes the Inspection Findings. Store the overall score, open counts by severity, confirmed fixes, dismissals, subject scores and counts, and the subjects left ungraded. Report grading failures, leave the card null and continue the Inspection.

#### Scenario: A succeeded Inspection holds its report card

- **WHEN** a new Performance Inspection compares its findings
- **THEN** its row holds its inspected lines and a report card with a grade or an explicit coverage status for each of the seven Performance subjects

#### Scenario: Failed grading does not stop the Inspection

- **WHEN** grading throws an error
- **THEN** the error is reported, `report_card` stays null, and the Inspection goes on to its podcast episode

#### Scenario: A historical report has five rows

- **WHEN** the latest stored Performance report predates the two new subjects
- **THEN** return the five saved rows and original overall score without reconstructing coverage
- **AND** the next report compares its overall score with that saved score

### Requirement: The Inspection report button opens the report card

The Report button SHALL open the inspection report in a modal. Read `GET /api/topics/:id/inspection-report-card` behind the Topic access check. Show the overall score, trend, open issues, confirmed fixes and dismissals. Follow with the subject rows in order. Show each grade with its open issues by severity or the explicit “Not inspected” status.

#### Scenario: A member opens the report card

- **WHEN** a member presses Report on a newly graded Performance Topic
- **THEN** the modal shows the overall row and seven subject rows

#### Scenario: The overall row shows the trend

- **GIVEN** an inspection Topic whose latest report card scored 80.16% after 46.92%
- **WHEN** a reader opens its report card
- **THEN** the overall row reads 80.16% and Up 33.24% after a green up arrow

#### Scenario: A visitor reads a public Topic's report card

- **WHEN** a visitor presses the Report button on a public inspection Topic's page
- **THEN** the report card shows every row

#### Scenario: A Topic the reader may not view

- **WHEN** a user reads the report card of a private Topic they may not view
- **THEN** the read returns not found

### Requirement: An MCP tool reads the report card

`read_inspection_report_card` SHALL take a Topic id and pass the route’s access check. Return the overall percent to two decimals, its change in percentage points, open, fixed and dismissed counts, each graded subject’s score and open counts by severity and any ungraded subjects. Return the existing message if there is no report card.

#### Scenario: An AI Agent reads the report card

- **WHEN** an AI Agent calls `read_inspection_report_card` with a graded Topic's id
- **THEN** the result names the overall score, graded subject scores and counts, and the subjects marked “Not inspected”

#### Scenario: A Topic with no report card

- **WHEN** the tool is called for an inspection Topic whose Inspections hold no report card
- **THEN** the result says that the Topic has no report card yet

#### Scenario: The same issue selection across readers

- **WHEN** a reader follows a new subject’s open count or a tool caller filters Inspection Findings by the same subject and inspected statuses
- **THEN** both receive only the issues counted for that subject under the same Topic permissions

### Requirement: The docs page explains the score

The inspection docs page SHALL explain in one paragraph how the report card computes its score, what counts, what the trend compares and how Fix all exports open issues. The Performance section SHALL explain AI guardrails, Worker reliability, guard checks and the distinction between a clean subject and missing coverage.

#### Scenario: A reader looks up the score

- **WHEN** a reader looks for what the score on an inspection report means
- **THEN** the page explains the severity weights, the hot path, the lines, the trend, and dismissed issues

#### Scenario: A reader wants to know what a clean check means

- **WHEN** the reader looks up the two new subjects
- **THEN** the page gives an example of each, explains what the selected snapshot can prove and distinguishes “Not inspected” from 100%

## ADDED Requirements

### Requirement: Coverage of each new subject is independent of issue counts

Performance SHALL use capped static candidates from the full selected snapshot. A model call candidate in source or config qualifies AI guardrails. A worker, queue or release candidate qualifies Worker reliability. Exclude docs, READMEs and comments. With no candidate record `noEvidence`. An applicable unfinished subject SHALL be ungraded as `incomplete`. Grade an applicable completed subject normally, including 100% when clean.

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
- **AND** a failed comparison preserves the last published report

### Requirement: Severity and hot path follow the affected operation

For both new subjects, admission and recheck SHALL use the existing Performance impact and frequency scale. Set `isOnHotPath` only for demonstrated request or scheduled job execution. A file name, large timeout, deployment trigger or provider name alone SHALL NOT imply high impact, frequent execution or a hot path.

#### Scenario: A recurring costly model call

- **WHEN** an uncapped model fan-out grows with input on every request and has high impact
- **THEN** the Inspection Finding is critical and on the hot path

#### Scenario: A deployment-only interruption

- **WHEN** a high-impact loss occurs only during infrequent releases and the affected operation has no request or scheduled execution
- **THEN** it is high and off the hot path

#### Scenario: A scheduled job is affected by shared capacity

- **WHEN** the evidence shows contention with medium impact on each execution of a scheduled job
- **THEN** grade it high and on the hot path even if its registration lives in configuration
