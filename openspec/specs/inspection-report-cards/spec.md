# inspection-report-cards Specification

## Purpose
An inspection's report card grades the code it inspected, overall and for each subject of its inspection kind, from
the Inspection Findings it verified. This capability states what each finding adds for the score, how code computes and
stores the score, how the inspection Topic's issues card opens its report card on web and mobile, how Fix all exports
a row's issues, and how an MCP client reads it. In its scenarios a member is a user who passes `fixPrompt:read` on the
Topic.

## Requirements

### Requirement: A finding's report names its severity and whether it is on the hot path

For Quality use change impact and recurrence under its severity caps. Continue recording actual hot-path evidence independently. Each report of the finding pass SHALL hold a `severity`, `critical`, `high`, `medium`, or `low`, which is its impact
times how often its code runs, and `isOnHotPath`, true if its code runs on a request path or in a scheduled job. A
report without either SHALL be refused. A later report of the finding SHALL rewrite both.

#### Scenario: A query in a request loop is critical on the hot path

- **WHEN** a report of a high impact query for each order on every request holds `critical` and `isOnHotPath` true
- **THEN** the Inspection Finding SHALL be stored with `critical` and on the hot path

#### Scenario: A report with no severity is refused

- **WHEN** a report holds every other field and no `severity`
- **THEN** the report SHALL be refused, and no Inspection Finding SHALL be stored for it

### Requirement: The rechecks check a present finding's severity and hot path flag

Each recheck SHALL read the stored severity and hot path flag with the finding and SHALL return both beside its
mechanism status. A present result SHALL rewrite them on the stored finding. An absent result, and a finding that is
found absent with no call, SHALL leave them as stored.

#### Scenario: A recheck lowers a severity

- **GIVEN** an `open` finding stored as `high` that the finding pass did not report again
- **WHEN** its recheck returns `present` and `medium`
- **THEN** the finding stays `open` and holds `medium`

#### Scenario: An absent result keeps the stored severity

- **WHEN** a recheck returns `absent` for a finding stored as `high`
- **THEN** the finding is set `fixed` and still holds `high`

### Requirement: Existing findings read as medium and off the hot path

`inspection_findings.severity` SHALL be not null with the default `medium`, and `is_on_hot_path` not null with the
default false, so a finding stored before this change reads as `medium` and off the hot path with no row rewritten.

#### Scenario: A finding from before the change

- **WHEN** a finding stored before this change is read
- **THEN** its severity is `medium` and it is off the hot path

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

### Requirement: A graded inspection Topic's issues card shows the Inspection report button

On web and mobile an inspection Topic's page SHALL read its report card, and once it has one its issues card SHALL show
an Inspection report button reading Report in the highlight color in its top right corner, across from its status menu
at its top left, and SHALL show no Export prompt, because the report card's Fix all exports. A Topic with no report card
SHALL show no button. No topic card SHALL show the button or a score.

#### Scenario: The issues card of a graded Topic

- **GIVEN** an inspection Topic with a report card
- **WHEN** a reader opens its page
- **THEN** the issues card's top right corner shows the highlighted Report button, its top left corner the status menu
- **AND** the issues card shows no Export prompt

#### Scenario: A Topic with no report card yet

- **WHEN** a reader opens the page of an inspection Topic whose Inspections hold no report card
- **THEN** its issues card shows no Inspection report button

#### Scenario: The home's card of a graded Topic

- **WHEN** a graded inspection Topic is drawn as a card on the home
- **THEN** the card shows no Inspection report button and no score

### Requirement: The issues card's status menu reads Filter with the counts beside it

The issues card's status menu SHALL be a button reading Filter with search's filter icon, at the card's top left, with
the latest Inspection's counts beside it, and under it on a phone. Its choices SHALL read Open, Fix marked, Fix
verified, and Dismissed, and the list SHALL open with every choice checked. The Topics page's Export prompt SHALL
export the open issues whatever the menu checks.

