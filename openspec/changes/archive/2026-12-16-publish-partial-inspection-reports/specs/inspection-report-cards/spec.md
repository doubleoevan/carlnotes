# Spec Delta

## ADDED Requirements

### Requirement: Only complete reads change comparable scores

The overall score, README badge and trend SHALL keep their last complete values through partial reads. Show the latest findings and gaps independently.

#### Scenario: An incomplete read appears better or worse

- **WHEN** an incomplete read would change a score in either direction
- **THEN** keep the prior complete score and badge and add no trend point
- **AND** compare the next complete read with the previous complete read

#### Scenario: No complete read exists

- **WHEN** the first report is partial
- **THEN** show no overall grade or trend and return an ungraded badge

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

## MODIFIED Requirements

### Requirement: Each succeeded Inspection stores its report card

Publication SHALL store available inspected lines and report card with the Inspection Findings. Store supported overall and subject scores, open counts by severity, confirmed fixes, dismissals and ungraded subjects. Report grading failures and leave the card null without losing findings or coverage.

#### Scenario: A succeeded Inspection holds its report card

- **WHEN** a new Performance Inspection compares its findings
- **THEN** its row holds its inspected lines and a report card with a grade or an explicit coverage status for each of the seven Performance subjects

#### Scenario: Failed grading does not stop the Inspection

- **WHEN** grading throws an error
- **THEN** the error is reported, `report_card` stays null, and the findings and coverage publish before any recording

#### Scenario: A historical report has five rows

- **WHEN** the latest stored Performance report predates the two new subjects
- **THEN** return the five saved rows and original overall score without reconstructing coverage
- **AND** the next report compares its overall score with that saved score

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

### Requirement: Coverage of each new subject is independent of issue counts

Performance SHALL use capped static candidates from the full selected snapshot. A model call candidate in source or config qualifies AI guardrails. A worker, queue or release candidate qualifies Worker reliability. Exclude docs, READMEs and comments. With a completed check and no candidate record `noEvidence`. An applicable unfinished subject SHALL be ungraded as `incomplete`. Grade an applicable completed subject normally, including 100% when clean.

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
