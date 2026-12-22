## MODIFIED Requirements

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

## ADDED Requirements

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