#### Scenario: The status menu on a wide screen

- **WHEN** a reader opens an inspection Topic's page on a desktop
- **THEN** the issues card's top left shows the Filter button with the counts beside it

#### Scenario: The status menu on a phone

- **WHEN** a reader opens an inspection Topic's page on a phone
- **THEN** the counts show under the Filter button

#### Scenario: The status menu's choices

- **WHEN** a reader opens the Filter menu
- **THEN** it lists Open, Fix marked, Fix verified, and Dismissed

#### Scenario: The list opens on every status

- **WHEN** a reader opens an inspection Topic's page
- **THEN** every Filter choice is checked and the list shows the issues of every status

#### Scenario: The export holds the open issues

- **GIVEN** the Topics page's issues list with every Filter choice checked
- **WHEN** a member opens its Export prompt
- **THEN** the export holds the open and reopened issues alone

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

### Requirement: A subject row's open issues show the subject's issues

A subject row with open issues SHALL link to them. Following it SHALL close the report card, and the issues list under
it SHALL read only that subject's open findings the latest inspection read, the ones the row counts, with Open alone
checked, and SHALL show the subject as a tag with a control that clears it. The findings read SHALL take the subject
and the inspected scope as filters.

#### Scenario: The database queries row

- **WHEN** a reader follows the database queries row's open issues
- **THEN** the report card closes, and the issues list shows open database queries issues alone under its tag, with
  Open alone checked

#### Scenario: An issue the latest inspection did not read

- **GIVEN** an open database queries issue whose file the latest inspection's snapshot left out
- **WHEN** a reader follows the database queries row's open issues
- **THEN** the issues list leaves that issue out, as the row's count does

#### Scenario: Clearing the subject

- **WHEN** the reader clears the subject's tag
- **THEN** the issues list shows every subject's issues under its status menu

### Requirement: Fix all exports eligible issues in the inspection kind’s order

The overall **Fix all** action SHALL export counted open and reopened issues the latest inspection read. A subject row’s
**Fix** narrows the same export to its subject. Both kinds share the permission check, exclusions, limit, model lines
and dialog. The kind's order SHALL pick the issues that fill the limit: Quality keeps its default severity ranking, and
Performance sorts by severity starting with critical, then hot path first, then list order. The prompt SHALL then merge
the issues that share a fix and list the issues by file and line.

#### Scenario: Fix all for every open issue

- **GIVEN** 501 eligible open issues, one `high` off the hot path and the rest `critical` or `high` on the hot path
- **WHEN** a member presses the overall row's Fix all
- **THEN** the export leaves out the `high` issue off the hot path and lists the other 500 by file

#### Scenario: Fix all for one subject

- **WHEN** a member presses Fix all on the hot-path I/O row
- **THEN** the export holds that subject's open issues alone

#### Scenario: Fix all leaves out what the latest inspection did not read

- **GIVEN** an open issue the latest inspection marked not inspected
- **WHEN** a member presses the overall row's Fix all
- **THEN** the export leaves it out, as the report card's counts do

### Requirement: Only those who may read Fix Prompts see Fix all

The report card SHALL show Fix all only to a reader who passes `fixPrompt:read`, which the read returns as `canFixAll`.
Anyone else who may view the Topic SHALL see the report card without any button. A subject row with no open issue SHALL
show no Fix all.

#### Scenario: A public viewer sees no button

- **WHEN** a signed-in user who is not a member opens a public Topic's report card
- **THEN** every row shows and no Fix all does

#### Scenario: A subject with no open issue

- **WHEN** a member opens a report card whose memory and allocation row has no open issue
- **THEN** that row shows no Fix all

### Requirement: The repository line sits over the byline and links each workspace

On web and mobile an inspection Topic's page header and its podcast episode's header SHALL show the repository line
over the byline and reactions. On a narrow screen its parts, the repository, the workspaces' count, and the commit,
SHALL wrap from the left one at a time. The workspaces' list SHALL link each workspace to its folder on GitHub at the
inspected commit with the external link icon.

