# Spec Delta

## ADDED Requirements

### Requirement: PHP fixtures are scored apart from the release gate

The finding evaluation SHALL score one Laravel fixture repository for Performance, in a full read and in an incremental
pair, and one PHP Tech Stack fixture as suites of their own. Their labels SHALL NOT count toward the 39 planted issues
and 97 graded labels of the release gate. Every existing fingerprint, effort label, clean control and suite threshold
SHALL stay as it is.

#### Scenario: A PHP suite misses an issue

- **WHEN** the PHP Performance suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The PHP fixtures are read with no network

- **WHEN** a PHP suite runs
- **THEN** any request to GitHub, Packagist or another registry is refused
- **AND** the PHP Tech Stack fixture supplies its release evidence from its own file

#### Scenario: The incremental pair crosses a facade

- **WHEN** the fixture's predecessor differs only in a class that a controller calls through an application facade
- **THEN** the incremental read selects the changed class, the facade and the controller
- **AND** the pair keeps every planted issue and graded label of the full read

#### Scenario: Security and Quality are not graded

- **WHEN** the fixture's Security and Quality candidates are checked
- **THEN** the unpaid static check verifies them and no paid suite grades them

### Requirement: The recipe marketplace fixture checks static evidence before grading findings

The evaluation SHALL check the static candidates of the `recipe-marketplace` fixture for Performance, Security and
Quality with no model call, before any paid PHP suite runs. A failed check SHALL stop the run before a paid call.

#### Scenario: Planted operations

- **WHEN** the source reader runs on `recipe-marketplace`
- **THEN** verify a lazy Eloquent relation inside a PHP loop, inside a Blade loop and inside an API resource that
  receives a list, a loop that runs a query one method down, a read of all rows, an outgoing request in a controller
  and a pool of requests with no limit
- **AND** require the expected subject, check, path and line for each

#### Scenario: PHP look-alikes

- **WHEN** the fixture reads a relation that the query already loaded, reads one in an API resource through
  `whenLoaded`, pages a query, sends a request from a queued job or limits a pool with `concurrency`
- **THEN** those controls receive no corresponding candidate or finding

#### Scenario: A namespace folder below an excluded folder name

- **WHEN** a planted issue sits in a folder such as `app/Evaluation`
- **THEN** the file is selected and its candidate is verified

#### Scenario: A report at the query of a planted loop

- **WHEN** a model reports a lazy relation at the query that leaves it out, and the planted label lists that query
- **THEN** the report counts as the label's issue
- **AND** a second report of the same issue counts as an unlabelled finding

#### Scenario: Security and Quality candidates

- **WHEN** the same check reads the fixture as Security and as Quality
- **THEN** each planted Security operation and each structure lead has its candidate and each literal control has none

### Requirement: PHP Tech Stack has an independent fixture

A frozen PHP fixture SHALL exercise the production finder, release evidence, usage verification, ranking and Fix
Prompts without live repository or registry requests. It SHALL hold a `composer.json` and a `composer.lock` with
autoload rules. Its score SHALL remain separate from all existing totals.

#### Scenario: Verified PHP actions and exclusions

- **WHEN** the fixture contains one adoption, one replacement of an abandoned package and one review alongside a clean
  package, a package whose use no autoload rule binds and a release that needs a newer PHP
- **THEN** require all three actions with their expected evidence, workspace, order and prompt shape and zero
  unsupported actions
- **AND** a missing action fails the PHP suite even if every existing suite passes

#### Scenario: A changed fixture

- **WHEN** the fixture file's digest differs from the pinned one
- **THEN** the suite refuses to run before a paid call

### Requirement: The PHP release plan runs its own suites first

The release runner SHALL hold a PHP plan beside the Python, Rust and JVM plans. The PHP plan SHALL run the PHP suites
first and then the suites of the Python plan in their order. It SHALL follow the estimate, limit, stop and resume rules
of the JVM plan. A stopped run SHALL never be reported as passing.

#### Scenario: PHP suites have priority

- **WHEN** the PHP plan is priced
- **THEN** it lists the fixture's full read, the PHP Tech Stack fixture and the incremental pair before every suite of
  the Python plan
- **AND** the other plans keep the order they had, and no plan names a suite twice

#### Scenario: A suite does not fit

- **WHEN** the spend record's total with holds, plus the next suite's estimate, plus room for one more hold would reach
  the limit
- **THEN** the run stops before that suite and the spend record holds no refused reservation
- **AND** it keeps every completed result and prints each unrun suite, its estimate and the limit that would finish
  the run

#### Scenario: A stopped run

- **WHEN** the limit stops the run after the PHP suites pass
- **THEN** the result marks the gate as not met and lists the suites that did not run
- **AND** no summary, badge or hand-off presents the run as passing
