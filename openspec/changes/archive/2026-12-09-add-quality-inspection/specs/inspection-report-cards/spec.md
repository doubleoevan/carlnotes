# Spec Delta

## MODIFIED Requirements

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

### Requirement: Fix all exports eligible issues in the inspection kind’s order

Quality uses the same export, exclusions, limit and dialog as Performance, preserving the default Quality severity ranking. The severity ordering below applies to Performance. The overall row's Fix all SHALL open the existing export of the `open` and `reopened` issues the report card counts,
leaving out a not inspected issue, and a subject row's Fix all the same narrowed to its subject, with the export's gate,
limit, model lines, and dialog. Both SHALL order the issues by severity from `critical`, with hot path issues first
within a severity, then in the list's order. The overall row's SHALL read Fix all and a subject row's Fix.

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

## ADDED Requirements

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

## RENAMED Requirements

- FROM: `### Requirement: Fix all exports a row's open issues by severity with hot path issues first`
- TO: `### Requirement: Fix all exports eligible issues in the inspection kind’s order`
