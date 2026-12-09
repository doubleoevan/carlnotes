# Spec Delta

## MODIFIED Requirements

### Requirement: Finding types are a closed list for each inspection kind

Quality SHALL use a closed type for each numbered check, with checks 17–23 sharing one module type. Reject cross-kind types. Each inspection kind SHALL have a closed list of finding types. The `performance` kind SHALL have `nPlusOneQuery`,
`unboundedQuery`, `synchronousIoOnHotPath`, and `unboundedFanOut`. A report with any other finding type SHALL be
refused, so a problem with no named mechanism is never stored.

#### Scenario: A query for each row of a loop

- **WHEN** a function queries one customer for each order inside a loop
- **THEN** the finding's type SHALL be `nPlusOneQuery`

#### Scenario: A query with no limit

- **WHEN** a function selects every row of a table with no limit
- **THEN** the finding's type SHALL be `unboundedQuery`

#### Scenario: Blocking input or output on a request

- **WHEN** a request handler reads a template with `readFileSync` on every request
- **THEN** the finding's type SHALL be `synchronousIoOnHotPath`

#### Scenario: Concurrent calls with no limit

- **WHEN** a function starts one concurrent call for every warehouse with no limit on how many are in flight
- **THEN** the finding's type SHALL be `unboundedFanOut`

#### Scenario: A vague smell has no finding type

- **WHEN** the model reports that a function is hard to follow under a finding type that is not on the list
- **THEN** the report SHALL be refused
- **AND** no Inspection Finding SHALL be stored for it

### Requirement: The Inspection Findings read orders by status, then Carl's rank, then impact, then last seen

For Quality use Carl’s full Quality order within the open and reopened group by default. Other statuses keep this order. The Inspection Findings read SHALL order the `open` and `reopened` findings together first, then `fixedUnverified`,
`fixed`, and `dismissed`, each by Carl's severity rank with the ranked first, then impact from `high` to `low`, then
last seen, newest first. It SHALL return every finding, ranked or not. The order SHALL hold across the pages, and the
web list, the mobile list, and `read_inspection_findings` SHALL show it.

#### Scenario: Open and reopened findings come first

- **GIVEN** a Topic with one `dismissed`, one `fixed`, one `fixedUnverified`, one `open`, and one `reopened` finding,
  none ranked
- **WHEN** the findings are read
- **THEN** the `open` and `reopened` ones SHALL come first by impact, then `fixedUnverified`, `fixed`, and `dismissed`

#### Scenario: Carl's rank comes before impact

- **WHEN** Carl ranked a `low` finding 1 and a `high` finding 2
- **THEN** the read SHALL return the `low` one first

#### Scenario: Impact orders the unranked findings of one status

- **WHEN** a Topic's unranked `open` findings have the impacts `low`, `high`, and `medium`
- **THEN** the read SHALL return the `high` one, then the `medium` one, then the `low` one

#### Scenario: Every finding shows, Carl's ranks first

- **GIVEN** a Topic with 40 `open` findings, 30 of them ranked, and 5 `fixed` findings
- **WHEN** the findings are read
- **THEN** the read SHALL return the 30 ranked findings in rank order, then the 10 unranked `open` ones, then the 5
  `fixed` ones

#### Scenario: Last seen orders the findings of one status and impact

- **WHEN** two `open` findings of `high` impact were last seen by two Inspections
- **THEN** the one that the later Inspection saw SHALL come first

#### Scenario: The order holds across the pages

- **GIVEN** a Topic with 20 `open` findings, 10 `reopened` findings, and 40 `fixed` findings
- **WHEN** the findings are read over two pages
- **THEN** the first page SHALL hold the 30 `open` and `reopened` findings and then 20 `fixed` ones
- **AND** the second page SHALL hold the other 20 `fixed` findings

### Requirement: Carl ranks a Topic's open and reopened findings by severity after each Inspection

Quality SHALL rank every open and reopened issue with its own evidence rubric. The following model selection and 30-id limit govern Performance. After an Inspection writes its finding titles, Carl SHALL rank the Topic's `open` and `reopened` findings by severity:
one schema-locked call on the kind's `inspection` model reads up to 400 of them, high impact and most recently seen
first, and returns the 30 most severe ids. Code SHALL keep only ids it gave, once each, and SHALL replace the Topic's
ranks in one transaction. A call with no result SHALL be reported, leave every finding unranked, and SHALL NOT fail the
Inspection.

#### Scenario: Carl ranks 30 of 137 open findings

- **GIVEN** an Inspection whose Topic holds 137 `open` findings
- **WHEN** its finding ranks step runs
- **THEN** 30 findings get the ranks 1 to 30, the other 107 have none, and the Topic's page lists the 30 in that order

#### Scenario: An id Carl was not given is dropped

- **WHEN** the call returns an id twice and an id that names no finding it was given
- **THEN** the first id is ranked once, and the unknown id is dropped

#### Scenario: A call with no result leaves the findings unranked

- **WHEN** the call is refused or its result does not parse
- **THEN** the error is reported, no finding has a rank, the list orders them by impact, and the Inspection goes on

#### Scenario: The next Inspection replaces the ranks

- **GIVEN** a Topic whose findings Carl ranked last month
- **WHEN** this month's Inspection ranks them again
- **THEN** last month's ranks are cleared and the new ones saved in one transaction

## ADDED Requirements

### Requirement: Quality verifies the whole mechanism

The finder SHALL cover all seven subjects on full reads and reassess affected checks on incremental reads. A static check SHALL produce only an Inspection Finding candidate. Carl SHALL verify it before reporting an issue. Verify real pinned paths, line ranges, symbols, related sites and rule scope, then require accuracy confirmation. Never infer resolution or absence from incomplete evidence.

#### Scenario: A missing guide

- **WHEN** a complete selected tree lacks a required guide
- **THEN** cite an existing module entry point and record the missing path only as the proposed target

#### Scenario: A changed rule

- **WHEN** an incremental change permits a previously reported pattern
- **THEN** recheck the affected issues against the new rule even when their code did not change

### Requirement: Module evidence forms one Naming and comments issue

Quality SHALL use one Inspection Finding per repository module for Naming and comments. Require three distinct ordinary occurrences, two breaches of an explicit naming or documentation rule, or one confirmed contradiction or unexplained non-obvious choice. Store counts, affected locations, relevant rules and examples together. Recheck the aggregate before changing its status.

#### Scenario: One module changes

- **WHEN** one of nine missing required comments is fixed
- **THEN** keep one issue for the remaining eight and update both prompts

#### Scenario: Weak evidence

- **WHEN** one vague local name has no demonstrated cost
- **THEN** report nothing

### Requirement: Carl ranks the entire Quality list

Carl SHALL order open Quality and reopened issues by capped severity, number of affected modules, number of independently evidenced sites, reopened first and stable fingerprint. Use descending counts and ascending fingerprint. Persist a consistent order for the full set. Show the first 30 first, across pages. Keep status and subject filters on both apps. The Sort menu SHALL mark the current choice, Severe (`rank`) or Recent (`recent`).

#### Scenario: Beyond the previous ranking window

- **WHEN** the highest severity issue occurs after 400 lower ones
- **THEN** rank it first and keep every issue reachable through filters and pagination

#### Scenario: Stable ties

- **WHEN** two issues have identical evidence counts, severity and status
- **THEN** their fingerprints break the tie consistently across lists, chapters and exports
