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

Each report SHALL name a `subject` from its inspection kind's subjects, and a report with another SHALL be refused.
Performance's subjects SHALL be database queries, hot-path I/O, memory and allocation, frontend rendering and bundle,
and concurrency and jobs. A stored finding with no subject SHALL read as its finding type's subject: database queries
for `nPlusOneQuery` and `unboundedQuery`, hot-path I/O for `synchronousIoOnHotPath`, and concurrency and jobs for
`unboundedFanOut`.

#### Scenario: A finding type in another subject

- **WHEN** a report names an `nPlusOneQuery` in a React component with the subject `frontendRenderingAndBundle`
- **THEN** the finding is stored and graded under frontend rendering and bundle

#### Scenario: A finding from before the change

- **WHEN** an `unboundedFanOut` finding with no subject is graded
- **THEN** it counts under concurrency and jobs

### Requirement: Only verified open findings count toward the score

The score SHALL count the Topic's `open` and `reopened` findings in files the Inspection inspected. A dismissed finding,
a false positive or won't fix, SHALL never count, and the report card SHALL show how many are dismissed. A fixed, fixed
unverified, or not inspected finding SHALL not count.

#### Scenario: A false positive leaves the score

- **GIVEN** an inspected Topic with two `open` findings and one dismissed as a false positive
- **WHEN** the next Inspection grades it with the same two still open
- **THEN** the score counts the two `open` findings alone

#### Scenario: A dismissed finding counts as dismissed

- **WHEN** a Topic holds one finding dismissed as won't fix and one dismissed as a false positive
- **THEN** the score counts neither, and the report card's dismissed count reads 2

### Requirement: The score is penalty points over the inspected lines

Each counted finding SHALL cost penalty points by severity, `critical` 20, `high` 8, `medium` 3, and `low` 1, times 1.5
on the hot path and 1.5 once reopened. The density SHALL be the points over the inspected lines in units of 10,000
raised to 0.8, and the score SHALL be `100 × e^(−density / 30)` rounded down to two decimals, from 0.00% to 100.00%. A
subject's score SHALL use its own findings and the same lines. No model SHALL compute any part of it.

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
- **THEN** every other subject scores 100.00%

### Requirement: Each score shows as a percent and no letter

The report card SHALL show each score as a percent with two decimals, from 0.00% to 100.00%, and SHALL show no letter
grade.

#### Scenario: A nearly clean codebase

- **WHEN** an Inspection of 100,000 lines counts one `low` finding off the hot path
- **THEN** its score reads 99.47%, because the score rounds down

#### Scenario: No counted issue

- **WHEN** a subject counts no finding
- **THEN** its row's score reads 100.00%

### Requirement: Each succeeded Inspection stores its report card

The comparison SHALL store the count of the snapshot's lines in `inspections.inspected_line_count` and, in the
transaction that writes the findings, `inspections.report_card`: the score, the open count with each severity's count,
the findings it confirmed fixed, the dismissed findings, and each subject's score and counts. Grading that fails SHALL
be reported and SHALL leave `report_card` null, and the Inspection SHALL go on.

#### Scenario: A succeeded Inspection holds its report card

- **WHEN** an Inspection compares its findings
- **THEN** its row holds its inspected lines and a report card with a row for each of the five Performance subjects

#### Scenario: Failed grading does not stop the Inspection

- **WHEN** grading throws an error
- **THEN** the error is reported, `report_card` stays null, and the Inspection goes on to its podcast episode

### Requirement: The trend compares the latest two report cards

The trend SHALL compare the scores of the Topic's latest two Inspections that hold a report card and SHALL read the
change in percentage points to two decimals with no trailing zero: Up with a green up arrow if the latest rose, Down
with a red down arrow if it fell, and none if it held or if there is no earlier one.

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

The button SHALL open the report card in a modal titled Inspection report, read from
`GET /api/topics/:id/inspection-report-card` behind the Topic's access check. It SHALL show an overall row with the
score, its trend since the last inspection, the open issues, the issues it confirmed fixed, and the dismissed issues,
then a row for each subject with its score and its open issues by severity.

#### Scenario: A member opens the report card

- **WHEN** a member presses the Report button on a graded Topic's page
- **THEN** the modal shows the overall row and the five subject rows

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

The overall **Fix all** action SHALL export counted open and reopened issues the latest inspection read. A subject row’s **Fix** narrows the same export to its subject. Both kinds share the permission check, exclusions, limit, model lines and dialog. Quality keeps its default severity ranking. Performance sorts by severity starting with critical, then hot path first, then list order.

#### Scenario: Fix all for every open issue

- **GIVEN** open issues of `high` off the hot path, `critical`, and `high` on the hot path
- **WHEN** a member presses the overall row's Fix all
- **THEN** the export holds the `critical` one, then the hot path `high` one, then the other `high` one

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

`read_inspection_report_card` SHALL take a Topic id, pass the same access check as the route, and return the score as a
percent with two decimals, its change in percentage points, the open, fixed, and dismissed counts, and each subject's
score and open counts by severity, or a line that the Topic has no report card yet.

#### Scenario: An AI Agent reads the report card

- **WHEN** an AI Agent calls `read_inspection_report_card` with a graded Topic's id
- **THEN** the result names the score and each subject's score and counts

#### Scenario: A Topic with no report card

- **WHEN** the tool is called for an inspection Topic whose Inspections hold no report card
- **THEN** the result says that the Topic has no report card yet

### Requirement: The docs page explains the score

The Health Code Inspections docs page SHALL say in one paragraph how the report card's score is computed, what counts
toward it, what the trend compares, and that Fix all on the report card exports a row's open issues.

#### Scenario: A reader looks up the score

- **WHEN** a reader looks for what the score on an inspection report means
- **THEN** the page explains the severity weights, the hot path, the lines, the trend, and dismissed issues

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

### Requirement: Quality grades seven subjects with bounded severity

The report card SHALL use the existing percent formula and trend overall and for Duplication, Cleanup, Structure, Naming and comments, Consistency, Conventions and Agent readiness. Apply a maximum of high, reduced to medium for Naming and comments and low for Agent readiness. Enforce these limits on reports and rechecks before ranking and scoring.

#### Scenario: Inflated severities

- **WHEN** a model returns critical for Structure, Naming and comments and Agent readiness
- **THEN** the highest accepted values are high, medium and low respectively

#### Scenario: Incremental score

- **WHEN** a later Inspection changes only one module
- **THEN** show all seven rows and overall using the full selected line count and changes since the preceding successful score

### Requirement: Quality Fix all keeps the default severity ranking

Every Quality row SHALL use the Performance dialog and limit of 500 eligible open or reopened issues from the latest read, in the default severity ranking and restricted by subject where selected.

#### Scenario: A large selection

- **WHEN** 502 open issues include one outside the latest read
- **THEN** export the first 500 eligible issues in rank order and score all 501 eligible issues

#### Scenario: One subject

- **WHEN** a reader selects Structure
- **THEN** the export preserves relative order and excludes other subjects, dismissed, fixed and marked-fixed items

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
