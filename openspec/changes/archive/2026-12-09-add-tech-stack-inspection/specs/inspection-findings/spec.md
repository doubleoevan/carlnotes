# Spec Delta

## MODIFIED Requirements

### Requirement: Finding types are a closed list for each inspection kind

Quality SHALL use a closed type for each numbered check, with checks 17–23 sharing one module type. Reject cross-kind types. Each inspection kind SHALL have a closed list of finding types. The `performance` kind SHALL have `nPlusOneQuery`,
`unboundedQuery`, `synchronousIoOnHotPath`, and `unboundedFanOut`. The `upgrades` kind SHALL accept `adoptPackageFeature` and `replacePackage`. A report outside its own kind’s list SHALL be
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

## ADDED Requirements

### Requirement: Tech Stack actions retain verified evidence and status

Tech Stack SHALL use adopt and replace as its closed finding types. Preserve the existing fingerprint, status, verified anchor and event history. Keep release news without a verified action informational. Rank package actions by Most impact independently of the standard severity ranking.

#### Scenario: Multiple features

- **WHEN** two adoptions share one symbol and finding type
- **THEN** show two rows with separate evidence and Fix Prompts while sharing the underlying status history

#### Scenario: Incomplete upstream read

- **WHEN** a previously verified change disappears only because release data is unavailable
- **THEN** preserve its prior status and identify stale evidence

### Requirement: Inspections share their issue controls

Performance, Code Quality and Tech Stack SHALL show Filter and Sort. Group status checkboxes and Issue type checkboxes in Filter with a divider. Show counts across all pages beside each option, including zero. Changing one group SHALL update counts in the other group. Sort SHALL use the up and down arrows. Offer Impact with 🚀 by default and Newest with the clock icon.

#### Scenario: Combine filters

- **WHEN** a reader selects Open with two issue types
- **THEN** show open or reopened issues of either type, page from the first match and preserve the filters when sorting