#### Scenario: The page header

- **WHEN** a reader opens an inspection Topic's page
- **THEN** the repository line shows over the byline and reactions

#### Scenario: A narrow screen

- **GIVEN** a screen too narrow for the whole repository line
- **WHEN** a reader opens an inspection Topic's page
- **THEN** the commit wraps to the next line at its left edge first, then the workspaces' count

#### Scenario: A workspace's link

- **GIVEN** an Inspection of the workspace `apps/web` at the commit `60d5ef1`
- **WHEN** a reader opens the workspaces' list and presses `apps/web`
- **THEN** GitHub opens the folder `apps/web` at that commit

### Requirement: An inspection Topic's info popup shows its report card

An inspection Topic's info popup SHALL be titled for its kind, as Performance inspection, in place of Topic roast. It
SHALL show the repository line over the owner and reactions, and the report card's rows under the title Inspection
report, with Fix all and Fix for a reader who may use them and each subject's open issues as text. It SHALL end on the
visibility with the month's cost at its right for the owner or an admin, as the Clipboard card does, and no team or
follower counts.

#### Scenario: The popup of a graded Topic

- **WHEN** the owner opens a graded performance inspection Topic's popup
- **THEN** it reads Performance inspection and shows the repository line, the report card's rows, the visibility, and
  the month's cost
- **AND** it shows no team or follower counts

#### Scenario: Another Topic's popup

- **WHEN** a reader opens the popup of a Topic that is not an inspection Topic
- **THEN** it reads Topic roast and shows its team and follower counts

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

### Requirement: An incremental score covers the whole selected repository

A complete incremental inspection SHALL recompute the overall and subject percentages from all currently verified, counted findings and the selected repository’s current inspectable lines. Retain the existing penalty, hot-path, reopening, formatting and trend rules.

#### Scenario: Partial read

- **WHEN** a change fixes one issue and adds another while an unrelated issue remains open
- **THEN** count the unrelated issue exactly once and use all selected lines including unchanged modules

#### Scenario: Equivalent evidence

- **WHEN** a full and incremental comparison end with identical statuses, severity, line totals and hot paths
- **THEN** return the same percentages in the report, info card and MCP read

#### Scenario: Incomplete inspection

- **WHEN** work stops before comparison succeeds
- **THEN** publish current verified issues and partial coverage, keeping the last comparable grade and trend separate from this read

### Requirement: Quality grades seven subjects with bounded severity

The report card SHALL use the existing percent formula and trend overall and for Duplication, Cleanup, Structure, Naming and comments, Consistency, Conventions and Agent readiness. Apply a maximum of high, reduced to medium for Naming and comments and low for Agent readiness. Enforce these limits on reports and rechecks before ranking and scoring.

#### Scenario: Inflated severities

- **WHEN** a model returns critical for Structure, Naming and comments and Agent readiness
- **THEN** the highest accepted values are high, medium and low respectively

#### Scenario: Incremental score

- **WHEN** a later Inspection changes only one module
- **THEN** show all seven rows and overall using the full selected line count and changes since the preceding successful score

### Requirement: Quality Fix all keeps the default severity ranking

Every Quality row SHALL use the Performance dialog and limit of 500 eligible open or reopened issues from the latest
read, picked in the default severity ranking, restricted by subject where selected, and listed by file in the prompt.

#### Scenario: A large selection

- **WHEN** 502 open issues include one outside the latest read
- **THEN** export the first 500 eligible issues in rank order, listed by file, and score all 501 eligible issues

#### Scenario: One subject

- **WHEN** a reader selects Structure
- **THEN** the export picks in the same relative order and excludes other subjects, dismissed, fixed and marked-fixed
  items

### Requirement: Stack health grades replacements

