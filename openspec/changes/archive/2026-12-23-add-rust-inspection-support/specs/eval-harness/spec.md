# Spec Delta

## ADDED Requirements

### Requirement: Rust fixtures are scored apart from the release gate

The finding evaluation SHALL score one Rust fixture repository for Performance, in a full read and in an incremental
pair, and one Rust Tech Stack fixture as suites of their own. Their labels SHALL NOT count toward the 39 planted
issues and 97 graded labels of the release gate. Every existing fingerprint, effort label, clean control and suite
threshold SHALL stay as it is.

#### Scenario: A Rust suite misses an issue

- **WHEN** the Rust Performance suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The Rust fixtures are read with no network

- **WHEN** a Rust suite runs
- **THEN** any request to GitHub, crates.io or another registry is refused
- **AND** the Rust Tech Stack fixture supplies its release evidence from its own file

#### Scenario: The incremental pair crosses the facade

- **WHEN** the fixture's predecessor differs only in the module behind the store crate's facade
- **THEN** the incremental read selects the changed module, the facade and the API handler that calls through it
- **AND** the pair keeps every planted issue and graded label of the full read

#### Scenario: Security and Quality are not graded

- **WHEN** the Rust fixture's Security and Quality candidates are checked
- **THEN** the unpaid static check verifies them and no paid suite grades them

### Requirement: The parcel fixture checks static evidence before grading findings

The evaluation SHALL check the Rust fixture's static candidates for Performance, Security and Quality with no model
call, before any paid Rust suite runs. A failed check SHALL stop the run before a paid call.

#### Scenario: Four planted operations

- **WHEN** the source reader runs on `parcel-tracker`
- **THEN** verify a query for each item of a loop, a query with no limit, a fan-out over input with no proven bound
  and a blocking call in an async handler
- **AND** require the expected subject, check, path and line for each

#### Scenario: Rust look-alikes

- **WHEN** the fixture reads a bounded query, reads a file inside `spawn_blocking`, fans out through
  `buffer_unordered` or queries inside a `#[cfg(test)]` module
- **THEN** those controls receive no corresponding candidate or finding

#### Scenario: Security and Quality candidates

- **WHEN** the same check reads the fixture as Security and as Quality
- **THEN** each planted Security sink and each Quality lead has its candidate and each literal control has none
- **AND** the check refuses a candidate that the fixture does not plant

### Requirement: Rust Tech Stack has an independent fixture

A frozen Rust fixture SHALL exercise the production finder, release evidence, usage verification, ranking and Fix
Prompts without live repository or registry requests. Its score SHALL remain separate from all existing totals.

#### Scenario: Verified Rust actions and exclusions

- **WHEN** the fixture contains one adoption, one replacement and one review alongside a clean crate and a crate
  whose use cannot be joined
- **THEN** require all three actions with their expected evidence, workspace, order and prompt shape and zero
  unsupported actions
- **AND** a missing action fails the Rust suite even if every existing suite passes

#### Scenario: A changed fixture

- **WHEN** the fixture file's digest differs from the pinned one
- **THEN** the suite refuses to run before a paid call

### Requirement: The Rust release run orders its suites and stops before a refusal

One release runner SHALL hold ordered plans. The Rust plan SHALL run the Rust suites first and then the suites of
the Python plan in their order. Before each suite it SHALL estimate the suite from the price history's recent
settled charges and SHALL stop, with nothing refused, if the estimate and one more hold would reach the limit. A
stopped run SHALL never be reported as passing.

#### Scenario: Rust suites have priority

- **WHEN** the Rust plan is priced
- **THEN** it lists the Rust fixture's full read, the Rust Tech Stack fixture and the Rust incremental pair before
  every suite of the Python plan
- **AND** the Python plan keeps the order it had

#### Scenario: Recent prices

- **WHEN** the price history holds older charges and a later run that finished a suite
- **THEN** the suite's estimate uses that later run's charges
- **AND** the floor for each call is the mean of the most recent settled charges, not of the whole history

#### Scenario: A suite does not fit

- **WHEN** the ledger's total with holds, plus the next suite's estimate, plus room for one more hold would reach the
  limit
- **AND** the room is the largest hold the ledger has admitted, and at least $5
- **THEN** the run stops before that suite and the ledger records no refused reservation
- **AND** it keeps every completed result and prints each unrun suite, its estimate and the limit that would finish
  the run

#### Scenario: The first run starts at sixty dollars

- **WHEN** a run with no checkpoint starts with a limit other than $60
- **THEN** the runner exits before any paid call and names the setting

#### Scenario: A ledger that kept no holds

- **WHEN** the ledger has a charge from before it kept the size of each hold
- **THEN** the runner exits before any paid call and names the setting that takes a new ledger file

#### Scenario: The owner resumes under a higher limit

- **WHEN** a stopped checkpoint records no refused reservation and the owner sets a limit between $60 and the
  ledger's $200 maximum
- **THEN** the runner resumes with that limit and runs only the unrun suites
- **AND** the runner never raises a limit itself

#### Scenario: An interrupted resume

- **WHEN** a resume under a higher limit ends before every suite is finished
- **THEN** the checkpoint still names the suite that the last stop came before
- **AND** the next resume accepts the same limit

#### Scenario: A refused checkpoint

- **WHEN** a checkpoint records a refused reservation
- **THEN** every later run on that ledger refuses to start, at any limit
