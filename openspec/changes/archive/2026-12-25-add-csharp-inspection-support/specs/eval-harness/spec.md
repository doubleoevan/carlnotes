# Spec Delta

## ADDED Requirements

### Requirement: C# fixtures are scored apart from the release gate

The finding evaluation SHALL score one fixture repository with an ASP.NET Core project and a domain project for
Performance, in a full read and in an incremental pair, and one .NET Tech Stack fixture as suites of their own. Their
labels SHALL NOT count toward the 39 planted issues and 97 graded labels of the release gate. Every existing
fingerprint, effort label, clean control and suite threshold SHALL stay as it is.

#### Scenario: A C# suite misses an issue

- **WHEN** the C# Performance suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The .NET fixtures are read with no network

- **WHEN** a C# suite runs
- **THEN** any request to GitHub, NuGet or another registry is refused
- **AND** the .NET Tech Stack fixture supplies its release evidence from its own file

#### Scenario: The incremental pair crosses the two projects

- **WHEN** the fixture's predecessor differs only in a class of the domain project that an unchanged file of the API
  project calls
- **THEN** the incremental read selects the changed class and its caller
- **AND** the pair keeps every planted issue and graded label of the full read

#### Scenario: Security and Quality are not graded

- **WHEN** the fixture's Security and Quality candidates are checked
- **THEN** the unpaid static check verifies them and no paid suite grades them

### Requirement: The clinic scheduling fixture checks static evidence before grading findings

The evaluation SHALL check the fixture's static candidates for Performance, Security and Quality with no model call,
before any paid C# suite runs. A failed check SHALL stop the run before a paid call.

#### Scenario: Planted operations

- **WHEN** the source reader runs on `clinic-scheduling`
- **THEN** verify a lazy navigation read and a query inside a loop, a query with no limit, a blocking call in a request,
  a client created for each request, a fan-out with no limit, a model call and a worker registration
- **AND** require the expected subject, check, path and line for each

#### Scenario: Look-alikes

- **WHEN** the fixture includes a navigation in its query, pages a query, blocks in startup code, takes its client from
  a factory or fans out behind a `SemaphoreSlim`
- **THEN** those controls receive no corresponding candidate or finding

#### Scenario: Names that only the project resolves

- **WHEN** a planted issue depends on a `global using`, on an implicit using, on a second part of a partial type or on a
  project reference
- **THEN** its candidate is verified

#### Scenario: Security and Quality candidates

- **WHEN** the same check reads the fixture as Security and as Quality
- **THEN** each planted Security operation and each structure lead has its candidate and each constant control has none

### Requirement: .NET Tech Stack has an independent fixture

A frozen .NET fixture SHALL exercise the production finder, release evidence, usage verification, ranking and Fix
Prompts without live repository or registry requests. It SHALL hold a project with its own versions, a project with
central versions and a lockfile. Its score SHALL remain separate from all existing totals.

#### Scenario: Verified .NET actions and exclusions

- **WHEN** the fixture contains one adoption, one replacement and one review alongside a clean package, a package whose
  use the table cannot bind and a release that needs a newer framework
- **THEN** require all three actions with their expected evidence, workspace, order and prompt shape and zero
  unsupported actions
- **AND** a missing action fails the .NET suite even if every existing suite passes

#### Scenario: A changed .NET fixture

- **WHEN** the fixture file's digest differs from the pinned one
- **THEN** the suite refuses to run before a paid call

### Requirement: The C# release plan runs its own suites first

The release runner SHALL hold a C# plan beside the other languages' plans, under the runner's existing rules for prices,
holds and the $60 limit. The C# plan SHALL run the C# suites first and then the suites of the Python plan in their
order. A stopped run SHALL never be reported as passing.

#### Scenario: C# suites have priority

- **WHEN** the C# plan is priced
- **THEN** it lists the fixture's full read, the .NET Tech Stack fixture and the incremental pair before every suite of
  the Python plan
- **AND** the other plans keep the order they had, and no plan names a suite twice

#### Scenario: The limit stops the C# plan

- **WHEN** the limit stops the run after the C# suites pass
- **THEN** the result marks the gate as not met and lists each suite that did not run with its estimated cost
- **AND** no summary, badge or hand-off presents the run as passing

#### Scenario: C# support changes no existing suite

- **WHEN** the requests of every existing suite are recorded before and after C# support
- **THEN** they are the same byte for byte, and none of these suites needs another paid run
