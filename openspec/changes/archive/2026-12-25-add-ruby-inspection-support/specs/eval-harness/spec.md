# Spec Delta

## ADDED Requirements

### Requirement: Ruby fixtures are scored apart from the release gate

The finding evaluation SHALL score one Rails fixture repository for Performance, in a full read and in an incremental
pair, and one Ruby Tech Stack fixture as suites of their own. Their labels SHALL NOT count toward the 39 planted issues
and 97 graded labels of the release gate. Every existing fingerprint, effort label, clean control and suite threshold
SHALL stay as it is.

#### Scenario: A Ruby suite misses an issue

- **WHEN** the Ruby Performance suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The Ruby fixtures are read with no network

- **WHEN** a Ruby suite runs
- **THEN** any request to GitHub, RubyGems.org or another registry is refused
- **AND** the Ruby Tech Stack fixture supplies its release evidence from its own file

#### Scenario: The incremental pair crosses a mixin

- **WHEN** the fixture's predecessor differs only in a concern whose method a controller calls on a model
- **THEN** the incremental read selects the changed concern, the model that includes it and the controller, which no
  `require` links
- **AND** the pair keeps every planted issue and graded label of the full read

#### Scenario: Security and Quality are not graded

- **WHEN** the fixture's Security and Quality candidates are checked
- **THEN** the unpaid static check verifies them and no paid suite grades them

### Requirement: The bike rental fixture checks static evidence before grading findings

The evaluation SHALL check the static candidates of the `bike-rental` fixture for Performance, Security and Quality with
no model call, before any paid Ruby suite runs. A failed check SHALL stop the run before a paid call. The fixture SHALL
be a Rails application that starts.

#### Scenario: Planted operations

- **WHEN** the source reader runs on `bike-rental`
- **THEN** verify a lazy ActiveRecord relation inside a Ruby block, inside an ERB loop and inside a serializer that
  receives a list, a `count` of a loaded relation in a loop, a loop that runs a query one method down, a read of all
  rows, a web request in a controller and threads with no limit
- **AND** require the expected subject, check, path and line for each

#### Scenario: Ruby look-alikes

- **WHEN** the fixture reads a relation that `includes` loaded, calls `size` on a loaded relation, pages a query, walks
  rows with `find_each`, sends a request from a job or starts threads for a list that the code writes itself
- **THEN** those controls receive no corresponding candidate or finding

#### Scenario: A namespace folder below an excluded folder name

- **WHEN** a planted issue sits in a folder such as `app/services/vendor`
- **THEN** the file is selected and its candidate is verified

#### Scenario: Security and Quality candidates

- **WHEN** the same check reads the fixture as Security and as Quality
- **THEN** each planted Security operation and each structure lead has its candidate and each literal control has none

### Requirement: Ruby Tech Stack has an independent fixture

A frozen Ruby fixture SHALL exercise the production finder, release evidence, usage verification, ranking and Fix
Prompts without live repository or registry requests. It SHALL hold a `Gemfile` and a `Gemfile.lock` with checksums. Its
score SHALL remain separate from all existing totals.

#### Scenario: Verified Ruby actions and exclusions

- **WHEN** the fixture contains one adoption and one review alongside a clean gem, a gem whose use nothing binds and a
  release that needs a newer Ruby
- **THEN** require both actions with their expected evidence, workspace, order and prompt shape and zero unsupported
  actions
- **AND** a missing action fails the Ruby suite even if every existing suite passes

#### Scenario: A changed fixture

- **WHEN** the fixture file's digest differs from the pinned one
- **THEN** the suite refuses to run before a paid call

### Requirement: The Ruby release plan runs its own suites first

The release runner SHALL hold a Ruby plan beside the other plans. The Ruby plan SHALL run the Ruby suites first and then
the suites of the Python plan in their order. It SHALL follow the estimate, limit, stop and resume rules of the PHP
plan. A stopped run SHALL never be reported as passing.

#### Scenario: Ruby suites have priority

- **WHEN** the Ruby plan is priced
- **THEN** it lists the fixture's full read, the Ruby Tech Stack fixture and the incremental pair before every suite of
  the Python plan
- **AND** the other plans keep the order they had, and no plan names a suite twice

#### Scenario: A suite does not fit

- **WHEN** the spend record's total with holds, plus the next suite's estimate, plus room for one more hold would reach
  the limit
- **THEN** the run stops before that suite and the spend record holds no refused reservation
- **AND** it keeps every completed result and prints each unrun suite, its estimate and the limit that would finish
  the run

#### Scenario: A stopped run

- **WHEN** the limit stops the run after the Ruby suites pass
- **THEN** the result marks the gate as not met and lists the suites that did not run
- **AND** no summary, badge or hand-off presents the run as passing
