# Spec Delta

## ADDED Requirements

### Requirement: Security uses its own closed finding types

The `security` kind SHALL accept only its 26 finding types, each mapped to one of its six subjects. The finding pass
SHALL refuse a Security report under another kind's type and refuse a Security type in another kind's report.

#### Scenario: A Security type in a Quality report

- **WHEN** a Quality report names `queryInjection`
- **THEN** refuse the report and store nothing

#### Scenario: A Quality type in a Security report

- **WHEN** a Security report names `duplicateLogic`
- **THEN** refuse the report and store nothing

### Requirement: A Security inspection's findings are found on the Security aliases

Security SHALL call `health-inspection-security-full` for full reads, `health-inspection-security-incremental` for
incremental reads, `health-inspection-security` for the architecture read, accuracy checks, rechecks, fix guidance and
field notes, and `health-inspection-security-titles` for titles. Each alias SHALL name Claude Opus in
`litellm-config.yaml` with the shared efforts.

#### Scenario: A full read

- **WHEN** a full Security inspection reaches its finding stage
- **THEN** every finding pass call names `health-inspection-security-full` at high effort

#### Scenario: Titles

- **WHEN** a Security inspection writes finding titles
- **THEN** the call names `health-inspection-security-titles`, which runs Opus at low effort, never the shared Haiku
  titles alias

### Requirement: Security verifies the whole path

A Security static match SHALL be only an Inspection Finding candidate. Carl SHALL confirm the source, each hop and the
sink or missing check at real pinned paths, lines and symbols, and that no cited control already blocks it. An
incremental read SHALL recheck an outstanding weakness when its source, sink, control or route changed.

#### Scenario: A sink without a source

- **WHEN** a candidate flags `exec` called with a constant string
- **THEN** report nothing

#### Scenario: A control added elsewhere

- **WHEN** an incremental change adds an owner check to the route file that imports the handler of an open
  `missingAuthorization` issue
- **THEN** recheck the issue with the changed route file's lines beside the handler's, even though the handler file did
  not change

### Requirement: An incremental Security read reaches the controls on a changed path

An incremental Security read SHALL also select the files that its selected files import, within the allowance the
planner's neighbors use, and SHALL run a full read if they don't fit. A Security finding whose file the planner counts
as unchanged SHALL keep its stored result with no model call, as for the other kinds. A Security recheck on an
incremental read SHALL include up to four changed files that import the finding's file or that it imports.

#### Scenario: A changed helper behind a route

- **WHEN** an incremental change edits only a helper that a handler calls and a route file applies middleware to that
  handler
- **THEN** the read selects the helper, the handler, the route file and the middleware file

#### Scenario: A finding in an unchanged area

- **WHEN** an incremental read changes no file in a Security finding's top-level folder and none of its file's direct
  callers or imports
- **THEN** keep the finding's stored result with no model call

### Requirement: Carl ranks the entire Security list

Code SHALL order open and reopened Security issues by severity, on the hot path first, reopened first, distinct cited
sites descending and fingerprint ascending, with no model call. Persist the order for the full set, show the first 30
first across pages and use the same order for chapters and Export fix prompt.

#### Scenario: A critical issue after many lows

- **WHEN** a critical issue is reported after 450 low ones
- **THEN** rank it first and keep every issue reachable through filters and pages

#### Scenario: Stable ties

- **WHEN** two issues share severity, hot path, status and site count
- **THEN** their fingerprints break the tie in lists, chapters and exports

## MODIFIED Requirements

### Requirement: Inspections share their issue controls

Performance, Code Quality, Tech Stack and Security SHALL show Filter and Sort. Group status checkboxes and Issue type
checkboxes in Filter with a divider. Show counts across all pages beside each option, including zero. Changing one group
SHALL update counts in the other group. Sort SHALL use the up and down arrows. Offer Impact with 🚀 by default and Newest
with the clock icon.

#### Scenario: Combine filters

- **WHEN** a reader selects Open with two issue types
- **THEN** show open or reopened issues of either type, page from the first match and preserve the filters when sorting
