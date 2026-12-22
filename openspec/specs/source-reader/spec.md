# source-reader Specification

## Purpose
Read an Inspection's source as syntax in one isolated process, so every inspection kind gets the same repository map,
static check candidates and package call sites without running repository code.

## Requirements

### Requirement: The source reader runs as one binary in its own process

The source reader SHALL be one binary that a reader child process starts once for each read. It SHALL read files as
data. It SHALL never execute, import or install repository content, write a repository file to a disk or open a
network connection.

#### Scenario: A repository with an install script

- **WHEN** a selection holds a `package.json` with a `postinstall` script and a Go file with an `init` function
- **THEN** the source reader parses both as text and runs neither

#### Scenario: The snapshot arrives through a pipe

- **WHEN** a read starts in production
- **THEN** the files reach the source reader through an inherited pipe
- **AND** no file of the repository is written under any temporary folder

### Requirement: One request and one result follow a shared contract

The source reader SHALL take one JSON request with the snapshot location, the selected paths, the inspection kind,
the rules version and its limits. It SHALL write one JSON result with the map entries, the static check candidates,
the package call sites, the manifest facts and the unread paths. One contract SHALL define both for the binary and
its caller.

#### Scenario: The binary's real output passes the contract

- **WHEN** the built binary reads a fixture
- **THEN** its output parses under the shared contract with no unknown and no missing field

#### Scenario: A request names another rules version

- **WHEN** the request's rules version differs from the binary's
- **THEN** the binary reads nothing and exits with an error that names both versions
- **AND** the caller does not split the batch or record a file as unread

#### Scenario: An invalid request

- **WHEN** the request names no inspection kind
- **THEN** the binary reads nothing and exits with an error

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go and Python SHALL have full support. The map SHALL include named symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside shared checks. Other inspectable languages SHALL retain read-only support with their existing declarations, imports and signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker and a Ruby script
- **THEN** TypeScript, Go and Python get ranged symbols and resolved imports
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through the last body line
- **AND** nested functions retain their own names, containers and ranges

### Requirement: The map names each symbol's kind and line range

For a fully supported language the map SHALL list each declared symbol with its name, its kind, the symbol that
contains it and the lines it spans, from its first leading comment or decorator line through its closing line.

#### Scenario: A method inside a class

- **WHEN** `OrderService.listOrders` spans lines 38 to 64 below a doc comment on lines 35 to 37
- **THEN** the map lists `listOrders` as a method of `OrderService` from line 35 to line 64

#### Scenario: A Go method

- **WHEN** a Go file declares `func (store *Store) Find` on a receiver
- **THEN** the map lists `Find` as an exported method of `Store`

### Requirement: Imports resolve for each ecosystem

Imports SHALL resolve from selected files alone. Support relative paths, JavaScript workspaces and TypeScript paths, Go modules and workspaces, and Python packages, source roots and statically declared layouts. No repository-specific package names SHALL be built in.

#### Scenario: A workspace package

- **WHEN** `apps/api` imports `@acme/contracts` and `packages/contracts/package.json` holds that name
- **THEN** the import resolves to that package's entry file

#### Scenario: A path alias

- **WHEN** a `tsconfig.json` maps `@/*` to `src/*` and a file imports `@/orders/store`
- **THEN** the import resolves to `src/orders/store.ts`

#### Scenario: A Go workspace

- **WHEN** `go.work` uses `./api` and `./shared`, and a file in `api` imports the `store` package of the `shared` module
- **THEN** the import resolves to the files in `shared/store` that declare the names the importer uses

#### Scenario: A package outside the selection

- **WHEN** a file imports `hono` and its `package.json` declares `hono`
- **THEN** the map records a resolved package and no unresolved import

#### Scenario: Python package exports across batches

- **GIVEN** a selected project under `src/` whose `stock/__init__.py` exposes `fetch` from `.store` as `load`
- **WHEN** another file calls that alias and the files land in separate reader batches
- **THEN** the map keeps the import of the package entry, its reference to the defining module and the call at its source line
- **AND** the same bindings resolve in one batch

#### Scenario: Explicit Python layout

- **WHEN** a project declares its package under `lib/` and a sibling project exports the same module name
- **THEN** relative and absolute imports use the owning project and its declared roots
- **AND** an ambiguous or missing target stays unresolved without reading unselected files