The Tech Stack report card SHALL show Stack health on web, mobile and MCP. Apply the existing severity, hot path, inspected scope, dismissal, trend and score rules to verified replacements and deprecations. Feature opportunities and informational changes SHALL carry no penalty.

#### Scenario: One replacement

- **WHEN** one verified open replacement, one dismissed replacement and three adoptions share a report
- **THEN** count only the open replacement toward Stack health, show the dismissal and link the issue from its subject

#### Scenario: An installed release is deprecated
- **WHEN** a verified open or reopened issue identifies a deprecated package or call
- **THEN** apply its severity once to the overall and Stack health scores even when the author has no recommended successor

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

### Requirement: Security Fix all keeps the Security ranking

Security Fix all and a subject row's Fix SHALL use the existing dialog, permission check and 500-issue limit over
eligible open and reopened issues from the latest read, picked in the Security ranking, restricted by subject where
selected, and listed by file in the prompt.

#### Scenario: One subject

- **WHEN** a reader selects Access control
- **THEN** the export picks in the same relative order and excludes other subjects, dismissed, fixed and
  marked-fixed issues

### Requirement: The Security report card stays inside the Topic

The Security report card SHALL be readable only through the Topic's existing access check on web, mobile, the info
popup and the MCP report card tool.

#### Scenario: A signed-out visitor

- **WHEN** a signed-out visitor requests a Security Topic's report card
- **THEN** return the same response as for a missing Topic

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

### Requirement: Reports explain partial coverage inline

All four kinds SHALL show unresolved omissions in the existing coverage section and Inspection log in plain words. Include affected subjects, missed rechecks, architecture, packages and unread files with reasons as applicable. Keep details permission-checked and available when grades are missing. Do not add a banner, warning or dialog.

#### Scenario: A reader opens a partial report

- **WHEN** Carl read 82 of 85 files and skipped an architecture read
- **THEN** web and mobile state what did not finish and why and offer the three unread paths within coverage
- **AND** the related log entry explains the same omissions and the verified issues remain accessible

#### Scenario: There are no verified issues in an unfinished subject

- **WHEN** a check fails without establishing coverage
- **THEN** show that subject as incomplete without assigning a clean score

#### Scenario: A historical read

- **WHEN** older data contains no detailed reason
- **THEN** preserve the known coverage and omit invented details

### Requirement: A stopped read reports work without moving the score

A stopped read SHALL publish its own report without moving the previous complete baseline. Show the issue count and coverage. Grade only finished applicable areas. Count distinct lines, name unfinished areas once with file counts and distinguish missed current and earlier checks.

#### Scenario: No prior score

- **WHEN** Carl stops before double-checking a new issue
- **THEN** show that issue as unverified with its Fix Prompt and the report card. Show no score if no applicable area finished

#### Scenario: Repeated source reads before Stop

- **WHEN** read ranges overlap
- **THEN** grade against their union once

### Requirement: A static candidate keeps its subject on the report card

A subject with a static candidate in the selection SHALL never be reported with the reason `noEvidence`, in any
language.

#### Scenario: A library under another name

- **WHEN** a Rust file calls a model provider's client under a renamed import and no word of the file names the
  provider
- **THEN** AI guardrails is graded or reported as `incomplete`, never as `noEvidence`
- **AND** a subject with neither a candidate nor a file stays `noEvidence`

### Requirement: The private Security report counts fixes with proof tests

The Security report card SHALL count the issues in its confirmed fixed count for which every case was asserted at that Inspection. Its API and MCP report reads SHALL return only the aggregate for proof tests after Topic authorization. Web and mobile SHALL show a positive count beside the confirmed fixes. The score, change, grade, badge and public surfaces SHALL stay unchanged.

#### Scenario: Five confirmed fixes

- **WHEN** two have every case asserted, one has some cases, one has none and one was fixed locally
- **THEN** the report counts five confirmed fixes and two with proof tests, without disclosing issue details
- **AND** a later change to a test leaves that historical count intact

