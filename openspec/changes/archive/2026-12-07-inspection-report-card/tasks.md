# Tasks

## 1. Severity, hot path, and subject

- [x] 1.1 Add the severities, the Performance subjects, their names, and each finding type's default subject to
  `packages/contracts/inspections.ts`, and the severity, hot path flag, and subject to the finding read
- [x] 1.2 Add `severity`, `is_on_hot_path`, and `subject` to `inspection_findings`, and `inspected_line_count` and
  `report_card` to `inspections`, and apply them in dev by hand
- [x] 1.3 Add `severity`, `isOnHotPath`, and `subject` to the finding pass's report and its prompt, and write them on
  each insert and later report
- [x] 1.4 Return the severity and hot path flag from each recheck, and rewrite them on a present result

## 2. The score and the report card

- [x] 2.1 Compute the score as a percent rounded down to two decimals and each subject's counts in
  `packages/pipeline/inspections/` from the counted findings, reopened ones costing half again, and the inspected lines
  raised to 0.8
- [x] 2.2 Store the inspected lines and the report card in the comparison's transaction, and report it if grading fails
- [x] 2.3 Grade the dev database's inspections once with a scratch script and the estimated lines, and grade them
  again from the same findings and lines after each change to the score
- [x] 2.4 Read the report card and its score's change behind the Topic's access check at
  `GET /api/topics/:id/inspection-report-card`, with `canFixAll`
- [x] 2.5 Read the report card on an inspection Topic's page beside the issues list, again on a new commit or status

## 3. The Inspection report button, the report card, and the subject filter

- [x] 3.1 Draw the Inspection report button, reading Report, in the issues card's top right corner once the page's
  read holds a report card, across from the status menu at its top left, a Filter button with search's filter icon and
  the counts beside it, under it on a phone, with its choices reading Open, Fix marked, Fix verified, and Dismissed,
  and with no Export prompt, with both apps' adapters and stories, and none on the topic cards
- [x] 3.2 Build the shared report card with its overall and subject rows, opened from the button in each app's modal
- [x] 3.3 Link a subject row's open issues to the issues list under the report card, and narrow the list and the
  findings read to that subject's open issues behind a tag that clears it, with the list opening on every status
- [x] 3.4 Title an inspection Topic's info popup for its kind, show its repository line and the report card's rows in
  it, and end it on the visibility with this month's cost in place of the team and follower counts, on web and mobile
- [x] 3.5 Export the open issues alone from the Topics page's Export prompt, whatever its Filter checks
- [x] 3.6 Move the repository line under the byline and reactions on the page, the podcast episode's page, and the
  popup, wrap its parts from the left one at a time, and link each workspace in its list to GitHub with the external
  link icon, on web and mobile
- [x] 3.8 Move the repository line over the byline and reactions on the page, the podcast episode's page, and the popup,
  on web and mobile
- [x] 3.9 Start the new inspection dialog's Tags with Health Code, which a user may take off
- [x] 3.10 Read an inspection Topic's empty Changelog as "No one posted yet."
- [x] 3.11 Count every dismissed issue on the overall row, which reads "7 open · 4 fixed · 2 dismissed"
- [x] 3.7 Show the trend as the score's change, Up with a green up arrow and Down with a red down arrow, with the
  Nightshift tokens `trendUp` and `trendDown`

## 4. Fix all

- [x] 4.1 Add `subject`, `order=severity`, and `isInspected=true` to the export query and its read
- [x] 4.2 Show Fix all on the overall row, and reading Fix on each subject row with open issues, only if `canFixAll`

## 5. MCP, docs, and checks

- [x] 5.1 Add `read_inspection_report_card` to the inspection tools with its smoke and the tool tables
- [x] 5.2 Test the score as a percent, the trend, Fix all's subject and order, and the buttons' visibility
- [x] 5.3 Add the score's paragraph to the Health Code Inspections docs page, and the new nouns to the domain model and
  the AGENTS files
- [x] 5.4 Run `openspec validate --strict` and the gate, and check the Inspection report button and the report card on
  web and in the simulator
- [x] 5.5 Run `bun run eval:inspection-findings` before ship, because the finding prompt changed, and commit its score