### Requirement: The map records calls and callers

The map SHALL list the calls a file makes to imported symbols of other selected files and SHALL list for each file
the files that import it.

#### Scenario: A call into another file

- **WHEN** `service.ts` calls `findOrders`, imported from `store.ts`, on line 51
- **THEN** the entry for `service.ts` lists that call with its line
- **AND** the entry for `store.ts` lists `service.ts` as a caller

### Requirement: Static checks are rules with a recorded version

Each static check SHALL be a rule for one language and inspection kind, or a text rule for every file, under the
check name it had before the source reader. The rules SHALL have one version, and each read SHALL record it with the
evidence policy.

#### Scenario: A rule changes without a new version

- **WHEN** a rule file changes and the rules version does not
- **THEN** the crate's tests fail

#### Scenario: The rules version changes

- **WHEN** the rules version changes while the commit and module paths stay the same
- **THEN** a confirmation signed under the earlier version is refused before spend
- **AND** a running Inspection continues under its pinned policy

#### Scenario: A check on a file without a grammar

- **WHEN** a Ruby file runs a query inside a loop
- **THEN** the `loopQuery` text rule supplies a candidate with the file's path and line

### Requirement: Go has rules for every inspection kind

Go SHALL have syntax rules for the Performance, Quality and Security static checks that apply to it, and its package
call sites SHALL feed Tech Stack.

#### Scenario: A query in a loop

- **WHEN** a Go `for` statement calls `QueryContext` on a database handle
- **THEN** the read supplies a `loopQuery` candidate at that line

#### Scenario: A long function

- **WHEN** a Go function spans 120 lines
- **THEN** the read supplies a `functionStructure` candidate at its first line

#### Scenario: A command built from input

- **WHEN** one Go call passes a request value to `exec.Command` and another passes only string literals
- **THEN** the read supplies a `shellCommand` candidate for the first call alone

### Requirement: The source reader stops at its time and memory limits

The source reader SHALL stop itself at 90% of the reader child's limits of 90 seconds and 768 MiB of resident memory,
so that it stops before the reader child does. The reader that started it SHALL tell a time limit, a memory limit and a
crash apart. It SHALL read no more result text than the read's output budget: the larger of 16 MiB and the selection's
text, shared by every batch of one read.

#### Scenario: The time limit

- **WHEN** a read passes its time limit
- **THEN** the source reader exits and the caller records a time limit

#### Scenario: The memory limit

- **WHEN** the source reader's resident memory passes its limit
- **THEN** the source reader exits and the caller records a memory limit

#### Scenario: A crash

- **WHEN** the source reader ends on a signal
- **THEN** the caller records a killed reader

#### Scenario: A result larger than its budget

- **WHEN** the source reader's output passes what remains of the read's output budget
- **THEN** the caller stops reading it and records a limit

#### Scenario: A batch split after it passed the budget

- **WHEN** a batch passes what remains of the output budget and is split
- **THEN** its halves start from what remained before it, because only a batch that reads in full counts against the
  budget

### Requirement: A file the source reader cannot read is isolated

A crash or a limit SHALL split the failing batch down to one file, record that file as unread and read the rest of the
snapshot. The Inspection SHALL report what was found and mark the read partial. Every read of an Inspection that records
its gaps SHALL split, on every attempt. An estimate SHALL make one read and fall back to the default quote, and an
Inspection on the older workflow, which records no gap, SHALL make one read that stops on a failure. A read of the whole
selection that ends on a time limit or a killed child SHALL be read once more before it is split. A memory limit or a
crash SHALL split at once. A source reader that fails on a one-line check file SHALL not split the selection.

#### Scenario: One file crashes the source reader

- **WHEN** one file of 2,000 ends the source reader on every attempt
- **THEN** the other 1,999 files are mapped and checked
- **AND** the report lists the unread file among the files that the reader could not read

#### Scenario: A hostile file

- **WHEN** a malformed file passes the parse deadline for one file
- **THEN** the source reader records it as unread and continues the same run

#### Scenario: Manifests that fail every batch

- **WHEN** the resolver manifests, which every batch streams, fail the source reader together
- **THEN** the manifests are recorded as unread and the other files are read without them