#### Scenario: No qualifying fixes

- **WHEN** a new Security report counts no qualifying fix
- **THEN** return zero privately and add no visual callout
- **AND** omit the field on older cards and other inspection kinds

#### Scenario: A public or unauthorized read

- **WHEN** a caller lacks Topic access or requests the public badge
- **THEN** disclose no test count or proof details

### Requirement: The report names the Skills used
The authorized report SHALL show each Skill used with its package, registry, installed version and link to the matching Skill Topic. Distinguish versions, collapse duplicates and retain the underlying public commit. Use the same content on web and mobile beside existing report details. Keep unresolved versions in existing coverage. Add no dialog, warning or notice.

#### Scenario: A report with several versions
- **WHEN** an Inspection uses several entries for one version and another version of the same package
- **THEN** show one linked row per distinct Skill and installed version with consistent order and accessible labels on both clients
- **AND** if the original Skill Topic is unavailable retain the recorded name without linking a replacement

#### Scenario: A partial or older report
- **WHEN** the report has no numeric score, has no Skills or predates the feature
- **THEN** show actual use even without a grade, omit empty lists and keep all existing coverage and actions

#### Scenario: A Security Topic
- **WHEN** a visitor or a non-member requests Security details
- **THEN** return the existing missing-Topic response with no report, package association or Skill link
- **AND** keep those details out of badges, public caches, feeds, previews and notifications

### Requirement: A report is called partial only if its read did not finish

A report that misses only follow-up checks SHALL NOT be called partial on the Topic page, in the Inspection log, in the
report, in its email or over MCP. Each of them that lists coverage SHALL name the missed checks. The follow-up checks
are the recheck of an earlier issue, the second check of an issue with its fix guidance, and the package lookups. Any
other incomplete report SHALL keep its partial label.

#### Scenario: Every area was read and some checks were missed

- **GIVEN** a full Performance read that graded all seven areas
- **WHEN** some earlier issues got no verdict and some new issues got no second check
- **THEN** the Topic page shows no partial label, the Inspection log says "Full read" and the report's first row says
  "Overall"
- **AND** the Inspection log, the report, the email and the MCP read name the missed checks

#### Scenario: The provider fails during the rechecks

- **WHEN** the provider refuses the rechecks that follow a finished read
- **THEN** no label says partial, and the report names the outage and the missed checks

#### Scenario: An area is unfinished

- **WHEN** one of seven areas is unfinished and a second check was missed too
- **THEN** the Topic page and the Inspection log say "Partial read", and the report and the email say "Partial: 6 of 7
  areas"

#### Scenario: The provider fails during the read

- **WHEN** an outage ends the read and is recorded without a missed recheck
- **THEN** the report stays partial, even if a small read had already opened every file

#### Scenario: An older report without a reason

- **WHEN** an older report is marked incomplete and records no reason
- **THEN** it keeps its partial label

### Requirement: A missed check shows under its own name

The report SHALL show each gap that names no file, package or area under the gap's own name, once and without a partial
label above it. Leads without a verdict SHALL show on a line of their own if no area is unfinished. If the report card
itself isn't called partial, the description SHALL say that some checks are still due.

#### Scenario: A read misses three kinds of checks

- **WHEN** a reader opens a report that misses rechecks of earlier issues, second checks and fix guidance
- **THEN** the description says "Some checks are still due." and the report shows those three names as its only coverage
  lines

#### Scenario: Every area was read and three leads got no verdict

- **WHEN** a reader opens a report that read every area and left three leads without a verdict
- **THEN** the description says "Some checks are still due." and the report shows "3 leads due for another check"
  without the heading "Areas Carl didn't finish"
- **AND** if an area is unfinished too, the heading stays and the line stands above the area

#### Scenario: A partial report with a failed static check

- **WHEN** a partial report lists an unfinished area and static checks that did not finish
- **THEN** the static checks show under their own name, and the first row still says how many areas finished
