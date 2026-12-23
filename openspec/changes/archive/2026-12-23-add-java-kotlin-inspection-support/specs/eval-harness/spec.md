# Spec Delta

## ADDED Requirements

### Requirement: Java and Kotlin fixtures are scored apart from the release gate

The finding evaluation SHALL score one fixture repository with a Java module and a Kotlin module for Performance, in
a full read and in an incremental pair, and one JVM Tech Stack fixture as suites of their own. Their labels SHALL NOT
count toward the 39 planted issues and 97 graded labels of the release gate. Every existing fingerprint, effort
label, clean control and suite threshold SHALL stay as it is.

#### Scenario: A JVM suite misses an issue

- **WHEN** the Java and Kotlin Performance suite misses one planted issue
- **THEN** that suite fails and the result file shows its counts
- **AND** the release gate still counts 39 planted issues and 97 graded labels from the original suites

#### Scenario: The JVM fixtures are read with no network

- **WHEN** a JVM suite runs
- **THEN** any request to GitHub, Maven Central or another registry is refused
- **AND** the JVM Tech Stack fixture supplies its release evidence from its own file

#### Scenario: The incremental pair crosses the two modules

- **WHEN** the fixture's predecessor differs only in a Java class that a Kotlin file of the other module calls
- **THEN** the incremental read selects the changed class and its Kotlin caller
- **AND** the pair keeps every planted issue and graded label of the full read

#### Scenario: Security and Quality are not graded

- **WHEN** the fixture's Security and Quality candidates are checked
- **THEN** the unpaid static check verifies them and no paid suite grades them

### Requirement: The order fulfillment fixture checks static evidence before grading findings

The evaluation SHALL check the fixture's static candidates for Performance, Security and Quality with no model call,
before any paid JVM suite runs. A failed check SHALL stop the run before a paid call.

#### Scenario: Planted operations in both languages

- **WHEN** the source reader runs on `order-fulfillment`
- **THEN** verify in Java and in Kotlin a lazy relation read inside a loop, a repository read with no bound, a
  blocking call in a reactive or coroutine function and a fan-out over input with no limit
- **AND** require the expected subject, check, path and line for each

#### Scenario: JVM look-alikes

- **WHEN** the fixture reads a relation that the query already fetched, pages a repository read, blocks inside
  `withContext(Dispatchers.IO)` or fans out behind a `Semaphore`
- **THEN** those controls receive no corresponding candidate or finding

#### Scenario: A package below an excluded folder name

- **WHEN** the fixture's `adapter/out/persistence` package holds a planted issue
- **THEN** the file is selected and its candidate is verified

#### Scenario: Security and Quality candidates

- **WHEN** the same check reads the fixture as Security and as Quality
- **THEN** each planted Security operation and each structure lead has its candidate and each literal control has
  none

### Requirement: JVM Tech Stack has an independent fixture

A frozen JVM fixture SHALL exercise the production finder, release evidence, usage verification, ranking and Fix
Prompts without live repository or registry requests. It SHALL hold a Maven module, a Gradle project and a version
catalog. Its score SHALL remain separate from all existing totals.

#### Scenario: Verified JVM actions and exclusions

- **WHEN** the fixture contains one adoption, one replacement and one review alongside a clean package, a package
  whose use the table cannot bind and a release that needs a newer Java
- **THEN** require all three actions with their expected evidence, workspace, order and prompt shape and zero
  unsupported actions
- **AND** a missing action fails the JVM suite even if every existing suite passes

#### Scenario: A changed fixture

- **WHEN** the fixture file's digest differs from the pinned one
- **THEN** the suite refuses to run before a paid call

### Requirement: The JVM release plan orders its suites and stops before a refusal

The release runner SHALL hold a JVM plan beside the Python and the Rust plan. The JVM plan SHALL run the Java and
Kotlin suites first and then the suites of the Python plan in their order. Before each suite it SHALL estimate the
suite from the price history's recent settled charges and SHALL stop, with nothing refused, if the estimate and one
more hold would reach the limit. A stopped run SHALL never be reported as passing.

#### Scenario: Java and Kotlin suites have priority

- **WHEN** the JVM plan is priced
- **THEN** it lists the fixture's full read, the JVM Tech Stack fixture and the incremental pair before every suite
  of the Python plan
- **AND** the Python plan and the Rust plan keep the order they had, and no plan names a suite twice

#### Scenario: Recent prices

- **WHEN** the price history holds older charges and a later run that finished a suite
- **THEN** the suite's estimate uses that later run's charges
- **AND** the least price of each call is the mean of the most recent settled charges, not of the whole history

#### Scenario: A suite does not fit

- **WHEN** the spend record's total with holds, plus the next suite's estimate, plus room for one more hold would reach
  the limit
- **AND** the room is the largest hold that the spend record has admitted, and at least $5
- **THEN** the run stops before that suite and the spend record holds no refused reservation
- **AND** it keeps every completed result and prints each unrun suite, its estimate and the limit that would finish
  the run

#### Scenario: The limit is sixty dollars

- **WHEN** a run with no checkpoint starts with a limit other than $60
- **THEN** the runner exits before any paid call and names the setting

#### Scenario: A spend record that kept no holds

- **WHEN** the spend record has a charge from before it kept the size of each hold
- **THEN** the runner exits before any paid call and names the setting that takes a new file

#### Scenario: The owner resumes under a higher limit

- **WHEN** a stopped checkpoint records no refused reservation and the owner sets a limit between $60 and the spend
  record's $200 maximum
- **THEN** the runner resumes under that limit and runs only the unrun suites
- **AND** the runner never raises a limit itself

#### Scenario: A resume that was interrupted

- **WHEN** a resume under a higher limit ends before every suite is finished
- **THEN** a later resume can use the same limit again

#### Scenario: A refused checkpoint

- **WHEN** a checkpoint records a refused reservation
- **THEN** every later run on that spend record refuses to start, at any limit

#### Scenario: A stopped run

- **WHEN** the limit stops the run after the Java and Kotlin suites pass
- **THEN** the result marks the gate as not met and lists the suites that did not run
- **AND** no summary, badge or hand-off presents the run as passing