#### Scenario: A repository over the memory limit in one batch

- **WHEN** a whole selection ends the source reader at its memory limit and each half finishes
- **THEN** the two halves are joined into one map with imports resolved across both

#### Scenario: A Go name that another batch declares

- **WHEN** a Go file is read in one batch and a name it uses through an import is declared in a file of another batch
- **THEN** its reference and its call name the first file of the imported package's folder
- **AND** a name of the file's own package that the other batch declares gets no reference

#### Scenario: A first attempt with a file that breaks the reader

- **WHEN** the first attempt of an Inspection reads a selection that holds one file that crashes the source reader
- **THEN** every other file is mapped
- **AND** the Inspection records that file in a reader gap with its path

#### Scenario: A limit that passes on the second read

- **WHEN** the whole selection ends the source reader at its time limit once and reads in full the second time
- **THEN** the read is the second read, with no split and no unread file

#### Scenario: A limit on every read of the whole selection

- **WHEN** the whole selection passes the time limit on both reads, or passes the memory limit once
- **THEN** the selection is split, and only the files that fail alone are recorded as unread

#### Scenario: A source reader that crashes on every run

- **WHEN** the source reader crashes on the whole selection and on each of three tries of a one-line check file
- **THEN** the selection is not split
- **AND** the read is a degraded read after four runs of the source reader

#### Scenario: A source reader that leaves the check file unread

- **WHEN** the source reader fails on the whole selection and returns the one-line check file unread
- **THEN** the selection is not split
- **AND** the read is a degraded read

### Requirement: Recorded results guard the TypeScript and JavaScript checks

The crate's tests SHALL compare the candidates and package call sites on every eval fixture with results recorded
from the earlier reader. A difference SHALL fail until it is recorded with its reason. The crate SHALL keep a fixture
of its own with recorded `functionStructure` candidates because no eval fixture holds a Code Quality candidate.

#### Scenario: A rule edit changes a candidate

- **WHEN** a rule edit moves a `blockingRequest` candidate on an eval fixture to another line
- **THEN** the test fails and names the fixture, the check and both lines

#### Scenario: A rule edit drops a Code Quality candidate

- **WHEN** a rule edit raises the line limit of `functionStructure` past the long function of the crate's fixture
- **THEN** the test fails and names the fixture and the candidate that is gone

### Requirement: Package call sites and manifest lines come from the source reader

For Code Quality and Tech Stack the source reader SHALL return each imported package use with file, line, bound name and API, plus dependency lines from npm, Go and Python declarations. A shadowed name SHALL NOT count. Performance and Security SHALL return neither package uses nor dependency rows.

#### Scenario: A renamed import

- **WHEN** a file imports `fetch as request` from a package and calls `request` twice
- **THEN** the result holds exactly those two call sites under the name `request`

#### Scenario: A shadowed name

- **WHEN** a function declares its own `request` and calls it
- **THEN** that call is no call site of the package

#### Scenario: A Go selector

- **WHEN** a Go file imports `github.com/go-chi/chi/v5` and calls `chi.NewRouter()`
- **THEN** the result holds a call site of that module with the api `NewRouter`

#### Scenario: Renamed distribution import

- **WHEN** a Python file uses an aliased package callable and later shadows the alias in a function
- **THEN** only the bound use counts, with its line, enclosing symbol and API
- **AND** a local module of the same name never becomes a registry call site

### Requirement: A source reader that cannot run gives a degraded read

A source reader that is missing, rejects its request or fails its setup check SHALL be tried twice more. If it still
cannot run, the read SHALL continue as a degraded read: a map of the selected paths with their hash, size and line
count and no symbols, imports or calls. A selection of which the reader can read no file SHALL give the same read.
The finding pass, the comparison, the rechecks and the fix guidance SHALL go on with the degraded read.

#### Scenario: A missing binary

- **WHEN** the source reader's binary is missing on every try
- **THEN** the read maps every selected path with no symbols, imports or calls
- **AND** the Inspection records one reader gap that names every selected path
- **AND** the static checks that read the map do not run, and the report says that the static checks did not finish
- **AND** Carl reads the files through the finding tools and the Inspection publishes its report card, findings, Fix
  Prompts, podcast episode, film and email

#### Scenario: A refused request

- **WHEN** the source reader rejects its request on every try
- **THEN** the Inspection continues as it does with a missing binary

#### Scenario: A reader that recovers

- **WHEN** the source reader cannot run on the first try and runs on the second
- **THEN** the read uses the second try's map and records no reader gap

#### Scenario: Areas the degraded read cannot rule out

- **WHEN** a Performance read is degraded
- **THEN** no area is graded as having no evidence because the map has no calls, queries or candidates

### Requirement: Every degraded read is recorded on its Inspection

A degraded read of the snapshot for the comparison, the rechecks or the fix guidance SHALL record a reader gap on its
Inspection that names the snapshot's files, as a degraded plan read does. Sentry SHALL receive the reader's failure
once for each Inspection, from the first read that degrades, whether that is the plan read or a read of the snapshot.
A gap recorded after the comparison has written the findings SHALL leave the Inspection's gaps unchanged.

#### Scenario: One report for each Inspection

- **WHEN** a degraded read happens on several attempts of one Inspection, and again in its reads of the snapshot
- **THEN** Sentry receives one report for that Inspection, with no file path or file text

#### Scenario: The comparison, the rechecks and the guidance with a missing binary

- **WHEN** the comparison, the rechecks or the fix guidance reads the snapshot and the binary is missing
- **THEN** it reads the degraded map and finishes, with no error
- **AND** the Inspection records a reader gap that names the snapshot's files

#### Scenario: A comparison retry after the findings are written

- **WHEN** the comparison has written the findings, and a retry of it reads the snapshot with a missing binary
- **THEN** the Inspection's gaps stay as the written report counted them

### Requirement: Files read as lines stay in scope

A file of a language that the source reader reads as lines SHALL have an entry in the map and SHALL never count as
unread. Carl SHALL read it, and the rules that apply to every language SHALL run on it.

#### Scenario: A mixed TypeScript, Go and Rust repository

- **WHEN** a selection holds TypeScript, Go and Rust files
- **THEN** the Rust files are mapped with their language, hash, size and line count
- **AND** no file is unread and no reader gap is recorded
- **AND** a rule for every language that matches a Rust file gives a candidate for it

### Requirement: Python checks use existing names

The reader SHALL supply Python candidates with their existing check names, subjects, paths and lines. It SHALL distinguish executable syntax from strings and comments. A candidate alone SHALL NOT establish a finding.

#### Scenario: Database work

- **WHEN** a Django or SQLAlchemy loop evaluates a query per item or loads a related object lazily
- **THEN** the database subject receives `loopQuery` at the operation
- **AND** materializing a collection without a limit yields `unboundedRead`, while a paged or single-result read does not

#### Scenario: Async handlers and fan-out

- **WHEN** an async handler calls synchronous HTTP or reads a local file directly, and another coroutine gathers work over an unbounded input
- **THEN** the handler yields `blockingRequest` and the gather yields `unboundedRead` under Concurrency and jobs
- **AND** an async client, an offloaded read and a bounded batch stay clear

#### Scenario: Model and worker bindings

- **WHEN** aliased OpenAI, Anthropic, LiteLLM and LangChain clients are called and Celery, RQ and Temporal workers or tasks are registered
- **THEN** the reader supplies `modelCall` and `workerQueue` at the respective uses
- **AND** unrelated methods sharing a name supply neither candidate

#### Scenario: Quality and Security

- **WHEN** a Python function crosses the existing structure thresholds and a request value reaches a sensitive operation
- **THEN** Quality reports `functionStructure` and Security identifies the operation with the applicable existing check
- **AND** fixed literal controls stay clear and secret evidence stays redacted

### Requirement: A worker registration includes its shared dispatch evidence

The reader SHALL retain the `workerQueue` check name and record both handlers, the explicit hours argument and shared concurrency when the syntax establishes them. Preserve the neighbor byte allowance.

#### Scenario: A changed queue monitor selects an adjacent registration

- **WHEN** the worker fixture is read in full and then through the incremental selection
- **THEN** the shared dispatch at `src/jobs.js:3` in `startJobs` and the archive registration at line 6 are candidates in both reads
- **AND** the finder still verifies whether the shared work can delay interactive jobs
