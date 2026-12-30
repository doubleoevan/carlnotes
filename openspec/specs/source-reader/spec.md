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

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte, Ruby and Swift SHALL have full support. The map
SHALL include named symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside
shared checks. Other inspectable languages SHALL retain read-only support with their existing declarations, imports and
signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Scala script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through the
  last body line
- **AND** nested functions retain their own names, containers and ranges

#### Scenario: A Java service beside a Kotlin worker

- **WHEN** a selection holds a Java service, a Kotlin worker, a Kotlin script and a Scala script
- **THEN** the Java files, the Kotlin files and the Kotlin script are parsed as syntax, with ranged symbols and resolved
  imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Java or Kotlin file with a syntax error

- **WHEN** a Java file has an unclosed brace and a Kotlin file has an unfinished expression
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

#### Scenario: A PHP application beside a Ruby script

- **WHEN** a selection holds a Laravel application and a Ruby script
- **THEN** the PHP files and the Ruby script get ranged symbols, resolved imports and calls

#### Scenario: A PHP file with a syntax error

- **WHEN** one PHP file has an unclosed brace and another passes a named argument called `list:`, which PHP accepts and
  the grammar does not
- **THEN** both files are still mapped and checked
- **AND** the call that holds the `list:` argument keeps its class, its method and its line

#### Scenario: A C# service beside a Razor page

- **WHEN** a selection holds a C# API, an F# library and a `.cshtml` page
- **THEN** the C# files are parsed as syntax, with ranged symbols and resolved imports
- **AND** the F# library and the Razor page are read as text with shared checks alone

#### Scenario: A C# file with a syntax error

- **WHEN** a C# file has an unclosed brace, or splits an expression with `#if`
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Single-file components beside ordinary modules

- **WHEN** one selection contains `Card.vue`, `List.svelte`, `store.svelte.ts`, `state.svelte.js` and `notes.scala`
- **THEN** the first two get Vue and Svelte syntax support, including their templates
- **AND** the next two use the ordinary TypeScript and JavaScript readers and Scala keeps its line checks

#### Scenario: A Rails application beside a Scala script

- **WHEN** a selection holds a Rails application and a Scala script
- **THEN** the Ruby files get ranged symbols, resolved imports and calls
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Ruby file with a syntax error

- **WHEN** one Ruby file has a method with no `end` and another ends a method body with `render json:`, which Ruby
  accepts and the grammar does not
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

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

Imports SHALL resolve from selected files alone. Support relative paths, JavaScript workspaces and TypeScript paths,
Go modules and workspaces, Python packages, source roots and statically declared layouts, and Rust modules, editions,
Cargo workspaces and path dependencies. No repository-specific package names SHALL be built in.

#### Scenario: A workspace package

- **WHEN** `apps/api` imports `@acme/contracts` and `packages/contracts/package.json` holds that name
- **THEN** the import resolves to that package's entry file

#### Scenario: A path alias

- **WHEN** a `tsconfig.json` maps `@/*` to `src/*` and a file imports `@/orders/store`
- **THEN** the import resolves to `src/orders/store.ts`

#### Scenario: A Go workspace

- **WHEN** `go.work` uses `./api` and `./shared`, and a file in `api` imports the `store` package of the `shared`
  module
- **THEN** the import resolves to the files in `shared/store` that declare the names the importer uses

#### Scenario: A package outside the selection

- **WHEN** a file imports `hono` and its `package.json` declares `hono`
- **THEN** the map records a resolved package and no unresolved import

#### Scenario: Python package exports across batches

- **GIVEN** a selected project under `src/` whose `stock/__init__.py` exposes `fetch` from `.store` as `load`
- **WHEN** another file calls that alias and the files land in separate reader batches
- **THEN** the map keeps the import of the package entry, its reference to the defining module and the call at its
  source line
- **AND** the same bindings resolve in one batch

#### Scenario: Explicit Python layout

- **WHEN** a project declares its package under `lib/` and a sibling project exports the same module name
- **THEN** relative and absolute imports use the owning project and its declared roots
- **AND** an ambiguous or missing target stays unresolved without reading unselected files

#### Scenario: A Rust module tree

- **WHEN** `src/lib.rs` declares `mod orders;` and `mod billing;`, `src/orders.rs` declares `mod store;` and
  `src/billing/mod.rs` declares `mod invoices;`
- **THEN** `store` resolves to `src/orders/store.rs` and `invoices` resolves to `src/billing/invoices.rs`
- **AND** `src/orders/store.rs` resolves `use super::pricing::quote` and `use crate::clock::now` to the file of the
  deepest module that each path names
- **AND** no `mod` in `src/orders.rs` resolves to a file beside `src/orders.rs`

#### Scenario: An inline module and a path attribute

- **WHEN** `src/lib.rs` holds `mod platform { mod unix; }` and `#[path = "generated/routes.rs"] mod routes;`
- **THEN** `unix` resolves to `src/platform/unix.rs` and `routes` resolves to `src/generated/routes.rs`
- **AND** `#[cfg_attr(windows, path = "pipe.rs")] mod socket;` resolves to `src/pipe.rs`
- **AND** the children of `mod r#type;` resolve below `src/type/`

#### Scenario: A package's own library

- **WHEN** a package named `parcel-api` holds `src/lib.rs`, and `src/main.rs`, `src/bin/seed.rs`, `tests/api.rs`,
  `benches/load.rs` and `examples/quote.rs` each have `use parcel_api::routes::router`
- **THEN** each import resolves to the file of the library's `routes` module
- **AND** with `[lib] name = "papi"` the same files reach the library as `papi` and `parcel_api` resolves to nothing
- **AND** a path in a file of the library itself that starts with the library's own name starts at the library root

#### Scenario: A file's crate root

- **WHEN** a package holds `src/lib.rs`, `src/main.rs` and `src/bin/tool/main.rs`
- **THEN** `crate::config` in `src/store.rs` and in `src/main.rs` resolves to `src/config.rs`
- **AND** `crate::config` in `src/bin/tool/helpers.rs` resolves to `src/bin/tool/config.rs`
- **AND** in `tests/common/mod.rs`, which `tests/api.rs` and `tests/jobs.rs` both declare, a path to a module resolves
  from `tests/` and a path to an item of either root resolves to nothing

#### Scenario: A 2015 edition package

- **WHEN** a manifest names no edition, declares a dependency `store` and holds `src/store.rs`, and `src/api.rs` has
  `use store::fetch` and `::store::fetch()`
- **THEN** both paths resolve to `src/store.rs`, because a 2015 path starts at the crate root
- **AND** in a 2021 package the same `use` with no local `store` names the dependency, and so does `::store`
- **AND** a member that inherits `edition` from `[workspace.package]` uses the workspace's edition

#### Scenario: A Cargo path dependency

- **WHEN** `crates/api/Cargo.toml` declares `parcel-store = { path = "../store" }`, the manifest in `crates/store`
  sets `[lib] name = "store"` and a file in `api` has `use store::fetch_parcel`
- **THEN** the import resolves to the library root of `crates/store`
- **AND** with `db = { path = "../store", package = "parcel-store" }` the code name is `db`
- **AND** a dependency with no path inside the selection is a resolved package

#### Scenario: A dependency inherited from the workspace root

- **WHEN** the workspace root declares `store = { path = "crates/store" }` under `[workspace.dependencies]` and a
  member declares `store = { workspace = true }`
- **THEN** `use store::fetch_parcel` in the member resolves to the library root of `crates/store`
- **AND** the path is read relative to the workspace root

#### Scenario: A Rust import that resolves to nothing

- **WHEN** a `use` names a crate that the file's manifest does not declare and that is no module of the file's crate
- **THEN** the map lists the import as unresolved
- **AND** `std`, `core`, `alloc`, the standard prelude and the primitive types are neither imports nor unresolved

#### Scenario: Rust files in separate batches

- **WHEN** a facade and the handler that imports it land in separate reader batches
- **THEN** each batch holds every selected `Cargo.toml`, and the handler's import resolves to the facade as it would in
  one batch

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

- **WHEN** a Scala file runs a query inside a loop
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
crash apart. It SHALL read no more result text than the read's output budget: the larger of 16 MiB and four times the
selection's text, never more than 345,000,000 bytes. Every batch of one read shares the budget.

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

#### Scenario: Many short files

- **WHEN** a selection of 20,000,000 bytes holds short Ruby files whose result text is longer than their source
- **THEN** the read has a budget of 80,000,000 bytes
- **AND** a selection of 300,000,000 bytes has a budget of 345,000,000 bytes

### Requirement: A file the source reader cannot read is isolated

A crash or limit SHALL split the failing batch down to one file, record that file as unread and read the rest of the snapshot. The Inspection SHALL report what was found and mark the read partial. Every attempt of an Inspection that records gaps SHALL split on failure.

#### Scenario: Retry before splitting

- **WHEN** a read of the whole selection reaches its time limit or its child is killed
- **THEN** retry once before splitting
- **AND** split immediately for a memory limit or crash

#### Scenario: An estimate fails

- **WHEN** an estimate fails on its one read
- **THEN** fall back to the default quote

#### Scenario: Run the older workflow

- **WHEN** an Inspection uses the older workflow that records no gap
- **THEN** make one read and stop on failure

#### Scenario: The reader fails its own check

- **WHEN** the reader fails on a one-line check file
- **THEN** do not split the selection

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

For Code Quality and Tech Stack the source reader SHALL return each imported package use with file, line, bound name
and API, plus dependency lines from npm, Go, Python and Cargo declarations. A shadowed name SHALL NOT count. In a
Code Quality read a Python or a Rust file SHALL return the first use of each package API and no later use of the
same API. Performance and Security SHALL return neither package uses nor dependency rows.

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

#### Scenario: A renamed Cargo dependency

- **WHEN** a manifest declares `http = { package = "reqwest", version = "0.12" }` on line 14 and a file calls
  `http::Client::new()`
- **THEN** the result holds a call site of `reqwest` under the name `http` and the dependency row of line 14
- **AND** a dependency declared as `serde-json` joins code that names `serde_json`

#### Scenario: A rename inherited from the workspace root

- **WHEN** the workspace root declares `http = { package = "reqwest", version = "0.12" }` under
  `[workspace.dependencies]`, a member declares `http = { workspace = true }` and a file of the member calls
  `http::Client::new()`
- **THEN** the result holds a call site of `reqwest` and the member's dependency row names `reqwest`
- **AND** no call site names the public crate `http`

#### Scenario: A crate with its own library name

- **WHEN** a manifest declares `md-5` and a file has `use md5::Md5`
- **THEN** the result holds no call site of `md-5` and lists the `use` as unresolved
- **AND** no rule joins two names because they look alike

#### Scenario: A crate declared in two tables

- **WHEN** a manifest declares `tokio` under `[dependencies]` and under `[dev-dependencies]`, or once for each of
  two targets
- **THEN** a use of `tokio` is a call site of `tokio`

#### Scenario: Two packages under one code name

- **WHEN** two declarations give one code name and name different packages or sources
- **THEN** a use of that name is a call site of neither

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

- **WHEN** a selection holds TypeScript, Go and Rust files beside Scala and Dart files
- **THEN** the Scala and Dart files are mapped with their language, hash, size and line count
- **AND** no file is unread and no reader gap is recorded
- **AND** a rule for every language that matches a Scala file gives a candidate for it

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

### Requirement: Rust checks use existing names

The reader SHALL supply Rust candidates under their existing check names. A Rust operation SHALL count only if its
path or its receiver is bound to the crate that the rule names. A query on a value of unknown type SHALL count only if
the file names that crate and the call passes only a connection or, for a driver, runs on one. The reader SHALL add no
check name for Rust. A candidate alone SHALL NOT establish a finding.

#### Scenario: Database work

- **WHEN** a `for` loop awaits an sqlx `fetch_one`, a diesel `first` or a sea-orm `one` for each item
- **THEN** the database subject receives `loopQuery` at the operation
- **AND** an sqlx `fetch_all` with no `LIMIT` in its query, a diesel `load` with no `limit` and a sea-orm `all` with
  no `limit` or paginator yield `unboundedRead`, while a limited or single-row read does not

#### Scenario: A driver's query on a pooled connection

- **WHEN** a file names `deadpool_postgres` and awaits `client.query(…)` for each item, on a `client` that its pool
  returned
- **THEN** the database subject receives `loopQuery`, and `unboundedRead` if the `SELECT` in its first argument has no
  `LIMIT`
- **AND** SQL text built by `format!` and passed to that call yields `rawQuery`
- **AND** the same call in a file that names no driver, or on a client of another declared crate, stays clear

#### Scenario: A value named after a connection

- **WHEN** a file names `sea_orm` and a loop runs `seen.insert(client_id)` on a set
- **THEN** the reader supplies no `loopQuery`, because the last word of the name is `id`
- **AND** `model.insert(&state.db_pool)` in the same loop yields `loopQuery`

#### Scenario: Many rows written to SQLite

- **WHEN** a loop executes one prepared `rusqlite` statement for each item
- **THEN** the reader supplies no `loopQuery`

#### Scenario: A query macro's SQL text

- **WHEN** a function awaits `sqlx::query_as!(Parcel, "SELECT * FROM parcels").fetch_all(&pool)`
- **THEN** the database subject receives `unboundedRead`, read from the string literal inside the macro
- **AND** the same macro with `LIMIT $1` in its text stays clear

#### Scenario: Async handlers and fan-out

- **WHEN** an `async fn` calls `std::fs::read_to_string` or a `reqwest::blocking` client, and another awaits
  `join_all` or spawns a task for each item of a collection with no proven bound
- **THEN** the first yields `blockingRequest` and the second yields `unboundedRead` under Concurrency and jobs
- **AND** a `tokio::fs` read, a call inside `spawn_blocking` and a `buffer_unordered` stream stay clear

#### Scenario: Sync code inside an async function

- **WHEN** an `async fn` passes a closure that reads a file to `std::thread::spawn` and declares a nested sync `fn`
  that reads a file
- **THEN** neither read yields `blockingRequest`

#### Scenario: Model and worker bindings

- **WHEN** a file calls a client bound to a model provider's crate and registers a worker, a job or a queue consumer
- **THEN** the reader supplies `modelCall` and `workerQueue` at the respective uses
- **AND** a method of the same name on a value bound to another crate supplies neither candidate

#### Scenario: Quality and Security

- **WHEN** a Rust function passes the existing structure thresholds and a changing value reaches a command, a query
  built as text, an HTML response, a file path or a request URL
- **THEN** Quality reports `functionStructure` and Security reports `shellCommand`, `rawQuery`, `rawHtml`,
  `fileSystemPath` or `requestUrl` at the operation
- **AND** a literal operand, a bound query parameter and an sqlx `query!` macro stay clear

#### Scenario: A value that later statements change

- **WHEN** a function starts with `let mut path = PathBuf::from("/data")`, adds a parameter with `path.push(name)`
  and reads the path
- **THEN** Security reports `fileSystemPath` at the read
- **AND** a query whose text takes a parameter through `push_str`, `+=` or `write!` yields `rawQuery`
- **AND** a program that an `if` picks from literals stays clear

#### Scenario: Dynamic code in Rust

- **WHEN** a changing value reaches an embedded script engine's evaluation or the path of a library loaded at run
  time
- **THEN** Security reports `dynamicCode` at the operation
- **AND** a literal script and a literal library path stay clear

### Requirement: Rust files have their own route, job and query lines

For a Rust file the map SHALL list each line that registers a route, a job or a query, by patterns written for Rust
and by what the file's names resolve to. A query SHALL be listed whether or not a check holds for it. A value read by
its name SHALL be no route.

#### Scenario: A value read with get

- **WHEN** a file has `row.get("id")`, `headers.get("user-agent")` and a client's `get("https://example.com/")`
- **THEN** the map lists none of the lines as a route

#### Scenario: The routes of each framework

- **WHEN** a file registers paths with axum's `route` and `nest`, actix's `resource` and `scope`, rocket's `mount`,
  poem's `at` or warp's `path`
- **THEN** the map lists each line as a route

#### Scenario: A query for one row

- **WHEN** a file awaits a diesel `first`, a sea-orm `one`, a `rusqlite` `query_row` or sqlx's `fetch_all` on
  `SELECT EXISTS (…)` outside a loop
- **THEN** the map lists each line as a query and the reader supplies no candidate

#### Scenario: A function over each row

- **WHEN** a file awaits sqlx's `fetch_all` on `SELECT count(*) OVER () FROM parcels`
- **THEN** the reader supplies an `unboundedRead` candidate, because the query returns every row

#### Scenario: A limit in a subquery

- **WHEN** a file awaits sqlx's `fetch_all` on
  `SELECT * FROM orders WHERE user_id = (SELECT id FROM users WHERE email = $1 LIMIT 1)`
- **THEN** the reader supplies an `unboundedRead` candidate, because the limit is on the users alone
- **AND** it supplies none for `SELECT * FROM (SELECT * FROM orders LIMIT 10) AS recent`

#### Scenario: A limit in a WITH clause

- **WHEN** a file awaits sqlx's `fetch_all` on
  `WITH page AS (SELECT id FROM orders LIMIT 10) SELECT orders.* FROM orders JOIN page USING (id)`
- **THEN** the reader supplies no candidate, because the query takes its rows from the page
- **AND** it supplies an `unboundedRead` candidate if the query never reads the page

#### Scenario: A union

- **WHEN** a file awaits sqlx's `fetch_all` on `(SELECT id FROM orders LIMIT 5) UNION ALL SELECT id FROM returns`
- **THEN** the reader supplies an `unboundedRead` candidate, because the second query has no limit
- **AND** it supplies none if a `LIMIT` follows the whole union

#### Scenario: A long query that every call names

- **WHEN** 50 calls of one file name the same query of 4,000 bytes
- **THEN** the reader checks the query for each call until the text adds up to ten times the file's length
- **AND** it reads the rest of the file as before

### Requirement: A Rust name ends with its block and hides only its own kind

In a Rust file a name SHALL stand for what the innermost open block binds it to and SHALL end with that block. A
variable, a function, a constant or a macro SHALL NOT hide a module or a crate of the same name. A type or a module of
the file SHALL hide a crate of its name.

#### Scenario: A name that a pattern binds

- **WHEN** a file has `use crate::store::load;` and a function has `if let Some(load) = rows.pop() { load(); }` and
  then `load();`
- **THEN** the file's entry lists the second `load` as a call on `src/store.rs` and lists no call for the first

#### Scenario: A value named like its module

- **WHEN** a function has `let settings = settings::load();` and then `settings::save(&settings);`
- **THEN** the file's entry lists calls named `load` and `save` on the file of the module `settings`

#### Scenario: A function named like the crate that it wraps

- **WHEN** a file declares `pub fn uuid() -> String { uuid::Uuid::new_v4().to_string() }` or a macro `log` whose body
  calls `log::info!`
- **THEN** the result holds a call site of `uuid` or of `log`, and Quality does not report the crate as unused

#### Scenario: A type named like a crate

- **WHEN** a file declares `struct log;` with a function `info` and calls `log::info()`
- **THEN** the result holds no call site of the crate `log`

### Requirement: Rust symbols cover functions, methods, impl blocks and traits

For a Rust file the map SHALL list each function, method, `impl` block, trait, struct, enum, type alias and constant
with its kind, its container and its lines from the first leading doc comment or attribute through the closing line.
A method's container SHALL be the type or the trait that declares it. Any `pub` visibility SHALL mark a symbol as
exported. An `impl` block SHALL never be exported.

#### Scenario: A method of an impl block

- **WHEN** `impl ParcelStore` spans lines 20 to 80 and declares `pub async fn find` on lines 31 to 44 below an
  attribute on line 30
- **THEN** the map lists `ParcelStore` as an `impl` block from line 20 to line 80
- **AND** it lists `find` as an exported method of `ParcelStore` from line 30 to line 44

#### Scenario: A trait implementation

- **WHEN** a file declares `impl Display for Parcel` and a finding names `Display` or `Parcel`
- **THEN** verification finds the block's range under either name
- **AND** a finding that names `Parcel.fmt` uses the method whose container is `Parcel`

#### Scenario: A trait and its default method

- **WHEN** `pub trait Carrier` declares `fn quote` with a default body
- **THEN** the map lists `Carrier` as an exported trait and `quote` as a method of `Carrier`, each with its own range

### Requirement: A Rust facade's re-exports are its imports

A `pub use`, a `pub mod` and a `mod` declaration SHALL each be an import of the file that declares it. A call whose
path resolves to a selected file through a binding SHALL be listed with that file, its line and the name of the item
that the path imports, never a later segment. A method call on a value of unknown type SHALL list no call.

#### Scenario: A call through a facade

- **WHEN** `crates/store/src/lib.rs` has `mod parcels;` and `pub use parcels::fetch_parcel;`, and a handler in another
  crate calls `store::fetch_parcel(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the library root of `store`, with its line
- **AND** the library root's entry lists `parcels.rs` as an import and `parcels.rs` lists `fetch_parcel` as exported

#### Scenario: An associated function through a facade

- **WHEN** a handler has `use store::Parcel;` and calls `Parcel::new()`, and the facade declares its own `new`
- **THEN** the handler's entry lists a call named `Parcel` on the library root of `store`
- **AND** it lists no call named `new`

### Requirement: A path through a re-exported module reaches the module's file

A Rust path can go through a module that another file of the same batch exports again, brings in with a glob or
declares with a `path` attribute. The reader SHALL list the module's own file as an import of the path's file and
SHALL list the path's call on it. If the module can be in several files, each SHALL be an import. A facade in another
batch SHALL keep the call.

#### Scenario: A module that a facade exports again

- **WHEN** `src/services.rs` has `mod inner;` and `pub use inner::orders as sales;`, and `src/main.rs` calls
  `services::sales::run()`
- **THEN** the entry of `src/main.rs` lists a call named `run` on `src/services/inner/orders.rs`
- **AND** it lists `src/services.rs` and `src/services/inner/orders.rs` as imports

#### Scenario: A module that a prelude brings in

- **WHEN** `src/prelude.rs` has `pub use crate::orders;` and `src/api.rs` has `use crate::prelude::*;` and calls
  `orders::run()`
- **THEN** the entry of `src/api.rs` lists a call named `run` on `src/orders.rs`

#### Scenario: A value of a re-exported module that no path calls

- **WHEN** `src/main.rs` reads `services::orders::LIMIT` through the same facade
- **THEN** its entry lists `src/services/inner/orders.rs` as an import and no call

#### Scenario: A facade in another batch

- **WHEN** `src/main.rs` calls `services::orders::run()` and `src/services.rs` is in another reader batch
- **THEN** the entry of `src/main.rs` lists the call and the import on `src/services.rs`

#### Scenario: Modules that export each other

- **WHEN** two files each export the other's module of one name again
- **THEN** the read ends and the call stays listed once

### Requirement: Rust glob imports and renamed re-exports keep their calls

A bare call under a glob import SHALL be listed against the file of each glob in scope, unless the calling file
declares the name, a `use` imports it or the standard prelude holds it. A call that names a renamed re-export of a
file in the same batch SHALL take the original name and keep the facade's path.

#### Scenario: A glob import

- **WHEN** a file has `use store::*;`, declares `fn helper()` and calls `fetch_parcel(id)`, `Parcel::new()`,
  `helper()` and `Ok(id)`
- **THEN** the file's entry lists the import of the library root of `store` and calls named `fetch_parcel` and
  `Parcel` on it
- **AND** it lists no call for `helper` or `Ok`

#### Scenario: A prelude module two facades deep

- **WHEN** a handler has `use crate::prelude::*;` and calls `fetch_parcel(id)`, `src/prelude.rs` has
  `pub use crate::store::*;` and `src/store/mod.rs` has `pub use self::parcels::fetch_parcel;`
- **THEN** the handler's entry lists a call named `fetch_parcel` on `src/prelude.rs`
- **AND** an incremental read that changes only `src/store/parcels.rs` selects the handler

#### Scenario: A renamed re-export

- **WHEN** a facade has `pub use parcels::fetch_parcel as fetch;` and a handler in the same batch calls
  `store::fetch(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the facade
- **AND** with the facade in another batch the call keeps the name `fetch` and the import of the facade stays

#### Scenario: An item that one file renames twice

- **WHEN** a facade's inline module `inner` exports `fetch_parcel` as `load`, the facade has
  `pub use inner::load as fetch;` and a handler in the same batch calls `store::fetch(id)`
- **THEN** the handler's entry lists a call named `fetch_parcel` on the facade

#### Scenario: A renamed item behind a renamed module

- **WHEN** `api.rs` has `pub use crate::shop::records::save as submit;`, `shop.rs` has
  `pub use crate::store as records;`, `store.rs` has `pub use crate::orders::insert_order as save;` and a program in
  the same batch calls `api::submit()`
- **THEN** the program's entry lists a call named `insert_order` on `api.rs`

### Requirement: Rust macros are read by name and never expanded

The reader SHALL treat a macro invocation as an operation named with its `!` and SHALL NOT expand it. Inside a
macro's tokens a path that starts with `crate`, `self`, `super`, a bound name or a dependency's code name SHALL count
as an import, and as a call to its item if arguments or a `!` follow it. A `mod` declaration there SHALL count as a
module declaration, and the literal path of an `include!` SHALL be an import of that file.

#### Scenario: A query macro in a loop

- **WHEN** a loop awaits `sqlx::query!("select ...").fetch_one(&pool)` for each item
- **THEN** the database subject receives `loopQuery` at the operation

#### Scenario: A crate named only inside a macro

- **WHEN** the only use of `serde_json` in a crate is `serde_json::to_string(&parcel)` inside the tokens of
  `tracing::info!`
- **THEN** the map lists `serde_json` as a resolved package of that file

#### Scenario: A local call inside a macro

- **WHEN** a file has `use crate::store;` and its only use of the module is `println!("{}", store::count())`
- **THEN** the file's entry lists the import of the store module's file and a call named `count` on it
- **AND** `println!("{}", store::LIMIT)` gives the import and no call

#### Scenario: A path in a macro's own body

- **WHEN** a `macro_rules!` body repeats `$( $crate::orders::run(); )*`
- **THEN** the file's entry lists the file of `orders` as an import and a call named `run` on it

#### Scenario: A module declared inside a macro

- **WHEN** `cfg_if!` wraps `mod unix;` and `src/unix.rs` is selected
- **THEN** the declaring file's entry lists `src/unix.rs` as an import

#### Scenario: An included file

- **WHEN** `src/routes.rs` holds `include!("generated/table.rs");` and `src/generated/table.rs` is selected
- **THEN** the entry of `src/routes.rs` lists `src/generated/table.rs` as an import

### Requirement: Rust attributes use what they name

The reader SHALL read the attributes of items, fields, variants, parameters and statements. A path among an
attribute's arguments SHALL count as an import, written as tokens or as text. A text that is one path SHALL count as a
call to its item too. The text of serde's `with` SHALL count as calls to `serialize` and `deserialize` of the module
that it names. The text of a name or a note SHALL count as no use.

#### Scenario: A function that an attribute's text names

- **WHEN** a field has `#[serde(default = "crate::orders::weight")]`
- **THEN** the file's entry lists the file of `orders` as an import and a call named `weight` on it

#### Scenario: A module that serde's with names

- **WHEN** a field has `#[serde(with = "crate::codec")]`
- **THEN** the file's entry lists calls named `serialize` and `deserialize` on the file of `codec`

#### Scenario: A path in a longer text

- **WHEN** a manifest declares `codec` and a field has `#[serde_as(as = "Vec<codec::Weight>")]`
- **THEN** the file's entry lists `codec` as a resolved package and the result holds no call site of `codec`

#### Scenario: A text for people

- **WHEN** an attribute has `note = "crate::orders::run"`, `name = "crate::orders::run"` or a `doc` text that names
  `crate::orders::run`
- **THEN** the file's entry lists no import and no unknown package use for the text

### Requirement: Rust test code inside production files follows the kind's test rule

The reader SHALL apply the Inspection kind's test rule to an item marked `#[cfg(test)]` or `#[cfg(all(test, ...))]`,
to a function marked as a test or a benchmark and to a module file that such a `mod` declares in the same batch.
Every kind SHALL list their declarations. Only Quality SHALL take candidates, package uses, imports and calls from
them. An item marked `#[cfg(any(test, ...))]` SHALL be read as production code.

#### Scenario: A query inside a test module

- **WHEN** a Performance read finds a query in a loop inside `#[cfg(test)] mod tests`
- **THEN** the reader supplies no candidate, import, call or package use from the module
- **AND** the map still lists the module's test functions with their ranges

#### Scenario: Quality reads the test module

- **WHEN** a Quality read finds a test function over the line limit and a helper import inside the same module
- **THEN** the reader supplies `functionStructure` for the function and lists the import

#### Scenario: A module file declared for tests

- **WHEN** `src/store.rs` holds `#[cfg(test)] mod fixtures;`, `src/store/fixtures.rs` queries in a loop and declares
  `mod rows;`, and all three files are in one batch
- **THEN** a Performance read supplies no candidate, import, call or package use from `fixtures.rs` or `rows.rs`
- **AND** the map still lists their declarations, and a Quality read takes everything from both files

#### Scenario: A feature that includes tests

- **WHEN** a function is marked `#[cfg(any(test, feature = "testing"))]`
- **THEN** every kind reads the function as production code

### Requirement: A spent output budget ends the split of a batch

Two limits SHALL end a split before every failing file is alone. Once eight files have each passed what is left of the
output budget alone, no batch that passes the budget SHALL be split again. Once the failed reads have taken an hour in
all, no batch SHALL be split again. Each batch still to read SHALL start the source reader once, and its files SHALL be
recorded as unread if that read fails. The rule SHALL hold for every language.

#### Scenario: Results larger than the budget

- **WHEN** a selection of 256 files has an output budget that holds the results of 100
- **THEN** the files that fit are mapped and each other file is recorded as unread
- **AND** no more than eight files that do not fit are read alone

#### Scenario: A file that fits after eight that do not

- **WHEN** eight files each pass the output budget alone and the one file after them fits
- **THEN** that file is mapped and only the eight files are recorded as unread

#### Scenario: One file past the budget

- **WHEN** one file's result alone passes the output budget and the files beside it fit
- **THEN** only that file is recorded as unread

#### Scenario: Very many files that each run out of time

- **WHEN** each of 512 files ends the source reader at its time limit and 512 other files can be read
- **THEN** the failed reads take less than 75 minutes in all
- **AND** the files that can be read are mapped and each of the 512 is recorded as unread

### Requirement: A Rust file says if it holds an unknown package use

A Rust file's map entry SHALL say if the file holds a use that the reader cannot join to a declaration: a path of
two or more names whose first name nothing resolves and is written as a crate or a module, or code that the reader
cannot see. The reader SHALL NOT list such a path as an unresolved import. A first name written as a type SHALL
leave no mark. Test code SHALL leave no mark in a kind that skips tests.

#### Scenario: A crate used by another name

- **WHEN** a manifest declares `md-5` and a file calls `md5::compute(bytes)` with no `use`
- **THEN** the file's entry is marked as holding an unknown package use and lists no unresolved import for the call

#### Scenario: Build script output

- **WHEN** a file holds `include!(concat!(env!("OUT_DIR"), "/parcel.rs"));` or `tonic::include_proto!("parcel");`
- **THEN** the file's entry is marked as holding an unknown package use

#### Scenario: Every path resolves

- **WHEN** every path of a file starts with a bound name, a dependency, a standard library name or a generic
  parameter
- **THEN** the file's entry has no such mark

#### Scenario: A path that starts with a type name

- **WHEN** a file calls `Widget::new()` and nothing in the file declares or imports `Widget`
- **THEN** the file's entry has no such mark

#### Scenario: A macro call that the reader does not scan to its end

- **WHEN** one macro call holds more than 20,000 tokens, or a file includes `../generated/parcel.rs` and the
  selection holds no such file
- **THEN** the file's entry is marked as holding an unknown package use

### Requirement: Java and Kotlin symbols have kinds and ranges

For Java and Kotlin the map SHALL list classes, interfaces, enums, records, objects, functions and methods. Each
SHALL have its name, kind, containing symbol and lines, from its first leading comment or annotation line through its
closing line. A Kotlin object SHALL be listed as a class and a typealias as a type. A symbol SHALL be exported unless
it is `private`.

#### Scenario: A Java method below its annotations

- **WHEN** `OrderService.listOrders` spans lines 40 to 58 below a doc comment on lines 35 to 37 and annotations on
  lines 38 and 39
- **THEN** the map lists `listOrders` as a method of `OrderService` from line 35 to line 58

#### Scenario: A Kotlin object and a companion

- **WHEN** a Kotlin file declares `object Clock`, a class `Parcel` whose companion object declares `parse`, and a
  top-level function `route`
- **THEN** `Clock` and `Parcel` are classes and `route` is a function with no container
- **AND** `parse` is a method whose container is `Parcel`, the name its callers write

#### Scenario: A record and an enum

- **WHEN** a Java file declares a record `Money` with a compact constructor and an enum `Status`
- **THEN** `Money` is a class, its constructor is a method of `Money` and `Status` is an enum

#### Scenario: Names another file can use

- **WHEN** a Java class has no access modifier, a Kotlin class is `internal` and a Kotlin function is `private`
- **THEN** the Java class and the `internal` class are exported
- **AND** the `private` function is not, and neither is a member of a `private` type

### Requirement: Java and Kotlin names resolve in the compiler's order

A bare name in a Java or Kotlin file SHALL resolve in this order, stopping at the first match: a local or nested type
of the file, an explicit import, the file's own package, a wildcard import, then the language defaults. A name that
two wildcard imports of the file both supply SHALL stay unresolved.

#### Scenario: A framework type behind a wildcard

- **WHEN** a Java file imports `jakarta.persistence.*` and annotates a class with `@Entity`
- **THEN** the reader reads the annotation as `jakarta.persistence.Entity`

#### Scenario: A closer declaration

- **WHEN** the file's own package declares a class `Entity` and the file imports `jakarta.persistence.*`
- **THEN** `Entity` resolves to the class of the package and no rule reads it as a framework type

#### Scenario: Two wildcards supply one name

- **WHEN** a file imports `jakarta.persistence.*` and `javax.persistence.*` and annotates a class with `@Entity`
- **THEN** the name stays unresolved and no candidate depends on it

#### Scenario: A wildcard of a selected package

- **WHEN** a file imports `com.acme.orders.*` and uses `OrderService` and no other name of that package
- **THEN** the file references the file that declares `OrderService` and no other file of the package

#### Scenario: A language default

- **WHEN** a file with no import calls `Thread.sleep`
- **THEN** the reader reads the receiver as `java.lang.Thread`

### Requirement: Java and Kotlin imports resolve from packages and builds

Java and Kotlin imports SHALL resolve from selected files alone: by the package-to-directory mapping of the selected
paths, then by the packages that the files of the batch declare. Maven modules and Gradle projects SHALL decide
between selected files that declare one package and name. An import of a selected package whose type no selected
file declares SHALL be recorded as unresolved with a reason. Any other import SHALL be a package use.

#### Scenario: A class import

- **WHEN** a file imports `com.acme.orders.OrderService` and a selected path ends in
  `com/acme/orders/OrderService.java`
- **THEN** the import resolves to that file
- **AND** it resolves the same way if the two files land in separate reader batches

#### Scenario: A Kotlin declaration in a file of another name

- **GIVEN** `Extensions.kt` declares the package `com.acme.orders` and a top-level function `total`
- **WHEN** another file imports `com.acme.orders.total`
- **THEN** the import resolves to `Extensions.kt`
- **AND** a Kotlin file whose folder omits the root package resolves by the package it declares

#### Scenario: A nested class and a static import

- **WHEN** a Java file imports `com.acme.orders.Order.Status` and `static com.acme.util.Money.parse`
- **THEN** the imports resolve to `Order.java` and `Money.java`

#### Scenario: Kotlin top-level functions from Java

- **GIVEN** `OrderMappers.kt` declares a top-level function `toDto`, and `Clock.kt` has `@file:JvmName("Clocks")`
- **WHEN** a Java file calls `OrderMappersKt.toDto(order)` and `Clocks.now()`
- **THEN** its entry references `OrderMappers.kt` and `Clock.kt`
- **AND** a use of `Platform_jvmKt` references `Platform.jvm.kt`, because the compiler writes `_` for the dot

#### Scenario: A generated or missing type

- **WHEN** a file imports `com.acme.orders.OrderMapperImpl`, selected files declare the package `com.acme.orders`
  and no selected file declares that type
- **THEN** the import is recorded as unresolved with the reason that the type is generated or missing
- **AND** the file gains no reference to another file of that package

#### Scenario: A Maven module with a class of the same name

- **GIVEN** a root `pom.xml` lists the modules `api`, `tools`, `core` and `web`, where `api` and `tools` both
  declare `com.acme.Config`, `web` depends on `core` and `core` depends on `api` with compile scope
- **WHEN** a file in `web` and a file in `tools` each import `com.acme.Config`
- **THEN** the import in `web` resolves to the file in `api`
- **AND** the import in `tools` resolves to the file in `tools`

#### Scenario: A module coordinate written with properties

- **WHEN** a module declares a dependency with the group `${project.groupId}` and a sibling module's artifact, and
  the sibling's version is `${revision}`
- **THEN** the dependency names the sibling module

#### Scenario: A Gradle project dependency

- **GIVEN** `settings.gradle.kts` includes `:api`, `:core`, `:worker` and `:tools`, `worker` declares
  `implementation(project(":core"))` and `core` declares `api(project(":api"))`
- **WHEN** a Kotlin file in `worker` imports a class that `api` and `tools` both declare
- **THEN** the import resolves to the file in `api`
- **AND** a `settings.gradle` and `build.gradle` in Groovy give the same result

#### Scenario: Main and test source sets

- **WHEN** `src/main/java` and `src/test/java` of one module both declare `com.acme.Fixtures`
- **THEN** a file under `src/main` resolves to the file under `src/main`
- **AND** a file under `src/test` resolves to the file under `src/test`

#### Scenario: An ambiguous name

- **WHEN** two selected files declare the imported name and the build prefers neither
- **THEN** the importing file references each candidate, up to eight, and records no call

#### Scenario: A package outside the selection

- **WHEN** a file imports `org.springframework.web.bind.annotation.GetMapping`
- **THEN** the map records a package use and no unresolved import

### Requirement: Same-package references need no import

A Java or Kotlin file that uses a name its own package declares in another selected file SHALL reference that file
with no import. A Kotlin extension call SHALL resolve if the visible extensions of that name sit in one file. A name
that the file declares, or that a local scope shadows, SHALL NOT resolve outside the file.

#### Scenario: A class of the same package

- **WHEN** `OrderController.java` and `OrderService.java` share a package, and the controller calls `total` on a
  field declared as `OrderService` on line 31
- **THEN** the entry for `OrderController.java` references `OrderService.java` and lists that call with its line
- **AND** the entry for `OrderService.java` lists `OrderController.java` as a caller

#### Scenario: A Kotlin top-level function of the same package

- **WHEN** `Routes.kt` calls `planRoute`, which `Planner.kt` of the same package declares at top level
- **THEN** the entry for `Routes.kt` references `Planner.kt` and lists the call

#### Scenario: A Kotlin extension call

- **WHEN** `Api.kt` calls `order.toDto()`, `Order` declares no `toDto`, and `Mappers.kt` of the same package holds
  every extension named `toDto`
- **THEN** the entry for `Api.kt` references `Mappers.kt` and lists the call
- **AND** if two files of the package each declare an extension `toDto`, the entry references both and lists no call

#### Scenario: A shadowed name

- **WHEN** a function declares a local `planRoute` and calls it
- **THEN** that call references no other file

### Requirement: A split read keeps the edges of a Java or Kotlin package

If the files of a selection are read in separate batches, a Java or Kotlin file SHALL still reference the Kotlin files
of its own folder that its batch does not hold, at most 200 in path order. A receiver whose declared type sits
outside the batch SHALL yield no candidate that needs a supertype. A split read SHALL yield no candidate that a whole
read does not, unless a file outside the batch declares a type that hides a framework type of the same name.

#### Scenario: A top-level function in another batch

- **GIVEN** `Routes.kt` calls `planRoute`, which `Planner.kt` of the same folder declares, and the two files are
  read in separate batches
- **WHEN** only `Planner.kt` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `Routes.kt`

#### Scenario: A class in a file of its own name

- **WHEN** the files of one package are read in separate batches
- **THEN** a class in a file of its own name still resolves to that file by path

#### Scenario: A supertype in another batch

- **GIVEN** `OrderService.java` calls `findAll()` in a loop on a field declared as `OrderRepository`, whose file
  extends `JpaRepository`
- **WHEN** the two files are read in separate batches
- **THEN** the split read yields no `loopQuery` for that call and every other candidate of the file is unchanged
- **AND** a whole read of the same snapshot yields the `loopQuery`

### Requirement: A Java or Kotlin call names a declaration that the reader found

The map SHALL record a Java or Kotlin call only if the reader found the declaration of the called name: in the
resolved file itself, in a supertype that a selected file of the batch declares, or behind a Kotlin typealias. A call
found through a supertype SHALL name the supertype's file and the calling file SHALL reference that file.

#### Scenario: A method the receiver's type declares

- **WHEN** a file calls `total` on a receiver declared as `OrderService`, and `OrderService.java` declares `total`
- **THEN** the call names `total` and `OrderService.java`

#### Scenario: A method a supertype declares

- **WHEN** a file calls `logChange` on a receiver declared as `OrderService`, which extends `BaseService`, and only
  `BaseService.java` declares `logChange`
- **THEN** the call names `logChange` and `BaseService.java`
- **AND** the calling file references `BaseService.java`

#### Scenario: A method no selected file declares

- **WHEN** a Java file calls `getId()` on a Lombok entity, `save` on a repository that inherits it from a library
  interface, and `getStatus()` on a Kotlin class that declares the property `status`
- **THEN** the map records none of the three calls
- **AND** the file still references the files that declare the three receiver types

### Requirement: Kotlin aliases reach the declaration they name

A use through a Kotlin import alias SHALL be recorded under the aliased declaration's own name and file. A use through
a typealias that another file declares SHALL be recorded under the aliased declaration's name with the path of the
file that declares the alias, as a call through a re-export is. Java SHALL have no re-exports.

#### Scenario: An import alias

- **WHEN** a Kotlin file imports `com.acme.orders.OrderService as Orders` and calls `Orders.create()`
- **THEN** its entry references the file that declares `OrderService`
- **AND** the call is listed exactly as it is with no alias

#### Scenario: A typealias in another file

- **GIVEN** `Aliases.kt` declares `typealias Orders = OrderService`
- **WHEN** `Api.kt` imports `Orders` and calls its constructor
- **THEN** the entry for `Api.kt` references `Aliases.kt`
- **AND** the call names `OrderService` with the path of `Aliases.kt`

#### Scenario: A Java call

- **WHEN** a Java file calls a method of an imported class
- **THEN** the call names the file that declares the method and no call passes through a re-export

### Requirement: A receiver takes its type from a declaration

The reader SHALL type a Java or Kotlin receiver from a declaration alone: a typed field, parameter or local, a
constructor call, or the declared return type of a resolved method. A loop variable or lambda parameter SHALL take the
element type of its source. The element type SHALL pass through `stream`, `filter`, `sorted`, `distinct`, `limit`,
`sortedBy`, `take` and `asSequence`, and SHALL stop at `map` and at any other call.

#### Scenario: An untyped local from a repository method

- **GIVEN** `OrderRepository` extends `JpaRepository<Order, Long>` and declares `List<Order> findByStatus(Status s)`
- **WHEN** Kotlin code reads `val orders = orderRepository.findByStatus(status)` and then
  `for (order in orders) { order.items.size }`, where `items` is a lazy relation of `Order`
- **THEN** `order` has the type `Order` and the read of `items` yields `loopQuery`
- **AND** `val orders = orderRepository.findAll()` gives the same result

#### Scenario: A chain that keeps the element type

- **WHEN** Java code calls `orders.stream().filter(o -> o.isOpen()).sorted().forEach(o -> o.getItems().size())`
- **THEN** the lambda parameter of `forEach` has the type `Order` and the read of `getItems` yields `loopQuery`

#### Scenario: A chain that changes the element type

- **WHEN** Kotlin code calls `orders.map { it.customer }.forEach { it.orders.size }`
- **THEN** the reader gives the second `it` no type and supplies no candidate for it

#### Scenario: A receiver with no declared type

- **WHEN** a variable named `orderRepository` has no declaration that gives it a type
- **THEN** the reader supplies no candidate and records no call for its uses

### Requirement: Java and Kotlin checks use existing names

The reader SHALL supply Java and Kotlin candidates with their existing check names, subjects, paths and lines. A
candidate SHALL come from a receiver whose type the reader resolved from a declaration, never from a name alone. The
reader SHALL distinguish executable syntax from strings and comments. A candidate alone SHALL NOT establish a finding.
A Gradle build script SHALL get no candidate but a credential's. The map SHALL list the lines that register a route or
run a query.

#### Scenario: A line that looks like a route or a query

- **WHEN** a Java or Kotlin file calls `headers.get("User-Agent")`, `Paths.get("/etc/hosts")`,
  `placeOrder.execute(order)`, `app.get("/orders", list)` and `jdbcTemplate.queryForList(text)`
- **THEN** its map entry lists the `app.get` line as a route and the `queryForList` line as a query
- **AND** it lists no other line as either

#### Scenario: Model and worker bindings

- **WHEN** Spring AI, LangChain4j `ChatLanguageModel` and `ChatModel`, OpenAI, Anthropic and Bedrock runtime clients
  are called, and `@Scheduled`, `@KafkaListener` and Temporal workers are registered
- **THEN** the reader supplies `modelCall` and `workerQueue` at the respective uses
- **AND** a method or an annotation of the same name from another package supplies neither candidate

#### Scenario: Quality structure

- **WHEN** a Java method and a Kotlin function cross the existing structure thresholds
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a Java or Kotlin file is parsed
- **THEN** its text rule candidates are the `release` matches alone

#### Scenario: A build script

- **WHEN** a selection holds `build.gradle.kts` and `settings.gradle.kts` with long blocks and 600 string templates that
  open inside each other
- **THEN** both files get a map entry with no symbols, imports or calls
- **AND** neither gets a static check candidate or stops the source reader

### Requirement: Java and Kotlin database checks read relations and bounds

The reader SHALL supply `loopQuery` for a repository call or a lazy relation read inside a loop or a per-element
lambda, and `unboundedRead` for a repository or query read with no bound. A lazy relation SHALL be recognized on a
field, a getter or a Kotlin property. A relation that the query already fetched, and a read of a related entity's id
alone, SHALL stay clear.

#### Scenario: A lazy relation on a Lombok entity

- **WHEN** an `@Entity` class with Lombok's `@Getter` declares `@OneToMany private List<Item> items` and a loop calls
  `order.getItems()`
- **THEN** the database subject receives `loopQuery` at the call
- **AND** an `@ElementCollection` member and a Kotlin property with `@field:OneToMany` or `@get:OneToMany` give the
  same result

#### Scenario: A relation the query already fetched

- **WHEN** the loop's elements come from a repository method with `@EntityGraph`, or with a `@Query` whose text holds
  `JOIN FETCH`, or the relation has `@BatchSize`
- **THEN** the read of the relation yields no `loopQuery`
- **AND** such a repository method clears every relation of its rows, because the reader compares no names
- **AND** `order.getCustomer().getId()` on a lazy `@ManyToOne` yields none either

#### Scenario: Reads with no bound

- **WHEN** code calls `findAll()`, `findAll(Sort)`, `findAll(Specification)` or a derived `findByStatus` that returns
  a `List`, on a repository, with no `Pageable` or `Limit` argument
- **THEN** each call yields `unboundedRead`
- **AND** `findTop10ByStatus`, `findFirstByStatus`, a `Pageable` argument, a single-result read and a batch finder
  before a loop yield none

#### Scenario: A streamed read

- **WHEN** a reactive repository's `findAll()` returns a `Flux`
- **THEN** the call yields `unboundedRead` only if the same chain or the local that holds it ends in `collectList`,
  `collect`, `toList` or `toSet`

### Requirement: Java and Kotlin concurrency checks read real limits

The reader SHALL supply `blockingRequest` for a blocking call inside a reactive or coroutine function, and
`unboundedRead` under Concurrency and jobs for work started per element with no limit. Only a construct that limits
the work in flight SHALL clear a candidate.

#### Scenario: A blocking call in a reactive or coroutine function

- **WHEN** a function that returns `Mono` and a `suspend` function call `block()`, `Thread.sleep`, `RestTemplate` or
  JDBC
- **THEN** each yields `blockingRequest`
- **AND** a function that returns `kotlinx.coroutines.flow.Flow` counts, while one that returns
  `java.util.concurrent.Flow` does not

#### Scenario: A blocking call moved off the caller's thread

- **WHEN** the blocking call sits inside `withContext(Dispatchers.IO)`, `withContext` with an injected dispatcher,
  `launch(Dispatchers.IO)`, `async(Dispatchers.IO)`, a flow with `flowOn`, `runInterruptible`, or `Mono.fromCallable`
  subscribed on `boundedElastic`
- **THEN** the call yields no `blockingRequest`

#### Scenario: Fan-out with no limit

- **WHEN** code starts `supplyAsync` with no executor, a task on `newCachedThreadPool` or
  `newVirtualThreadPerTaskExecutor`, or a coroutine with `async` or `launch`, for each element of a collection that
  is not a literal
- **THEN** each yields `unboundedRead`, and the observation for `supplyAsync` with no executor says that the calls
  queue without limit on the shared pool
- **AND** a dispatcher from `limitedParallelism` clears nothing

#### Scenario: Fan-out with a real limit

- **WHEN** the per-element work holds a `Semaphore`, runs on a fixed pool passed as the executor, or runs in chunks
  whose `awaitAll` sits inside the per-chunk loop
- **THEN** the fan-out yields no candidate
- **AND** chunks that are all started before any is awaited still yield one

### Requirement: Java and Kotlin Security checks treat constants as literals

The reader SHALL supply the existing Security checks for Java and Kotlin operations whose operand can change. A
literal and a compile-time constant, a Java `static final` field or a Kotlin `const val` with a literal value, SHALL
stay clear. Secret evidence SHALL stay redacted.

#### Scenario: A query built from a value

- **WHEN** SQL built by concatenation, a format call or a Kotlin string template reaches `Statement.executeQuery`,
  `executeUpdate`, `Connection.prepareCall`, `NamedParameterJdbcTemplate`, `JdbcClient.sql`, `createNativeQuery`, or
  Android's `rawQuery` or `execSQL`
- **THEN** each yields `rawQuery`

#### Scenario: A query built from constants

- **WHEN** the SQL is a literal joined with a `static final` field or a `const val` that holds a literal
- **THEN** the call yields no `rawQuery`

#### Scenario: Other operations

- **WHEN** a request value reaches `ProcessBuilder`, `Paths.get`, a `WebClient` URL and `ScriptEngine.eval`
- **THEN** Security identifies each with the applicable existing check
- **AND** the same calls with literal operands stay clear

### Requirement: Java and Kotlin package uses and build rows come from the source reader

For Tech Stack the source reader SHALL return each use of a class and the calls of an imported Kotlin function from a
package outside the selection, with file, line, bound name, imported name and API. It SHALL return the rows of the Maven
and Gradle files with their lines. A platform name and a name behind a wildcard import SHALL NOT be a package use. A
declaration whose coordinate the file computes SHALL be returned as unreadable with its line, never guessed.

#### Scenario: A class from a library

- **WHEN** a Java file imports `com.fasterxml.jackson.databind.ObjectMapper` and calls `readValue` on a field of that
  type
- **THEN** the result holds one use with the imported name `com.fasterxml.jackson.databind.ObjectMapper`, the bound
  name `ObjectMapper` and the api `readValue` at that line

#### Scenario: A Kotlin import alias

- **WHEN** a Kotlin file imports `okhttp3.OkHttpClient as Http` and constructs `Http` twice
- **THEN** the result holds exactly those two uses under the name `Http`

#### Scenario: An imported extension function

- **WHEN** a Kotlin file imports `okhttp3.MediaType.Companion.toMediaType` and its one call of that name is
  `"application/json".toMediaType()`
- **THEN** the result holds one use of that function with the api `toMediaType` at that line

#### Scenario: An imported function name that several calls share

- **WHEN** a Kotlin file imports `kotlinx.coroutines.flow.map` and calls `map` on a `Flow` and on a list
- **THEN** the call on the `Flow` is a use of that class and the call on the list is no package use

#### Scenario: A name behind a wildcard import

- **WHEN** a file imports `org.springframework.jdbc.core.*` and calls a method of `JdbcTemplate`
- **THEN** the result holds no package use for the call

#### Scenario: A project class of the same simple name

- **WHEN** a selected file declares its own `ObjectMapper` and another file of that package uses it
- **THEN** that use is no use of a library package

#### Scenario: A platform name

- **WHEN** a file imports `java.util.List`, `jdk.jfr.Event` and `kotlin.collections.ArrayDeque`
- **THEN** the result holds no package use for the three imports

#### Scenario: A Maven POM

- **WHEN** a `pom.xml` declares a parent with a `relativePath`, two modules, a property, a dependency whose version is
  `${jackson.version}`, a managed dependency and a managed entry with the scope `import`
- **THEN** the result holds each row with its line, its scope, its type and its version as written

#### Scenario: A Gradle build in either DSL

- **WHEN** a `build.gradle` and a `build.gradle.kts` declare the same dependencies in string notation, in map
  notation, through `platform(...)`, through `project(...)` and through a `libs.` accessor
- **THEN** both files give the same rows, each with its configuration and line

#### Scenario: Plugins, Spring BOMs and the Java release

- **WHEN** a build file applies `alias(libs.plugins.spring.boot)`, declares
  `platform(SpringBootPlugin.BOM_COORDINATES)`, imports a `mavenBom` with a `bomProperty`, sets
  `ext["jackson-bom.version"]` and sets `java.toolchain.languageVersion`
- **THEN** the result holds the plugin accessor, the Spring Boot BOM row, the import with its property, the constant
  and the Java release, each with its line

#### Scenario: Versions that a build file sets for other dependencies

- **WHEN** a `subprojects` block applies a plugin with `apply plugin:` and manages versions with `constraints`,
  `dependency` and `dependencySet`
- **THEN** the result holds the plugin and each managed version with its line and the block it applies to
- **AND** no managed version is a dependency

#### Scenario: A version catalog

- **WHEN** `gradle/libs.versions.toml` declares versions, libraries that name a `version.ref`, a bundle and a
  `[plugins]` entry
- **THEN** the result holds each alias with its coordinate or plugin id, its version reference and its line

#### Scenario: A declaration built at build time

- **WHEN** a Gradle file declares a dependency through a value that the file computes
- **THEN** the row is unreadable with its file and line and holds no guessed coordinate

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds Java and Kotlin files and their build files
- **THEN** the result holds neither package uses nor dependency rows

### Requirement: The Java and Kotlin grammars stay inside the build and read limits

The source reader with both grammars SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile Java or
Kotlin file SHALL NOT end the read of the files beside it.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with both grammars
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A deeply nested file

- **WHEN** a Kotlin file nests blocks thousands of levels deep, or a version catalog nests its tables as deep as the
  TOML parser accepts
- **THEN** the reader ends with no stack overflow
- **AND** every other file of the batch is mapped

### Requirement: PHP files are parsed and PHP templates are read as lines

The reader SHALL parse `.php` and `.phtml` files as PHP, with the HTML that sits between blocks of PHP, and Drupal's
`.module`, `.install`, `.theme`, `.profile`, `.engine` and `.inc` files too. A `.blade.php` or `.twig` file SHALL be
read as lines, SHALL NOT count as parsed and SHALL keep its line checks. PHP keywords SHALL match in any letter case.

#### Scenario: HTML between blocks of PHP

- **WHEN** a `.phtml` file opens a `foreach` in one block of PHP, prints HTML and closes the loop in another block
- **THEN** the loop is one syntax element and the code inside it is read as code of that loop

#### Scenario: A Blade file

- **WHEN** a selection holds `resources/views/orders/index.blade.php` with `@foreach`, `@php` and a `<?php` block
- **THEN** the file gets no symbols and no calls, and the result does not count it as read as syntax
- **AND** the line checks that apply to a file with no grammar still run on it

#### Scenario: A Drupal module

- **WHEN** a selection holds `modules/shop/shop.module` with `function shop_theme()`
- **THEN** the map lists `shop_theme` as a function of that file, and the file counts as read as syntax

#### Scenario: A keyword in capital letters

- **WHEN** an older file writes `CLASS Order EXTENDS Model` and `FUNCTION total()`
- **THEN** the map lists `Order` and `total` as it does for lower-case keywords

### Requirement: PHP symbols have kinds and ranges

For PHP the map SHALL list classes, interfaces, traits, enums, functions and methods. Each SHALL have its name, kind,
containing symbol and lines, from its first leading comment or attribute line through its closing line. A symbol SHALL
be exported unless it is `private`.

#### Scenario: A method below its comment and attribute

- **WHEN** `OrderController::index` spans lines 40 to 58 below a doc comment on lines 35 to 38 and `#[Route('/orders')]`
  on line 39
- **THEN** the map lists `index` as a method of `OrderController` from line 35 to line 58

#### Scenario: A trait and an enum

- **WHEN** a file declares a trait `HasTotals` with a method `total` and an enum `Status` with a method `label`
- **THEN** `HasTotals` is a trait, `Status` is an enum and each method names its container

#### Scenario: A method of an anonymous class

- **WHEN** a migration returns `new class extends Migration` with a method `up`
- **THEN** the map lists `up` as a method with its own lines, so a finding that names it can be verified

#### Scenario: A private method

- **WHEN** a class declares one `private` method and one method with no visibility word
- **THEN** the `private` method is not exported and the other one is

### Requirement: PHP names resolve as PHP resolves them

A PHP name SHALL resolve by its file's `namespace` and `use` statements. An unqualified class name SHALL resolve to an
import or to the current namespace, never to the global namespace. An unqualified function or constant SHALL fall back
to the global one. Class, function and method names SHALL match in any letter case.

#### Scenario: Grouped imports

- **WHEN** a file writes `use App\Services\{OrderService, Billing\InvoiceService as Invoices};` and
  `use function App\Support\money;`
- **THEN** `OrderService`, `Invoices` and a call of `money()` resolve to the declarations those statements name

#### Scenario: A class of the current namespace

- **WHEN** a file of the namespace `App\Reports` uses `Collection` with no import, and Laravel's `Collection` is known
- **THEN** the name is `App\Reports\Collection` and no rule reads it as Laravel's class

#### Scenario: A function of the global namespace

- **WHEN** a namespaced file calls `file_get_contents($url)` and the project declares no function of that name in the
  namespace
- **THEN** the call is PHP's own function
- **AND** a call of a function that the namespace does declare resolves to the project's function

#### Scenario: Two namespaces in one file

- **WHEN** a file declares two `namespace` blocks, each with its own `use` statements
- **THEN** each name resolves by the statements of its own block alone

### Requirement: PHP classes resolve through Composer's autoload rules

A class name SHALL resolve to selected files alone by the `autoload` and `autoload-dev` rules of `composer.json`: the
longest PSR-4 prefix and each of its folders, shorter prefixes, then PSR-0. The file's own project SHALL decide first,
then the projects it requires, then every other one. A class that no rule finds SHALL resolve to the one selected file
that declares it.

#### Scenario: The longest prefix

- **WHEN** `composer.json` maps `App\` to `app/` and `App\Billing\` to `modules/billing/src/`
- **THEN** `App\Billing\Invoice` resolves to `modules/billing/src/Invoice.php`
- **AND** `App\Models\Order` resolves to `app/Models/Order.php`

#### Scenario: One prefix with several folders

- **WHEN** a framework's `composer.json` maps `Illuminate\Support\` to four folders and `Illuminate\` to one
- **THEN** each class resolves to the folder that holds its file

#### Scenario: PSR-0 and classmap

- **WHEN** a library maps `Legacy_` by PSR-0 to `lib/` and lists `database/` under `classmap`
- **THEN** `Legacy_Order_Total` resolves to `lib/Legacy/Order/Total.php`
- **AND** a class in a file of `database/` resolves to the file that declares it

#### Scenario: Two projects with one class name

- **GIVEN** `apps/shop` and `apps/admin` each declare `App\Models\Order`, and `apps/shop` requires `acme/catalog`,
  whose `composer.json` is in `packages/catalog`
- **WHEN** a file of `apps/shop` uses `App\Models\Order` and `Acme\Catalog\Product`
- **THEN** `Order` resolves to the file of `apps/shop` and `Product` to the file of `packages/catalog`

#### Scenario: A project with no Composer file

- **WHEN** a WordPress plugin has no `composer.json` and one selected file declares the class it uses
- **THEN** the name resolves to that file

#### Scenario: An ambiguous class

- **WHEN** two selected files declare the class and no rule prefers one
- **THEN** the file references each candidate, up to eight, and records no call

#### Scenario: A missing or generated class

- **WHEN** a file imports `App\Generated\OrderClient`, the project maps `App\` and no selected file holds the class
- **THEN** the import is recorded as unresolved with the reason that the class is generated or missing

#### Scenario: A class outside the selection

- **WHEN** a file imports `GuzzleHttp\Client`
- **THEN** the map records a package use and no unresolved import

### Requirement: PHP require and include paths link files

The reader SHALL resolve a `require` or `include` path built from literals, `__DIR__`, `dirname`, Laravel's path helpers
and constants that hold a folder. A relative path SHALL be tried from the file's own folder, then from its project's
root. A path that can change, or that names no selected file, SHALL give no edge and no unresolved import.

#### Scenario: A path from the file's own folder

- **WHEN** a script writes `require_once dirname(__FILE__, 2) . '/lib/orders.php'` and `require __DIR__ . '/boot.php'`
- **THEN** the script references both files
- **AND** a function that `lib/orders.php` declares resolves from the script's calls

#### Scenario: WordPress constants

- **WHEN** one file defines `ABSPATH` as `__DIR__ . '/'` and `WPINC` as `'wp-includes'`, and another requires
  `ABSPATH . WPINC . '/post.php'`
- **THEN** the second file references `wp-includes/post.php`
- **AND** a constant that two files define with different folders resolves nothing

#### Scenario: A constant that names another one

- **WHEN** a plugin defines `SHOP_FILE` as `__FILE__` and `SHOP_FOLDER` as `dirname(SHOP_FILE)`, and requires
  `SHOP_FOLDER . '/orders.php'`
- **THEN** the plugin references `orders.php` in its own folder
- **AND** the same holds if a file that is read later defines the first constant

#### Scenario: A path that can change

- **WHEN** a file writes `require $template` or `include "pages/{$page}.php"`
- **THEN** the map records no reference and no unresolved import for it

#### Scenario: Composer's own loader

- **WHEN** a script requires `__DIR__ . '/../vendor/autoload.php'`
- **THEN** the map records no reference and no unresolved import for it

### Requirement: A split read keeps PHP's edges

If the files of a selection are read in separate batches, a PHP class SHALL still resolve by its autoload path, and a
function SHALL still resolve to a file that Composer's `files` rule loads. A split read SHALL yield no candidate that a
whole read does not, unless a file outside the batch turns on Laravel's automatic eager loading, declares another
method that a called one can stand for, or holds the only proof that a value is fixed.

#### Scenario: A class in another batch

- **GIVEN** `OrderController.php` uses `App\Services\OrderService`, and the two files are read in separate batches
- **WHEN** only `OrderService.php` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `OrderController.php`

#### Scenario: A helper function that Composer loads

- **WHEN** `composer.json` lists `app/helpers.php` under `files` and a file of another batch calls `money()`, which
  `app/helpers.php` declares
- **THEN** the file references `app/helpers.php` and lists the call

#### Scenario: Links that end at their batch

- **WHEN** a class is found only by its declaration, a function sits in a file that no `files` rule loads, or a
  receiver's class is outside the batch
- **THEN** the split read records no edge and no candidate that depends on it
- **AND** a whole read of the same snapshot records them

### Requirement: A PHP call names a declaration that the reader found

The map SHALL record a PHP call only if the reader found the declaration of the called name in the resolved file, or in
a parent class or trait that a selected file of the batch declares. A call found in a parent or a trait SHALL name that
file, and the calling file SHALL reference it. A call on an interface SHALL name the interface's file.

#### Scenario: A promoted constructor parameter

- **WHEN** a controller declares `public function __construct(private OrderService $orders)` and calls
  `$this->orders->total($id)` on line 31, and `OrderService.php` declares `total`
- **THEN** the controller's entry references `OrderService.php` and lists the call with its line
- **AND** the entry of `OrderService.php` lists the controller as a caller

#### Scenario: A method of a parent class or a trait

- **WHEN** `$order->markPaid()` is called and only the trait `Payable`, which `Order` uses, declares `markPaid`
- **THEN** the call names `markPaid` and the trait's file, and the calling file references that file

#### Scenario: A method that no selected file declares

- **WHEN** code calls `Order::whereStatus('open')`, which Laravel handles through `__callStatic`, and `$order->save()`,
  which the framework's class declares
- **THEN** the map records neither call
- **AND** the file still references the file that declares `Order`

#### Scenario: A class that is created

- **WHEN** code writes `new OrderTotals($order)`
- **THEN** the call names `OrderTotals` and the file that declares it

#### Scenario: A callable that names a method

- **WHEN** a route file writes `[OrderController::class, 'index']`
- **THEN** the route file references `OrderController.php` and records no call

### Requirement: Facades and class aliases are re-exports

A call through an application facade SHALL name the method with the facade file's path, and the facade file SHALL
reference the class behind it. The class SHALL come from an accessor that returns `X::class` or a string that one
literal container binding maps to a class. A name that `class_alias` or `config/app.php` declares SHALL be recorded
under the aliased class with the declaring file's path. A framework facade SHALL be a package use.

#### Scenario: A facade with a class accessor

- **GIVEN** `app/Facades/Totals.php` extends Laravel's `Facade` and returns `OrderTotals::class` from
  `getFacadeAccessor()`
- **WHEN** a controller calls `Totals::forOrder($order)`
- **THEN** the call names `forOrder` with the path of `app/Facades/Totals.php`
- **AND** the facade's entry references the file that declares `OrderTotals`

#### Scenario: A facade with a string accessor

- **WHEN** the accessor returns `'totals'` and one provider binds `'totals'` to `OrderTotals`
- **THEN** the facade's entry references the file of `OrderTotals`
- **AND** two bindings of `'totals'` to different classes give no reference

#### Scenario: A class alias

- **GIVEN** `bootstrap/aliases.php` calls `class_alias(App\Services\OrderService::class, 'Orders')`
- **WHEN** a script calls `Orders::total($id)`
- **THEN** the call names `OrderService` with the path of `bootstrap/aliases.php`
- **AND** an entry of the `aliases` list of `config/app.php` gives the same result with that file's path

#### Scenario: A real-time facade

- **WHEN** a file imports `Facades\App\Services\OrderTotals` and calls `OrderTotals::forOrder($order)`
- **THEN** the call names `forOrder` and the file of `App\Services\OrderTotals`

#### Scenario: A framework facade

- **WHEN** a file calls `Illuminate\Support\Facades\Cache::get('totals')`
- **THEN** the call is a use of the framework's package and no call of a selected file
- **AND** in a file with no namespace, the short name `Cache` counts as the same facade if no selected file declares
  that class

### Requirement: A PHP receiver takes its type from a declaration

The reader SHALL type a PHP receiver only from a declaration or a rule file. A declaration is a typed parameter or
property, a `@var`, `@param` or `@return` comment, `new`, a static call of a class, a container read of `X::class` or
the return type of a resolved method. A rule file names what a library's members and functions give. A `foreach`
variable and the parameter of a collection's closure SHALL take the element type of their source.

#### Scenario: Rows of an Eloquent query

- **WHEN** code reads `$orders = Order::where('status', 'open')->latest()->get()` and then
  `foreach ($orders as $order)`
- **THEN** `$orders` holds rows of `Order` and `$order` has the type `Order`

#### Scenario: Rows that a repository returns

- **WHEN** `OrderRepository::open()` returns `Order::with('customer')->get()` and a controller loops over
  `$this->orders->open()`
- **THEN** the loop variable has the type `Order` with `customer` loaded

#### Scenario: A comment gives the element type

- **WHEN** a parameter `array $orders` has the comment `@param Order[] $orders` or `@param Collection<int, Order>`
- **THEN** a `foreach` variable over `$orders` has the type `Order`
- **AND** `Collection<int, Order|Customer>` gives `Order` too, because a union takes its first class

#### Scenario: An object that a library's method returns

- **WHEN** code calls `getDoctrine()`, `getEntityManager()` or `getPdo()` on any object, or `getManager()` or
  `getConnection()` on an entity manager
- **THEN** the result has the type of the manager, the connection or the `PDO` object that the method returns
- **AND** a query through it counts for Performance and for Security

#### Scenario: A receiver with no declaration

- **WHEN** a variable named `$orderRepository` has no declaration that gives it a type
- **THEN** the reader supplies no candidate and records no call for its uses

### Requirement: PHP checks use existing names

The reader SHALL supply PHP candidates with their existing check names, subjects, paths and lines, each from a resolved
type, a function or the text of a query, and never from a method name alone. It SHALL distinguish executable syntax
from strings, comments and HTML. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that
register a route or run a query.

#### Scenario: A line that looks like a route or a query

- **WHEN** a file calls `$request->get('/orders')`, `Cache::get('orders')`, `config()->get('app.name')`,
  `Route::get('/orders', [OrderController::class, 'index'])` and `DB::select($sql)`
- **THEN** its map entry lists the `Route::get` line as a route and the `DB::select` line as a query
- **AND** it lists no other line as either

#### Scenario: Routes of other frameworks

- **WHEN** a Symfony controller has `#[Route('/orders')]`, a Slim script calls `$app->get('/orders', $list)` on Slim's
  `App` and a WordPress plugin calls `register_rest_route('shop/v1', '/orders', $options)`
- **THEN** the map lists each line as a route

#### Scenario: Code that handles a request with no route

- **WHEN** a selection holds a CodeIgniter controller, a Laravel listener that is not queued, a script that reads
  `$_GET['page']` outside every function and a WordPress shortcode
- **THEN** the map lists the line of each class, of that read and of `add_shortcode` as a route
- **AND** a queued listener, a console controller, a service and a function that reads `$_GET` get no route line
- **AND** a file that registers a route itself lists only the routes that it registers

#### Scenario: Model calls

- **WHEN** code calls openai-php, Prism, LLPhant, `laravel/ai`, Anthropic's SDK, Gemini, the Bedrock runtime, Symfony
  AI, Neuron or the AI client of WordPress 7 through a client, an agent, a facade or a function of that library
- **THEN** the reader supplies `modelCall` at each call that sends a request
- **AND** a method of the same name on another class supplies none

#### Scenario: Workers and schedules

- **WHEN** a class implements Laravel's `ShouldQueue`, a file schedules a job, a class or method has Symfony's
  `#[AsMessageHandler]` or a script registers a queue consumer
- **THEN** the reader supplies `workerQueue` at that declaration or call
- **AND** the map lists the line under `jobs` for every inspection kind

#### Scenario: Quality structure

- **WHEN** a PHP method runs past the length limit and a PHP function reaches the nesting limit
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a PHP file is parsed
- **THEN** its text rule candidates are the `release` matches alone

#### Scenario: A namespace that is named like a release

- **WHEN** files are `app/Deployment/Plan.php` and `deploy/production.php`, and each runs
  `exec('kubectl apply -f app.yml')`
- **THEN** only the second yields a `release` candidate

### Requirement: The text of a query proves a PHP query

A call SHALL count as a query on any object if one of its arguments is the text of a query and its name holds a word
such as `query`, `execute` or `getOne`, in any letter case. A call that prepares a query SHALL count for Security and
never for a loop. If only the text proves the query, the call SHALL yield `unboundedRead` only if it reads a whole
table.

#### Scenario: An object with no declaration

- **GIVEN** a script gets `$connection` from another file
- **WHEN** it calls `$connection->query("select * from orders where name = '$name'")`,
  `$connection->getOne("select id from orders where name = '$name'")` and its own `shop_query` with such a text
- **THEN** each yields `rawQuery`, and each yields `loopQuery` inside a loop

#### Scenario: A text that only starts like a query

- **WHEN** code calls `translate("Select a page from the list of $name")` or
  `$log->info("Delete file from import $name")`
- **THEN** neither yields a candidate

#### Scenario: A whole table and a few rows

- **WHEN** code calls `$connection->getAll('SELECT * FROM orders')` and
  `$connection->query('SELECT * FROM photos WHERE order_id = ' . (int) $id)`
- **THEN** only the first yields `unboundedRead`

### Requirement: PHP database checks read relations and bounds

The reader SHALL supply `loopQuery` for a query, a write or a lazy relation read inside a loop or a per-element closure,
and `unboundedRead` for a read of rows with no limit. It SHALL know Eloquent, Laravel's query builder, Doctrine, PDO,
mysqli, WordPress and the queries of the frameworks below. A relation that is already loaded SHALL stay clear. Code that
sets up a database SHALL get neither check.

#### Scenario: A lazy Eloquent relation

- **WHEN** a loop over rows of `Order` reads `$order->customer->name`, and `Order` declares `customer()` with
  `belongsTo(Customer::class)`
- **THEN** the database subject receives `loopQuery` at the line of the read
- **AND** `$orders->each(fn ($order) => $order->customer->name)` gives the same result

#### Scenario: A relation that is loaded

- **WHEN** the rows come from `with('customer')`, `with(['customer' => $filter])`, `load`, `loadMissing`,
  `fresh('customer')` or the model's `$with`, or an application turns on automatic eager loading
- **THEN** the read of `customer` yields no `loopQuery`
- **AND** a read of `items`, which the query did not load, still yields one unless automatic loading is on
- **AND** `with('items.product')` clears `items` and the `product` of each item

#### Scenario: Batched reads

- **WHEN** code reads rows with `chunk`, `chunkById`, `lazy` or `lazyById`
- **THEN** the read yields no `unboundedRead` and no `loopQuery`
- **AND** a lazy relation inside a loop over `cursor()` yields `loopQuery`, because `cursor` loads no relation ahead

#### Scenario: Eloquent reads with no limit

- **WHEN** code calls `Order::all()` or `Order::where('status', 'open')->get()`
- **THEN** each call yields `unboundedRead`
- **AND** a query with `limit`, `take`, `forPage`, `first`, `paginate`, `simplePaginate`, `cursorPaginate` or a
  `whereIn` list yields none
- **AND** neither does a query text that looks one row up by its key, such as `SELECT * FROM orders WHERE id = ?`

#### Scenario: Reads with no limit in other frameworks

- **WHEN** code calls `$this->orders->findAll()` on a CodeIgniter model, `Order::find()->all()` on a Yii record or
  `$this->Orders->find()->all()` on a CakePHP table
- **THEN** each call yields `unboundedRead`
- **AND** `findAll(20)`, `find()->limit(20)->all()` and a read in a function that calls `$query->setLimit(20)` yield
  none
- **AND** the reader knows the queries of CakePHP from version 2 on, CodeIgniter 3 and 4, Drupal, Hyperf, Joomla,
  Laminas and Zend, Magento, Moodle, Nette, Nextcloud, October and Winter, ThinkPHP, TYPO3, Yii 1 and 2, Medoo, MongoDB
  and Eloquent outside Laravel

#### Scenario: A class that a framework finds by a name

- **GIVEN** a CakePHP project declares `OrdersTable`, a Yii 1 project the record `Order` and a Magento module the model
  `Order` with a database resource
- **WHEN** a loop runs `$this->Orders->find()->all()` in a CakePHP controller, `Order::model()->findAll()` in Yii 1 or
  `$this->orderFactory->create()->load($id)` in Magento
- **THEN** each call yields `loopQuery`
- **AND** `first()` limits only its own chain, so another `find()->all()` of the function yields `unboundedRead`

#### Scenario: A framework that the repository holds

- **WHEN** a repository holds CodeIgniter's own classes, and a model that extends its `CI_Model` runs
  `$this->db->get('orders')` in a loop
- **THEN** the call yields `loopQuery`, as it does if the framework is outside the selection
- **AND** the text `'orders'` names no class `Orders`

#### Scenario: The same method on another object

- **WHEN** a loop calls `Http::get($url)`, `Cache::get($key)`, `$request->get('page')` or `$collection->all()`
- **THEN** none of them yields `loopQuery` or `unboundedRead`

#### Scenario: Doctrine

- **WHEN** code calls `findAll()`, `findBy($criteria)` with no limit or `getResult()` on a query with no
  `setMaxResults`
- **THEN** each yields `unboundedRead`
- **AND** a getter of a `#[ORM\OneToMany]` or `#[ORM\ManyToOne]` property inside a loop over entities yields
  `loopQuery`
- **AND** a relation with `fetch: 'EAGER'`, a query that joins and selects the relation and
  `$order->getCustomer()->getId()` yield none

#### Scenario: Writes in a loop

- **WHEN** a loop calls `$order->save()`, `$pdo->exec($sql)`, `$statement->execute()` or `$entityManager->flush()`
- **THEN** each yields `loopQuery`
- **AND** a `flush()` that runs only for every hundredth row yields none

#### Scenario: Code that sets up a database

- **WHEN** a seeder, a model factory, a migration, a settings migration, or a repair step, an upgrade wizard or a patch
  of a listed framework reads or writes rows in a loop
- **THEN** the reader supplies no Performance candidate for it, because a migration that has run cannot be changed

#### Scenario: A property that only gets a value

- **WHEN** a loop over rows of `Order` writes `$order->customer = null`
- **THEN** the line yields no `loopQuery`
- **AND** `$order->customer->name = 'x'` yields one, because it reads `customer` first

### Requirement: PHP rows know which relations are loaded

The reader SHALL follow the loaded relations of PHP rows from the query to each use. A row that only a declaration types
SHALL bring each relation that the file of the declaration loads anywhere. A row that a route finds SHALL bring none. If
the reader cannot read which relations a call loads, all of them SHALL count as loaded.

#### Scenario: Rows of a declared type

- **GIVEN** a method takes `@param Collection<int, Order> $orders`, and another method of the file calls
  `Order::with('customer')`
- **WHEN** a loop over `$orders` reads `$order->customer->name` and `$order->items`
- **THEN** only the read of `items`, which the file loads nowhere, yields `loopQuery`

#### Scenario: A row from a route

- **WHEN** a public action of a controller or the closure of a route takes `Order $order` and loops over
  `$order->items`
- **THEN** a read of `$item->product` in the loop yields `loopQuery`
- **AND** so does the same read in a template or an API resource that gets `$order`

#### Scenario: Relations that code loads or sets later

- **WHEN** a model's method calls `$this->loadMissing('items.product')`, code calls `setRelation('customer', $customer)`
  on rows of a list or a relation is declared with `chaperone()`
- **THEN** a read of those relations in a loop of the same file yields no `loopQuery`

#### Scenario: Code that asks before it reads

- **WHEN** a function calls `$order->relationLoaded('customer')` and reads `$order->customer` in a loop, or a loop reads
  `$order->items_count ?? $order->items()->count()`
- **THEN** neither line yields `loopQuery`

#### Scenario: A relation that each round loads

- **WHEN** a loop calls `$order->loadMissing('customer')` on rows whose query loaded no relation
- **THEN** the call yields `loopQuery`
- **AND** it yields none if the query loaded `customer`

### Requirement: A PHP loop counts only if it repeats over data

A loop over a list that the code writes itself SHALL give no `loopQuery`, because the list does not grow with the data.
A list that code adds to SHALL count as data. A loop over batches of rows SHALL give none, and the condition of a
`while` SHALL count as code before the loop.

#### Scenario: A list in the code

- **WHEN** a loop with a query runs over an array of literals, a constant that holds one, the `cases()` of an enum of
  the repository or `collect(...)` of such a list
- **THEN** the query yields no `loopQuery`

#### Scenario: A list that code fills

- **WHEN** code writes `$ids = [];`, adds `$ids[] = $row->id` in one loop and runs a query for each of them in another
- **THEN** the query yields `loopQuery`
- **AND** so it does if a method of a class adds to a list that a property holds, or a call such as `array_push` changes
  the list
- **AND** so it does if the list starts as `collect()` and `push` adds to it

#### Scenario: Batches

- **WHEN** a loop over `array_chunk($ids, 500)` or `$rows->chunk(500)` runs one query for each part
- **THEN** the query yields no `loopQuery`

#### Scenario: A loop that looks for a free name

- **WHEN** code writes `while (Order::where('number', $number)->exists())`
- **THEN** the condition yields no `loopQuery`

### Requirement: A PHP loop counts a query one method down

A call in a loop over data SHALL yield `loopQuery` if the called function or method of the repository runs a query in
its own body. The candidate SHALL have the line of the call and SHALL name the path and the line of the query. If
several methods can run, at least half of them SHALL hold a query. A query two methods down SHALL NOT count.

#### Scenario: A method of a repository

- **WHEN** a `foreach` calls `$this->customers->find($id)`, and `CustomerRepository::find` returns `Customer::find($id)`
- **THEN** the call yields `loopQuery` at its line, with the path and the line of the query
- **AND** it yields none if `find` only calls another method that holds the query, or if the call is outside a loop

#### Scenario: Several classes behind one call

- **WHEN** the called method belongs to an interface, an abstract class or a class that others extend
- **THEN** the call yields `loopQuery` only if at least half of the methods that can run hold a query

#### Scenario: A method that keeps its rows

- **WHEN** the called method uses a cache, or holds the query in a closure that it returns or stores
- **THEN** the call yields no `loopQuery`

### Requirement: A PHP repository leads to the rows of its model

The reader SHALL follow a repository to its model, whether the project writes its base class or takes it from
`prettus/l5-repository`. Each call on a repository of that package SHALL start a query of its own. An object of a model
SHALL pass a method that the model does not declare on to a new query, as Eloquent does.

#### Scenario: A repository of a package

- **GIVEN** `OrderRepository` extends the package's `BaseRepository`, and its `model()` returns `Order::class`
- **WHEN** a loop calls `$this->orders->find($id)`, and code calls `$this->orders->limit(5)->get()` and then
  `$this->orders->all()`
- **THEN** `find` yields `loopQuery` and only `all()` yields `unboundedRead`
- **AND** a loop over `$this->orders->paginate(20)` that reads `$order->customer` yields `loopQuery`

#### Scenario: An interface with one class behind it

- **WHEN** `model()` returns an interface that one model implements, or code asks for an interface that one repository
  implements
- **THEN** the rows have the type of that model
- **AND** if several classes implement the interface or one that extends it, no relation read of the rows yields a
  candidate
- **AND** none does if several entities of Doctrine name one repository class

#### Scenario: A repository that the project writes

- **WHEN** a base class holds `protected Model $model`, and its method `find` returns `$this->model->find($id)`
- **THEN** a loop that calls `find` on a repository below it yields `loopQuery`
- **AND** `$this->model->all()` yields `unboundedRead`

#### Scenario: A query builder of a package

- **WHEN** a loop over `QueryBuilder::for(Order::class)->paginate(20)` of `spatie/laravel-query-builder` reads
  `$order->customer`
- **THEN** the read yields `loopQuery`
- **AND** it yields none after `QueryBuilder::for(Order::with('customer'))` or `allowedIncludes('customer')`

#### Scenario: A collection that names no model

- **WHEN** a method takes `Illuminate\Database\Eloquent\Collection $records` and deletes each record in a loop
- **THEN** the call of `delete` yields `loopQuery`

### Requirement: PHP request and fan-out checks read real limits

The reader SHALL supply `blockingRequest` for an HTTP request, a remote file read or a sleep that runs in request code,
and `unboundedRead` under Concurrency and jobs for concurrent work over input with no limit. A queued job, a console
command, a schedule, a seeder and a migration SHALL NOT be request code. Only a real limit SHALL clear a fan-out.

#### Scenario: An outgoing request in a controller

- **WHEN** a controller that a route reaches calls Guzzle's `request`, `Http::post`, Symfony's
  `HttpClientInterface::request`, `curl_exec`, `SoapClient` or the web client of another framework above
- **THEN** each yields `blockingRequest`
- **AND** the same call in a class that implements `ShouldQueue` or extends `Command` yields none

#### Scenario: A service behind a queued job

- **WHEN** a controller dispatches a queued job and only the job calls a service that sends an HTTP request
- **THEN** the finding pass gets no `blockingRequest` for the service
- **AND** it gets one if the controller calls the service itself

#### Scenario: A remote file

- **WHEN** a controller calls `file_get_contents('https://rates.example/today')` and
  `file_get_contents(storage_path('app/rates.json'))`
- **THEN** the first call yields `blockingRequest` and the second yields none

#### Scenario: A pool with no limit

- **WHEN** `Http::pool` or `Http::batch` starts a request for each element of a collection and sets no concurrency
- **THEN** the call yields `unboundedRead` under Concurrency and jobs
- **AND** `Http::pool($requests, concurrency: 5)`, `Http::batch($requests)->concurrency(5)` and a pool over a literal
  list yield none

#### Scenario: Guzzle promises

- **WHEN** code passes promises that it started for each element of a collection to `Utils::unwrap` or `Utils::settle`
- **THEN** the call yields `unboundedRead` under Concurrency and jobs
- **AND** Guzzle's `Pool` and `EachPromise` yield none, because they limit the requests in flight

### Requirement: PHP Security checks treat constants as literals

The reader SHALL supply the existing Security checks for PHP operations whose operand can change. A literal, a constant,
a setting, a number, a value escaped for that operation and a result that the read shows to be fixed SHALL stay clear. A
migration, a seeder and a factory SHALL yield no Security candidate. An observation SHALL name the operation and never
show an argument.

#### Scenario: A query built from a value

- **WHEN** text that holds a variable reaches `DB::select`, `whereRaw`, `orderByRaw`, `PDO::query`, `mysqli_query`,
  Doctrine's `createQuery` or `$wpdb->get_results`
- **THEN** each yields `rawQuery`
- **AND** the same call with a literal, with bound values or with `$wpdb->prepare(...)` yields none

#### Scenario: A condition that takes a text or a list

- **WHEN** a Yii query gets `where("name = '$name'")`, `where($condition)` or `where(['name' => $name])`
- **THEN** only the first call yields `rawQuery`, because the code builds its text

#### Scenario: A condition that a builder writes

- **WHEN** a query of Doctrine, DBAL, TYPO3 or Nextcloud gets `$query->expr()->eq('name', $name)` as its condition
- **THEN** it yields `rawQuery`, because the builder puts the value into the text of the query
- **AND** `':name'`, `literal($name)` and `createNamedParameter($name)` in the place of the value yield none
- **AND** `in('id', $ids)` of Doctrine's ORM yields none, because it quotes each value, and neither does CakePHP's
  builder, because it binds them

#### Scenario: Shell commands and code

- **WHEN** a value reaches `exec`, `shell_exec`, backticks, `Process::fromShellCommandline`, Laravel's
  `Process::command`, `eval`, `unserialize`, a changing `include` path or `extract($_GET)`
- **THEN** Security receives `shellCommand` or `dynamicCode` for each
- **AND** `escapeshellarg($name)`, `unserialize($data, ['allowed_classes' => false])` and `assert($value)` stay clear
- **AND** `unserialize($data, ['allowed_classes' => true])` yields `dynamicCode`, because it allows every class

#### Scenario: Code that the request names

- **WHEN** a script calls `$_GET['action']()`, `$page->$action()`, `Page::$action()` or `new $action($id)`, and
  `$action` holds a value of the request
- **THEN** each yields `dynamicCode`, because the visitor chooses the code that runs
- **AND** the same calls with a name that the code sets itself yield none

#### Scenario: Files and requests

- **WHEN** a value reaches `Storage::get`, `file_put_contents`, `response()->download`, `Http::get`, `curl_init` or the
  web client of Drupal, Joomla, Nextcloud, TYPO3, WordPress or Yii
- **THEN** Security receives `fileSystemPath` or `requestUrl` for each
- **AND** a request with a constant scheme and host yields none

#### Scenario: A picture, an archive or an XML file

- **WHEN** `getimagesize`, `ZipArchive::extractTo`, `DOMDocument::load` or `new DirectoryIterator` gets a path with
  `$_GET['photo']` or with a column of a row
- **THEN** each yields `fileSystemPath`
- **AND** the same call with any other path yields none, because code reads most of these files from a path of its own

#### Scenario: The host of a client

- **WHEN** `Http::baseUrl(...)`, Guzzle's `base_uri` option or `fsockopen` gets a host that a row holds or the request
  names
- **THEN** each yields `requestUrl`
- **AND** the same call with any other variable yields none, because most clients get their address from a setting

#### Scenario: A configured address or folder

- **WHEN** a request goes to `$this->baseUrl . '/orders/' . $id`, `self::HOST . '/orders/' . $id` or `'/orders/' . $id`,
  or through `wp_safe_remote_get($url)`, and code reads the file `$this->folder . '/settings.json'`
- **THEN** none of them yields a candidate
- **AND** `'http://' . $host . '/orders'`, `'https://api.example.com' . $path` and `$this->folder . $name` each yield
  one
- **AND** so do `$request->site . '/orders'` and `url($request->input('site'))`, because the visitor chooses the host
- **AND** so does `$scheme . '://' . $_GET['host']`, while `$scheme . '://api.example.com/' . $id` yields none

#### Scenario: A result that cannot change

- **WHEN** a query text holds the result of a method that returns a number or one of up to three fixed values, an enum's
  `value`, a row's `id`, `config('app.table')` or the argument of `%d` in a `sprintf` format
- **THEN** the query yields no candidate
- **AND** neither does a query with a property that its class gives fixed values alone
- **AND** such a query yields one if the class sets the property on another object, if some file gives a public property
  of its name a value that can change, or if a browser can set it, as every public property of a Livewire component

#### Scenario: A name that says a query value is safe

- **WHEN** a query text holds `$connection->escapeString($name)`, `$connection->quote($name)`, `$settings->tableName` or
  `$this->table_prefix`
- **THEN** the query yields no candidate, no matter what the object is
- **AND** a query text with `$request->table` yields one, because the visitor chooses the table

#### Scenario: A fixed file in a folder that can change

- **WHEN** code includes `$root . '/includes/header.php'` or writes `$folder . '/cache/orders.json'`
- **THEN** neither yields a candidate
- **AND** `$_GET['root'] . '/includes/header.php'` and `$folder . '/cache/' . $name` each yield one

#### Scenario: A file that a visitor or a row names

- **WHEN** code moves an upload to `'uploads/' . basename($_FILES['photo']['name'])`, or reads the path in a column of a
  fetched row
- **THEN** each yields `fileSystemPath`
- **AND** a move to `'uploads/' . (int) $_GET['id'] . '.jpg'` yields none

#### Scenario: A value straight from a request

- **WHEN** the value that a Security check finds holds `$_GET['sort']`, `$request->input('sort')`,
  `getenv('HTTP_X_SORT')`, `filter_input(INPUT_GET, 'sort')`, `file_get_contents('php://input')` or another value that
  the visitor sent
- **THEN** the candidate says that it uses request data
- **AND** `filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT)` counts as a number, and as the value of its `default`
  option if the code writes one
- **AND** a candidate with a function's parameter or with `$request->user()->name` does not say so

#### Scenario: What another server or a queue sends

- **WHEN** `json_decode` reads the body of an HTTP client's response or a job from Redis, and one of its fields reaches
  a query, a command, a path, an address or `new HtmlString(...)`
- **THEN** each yields the check of its operation, and so does an item of a list in it

#### Scenario: A sum of two lists

- **WHEN** a script reads `$input = $_GET + $_POST`, `$options += $_POST` or `$request->all() + $defaults`, and an item
  of the list reaches a query, a command or an `echo`
- **THEN** each yields a candidate that says it uses request data
- **AND** `echo $_GET['page'] + 1` yields none, because the sum is a number

#### Scenario: A function that undoes an escape

- **WHEN** code deletes `'/srv/files/' . urldecode(basename($_GET['file']))` or prints
  `htmlspecialchars_decode(htmlspecialchars($_GET['name']))`
- **THEN** each yields a candidate
- **AND** `basename(urldecode($_GET['file']))` yields none, because the escape comes last

#### Scenario: An escape for another place

- **WHEN** code runs `call_user_func(basename($_POST['callback']))`, `exec('ls ' . escapeshellcmd($_GET['folder']))` or
  `mail(...)` with `'-f' . escapeshellarg($_POST['from'])` as its fifth argument
- **THEN** each yields a candidate, because the escape does not fit the operation
- **AND** `include '/srv/pages/' . sanitize_key($_POST['page']) . '.php'` yields none

#### Scenario: A value for its place in a page

- **WHEN** a page prints `json_encode($_GET['name'])` in its html, between the quotes of an attribute or with
  `JSON_UNESCAPED_SLASHES` and no `JSON_HEX_TAG` in a `<script>`, or `strip_tags($_GET['name'])` between the quotes of
  an attribute, or either one in quotes inside a `<script>`
- **THEN** each yields `rawHtml`
- **AND** so does a script that only prints `json_encode($_GET['name'])`, because PHP sends it as a page
- **AND** JSON in a `<script>`, with `JSON_HEX_TAG` in the html, with `JSON_HEX_APOS` between single quotes or in a file
  that sends `application/json`, and `strip_tags` between two tags yield none

#### Scenario: A page's address as a path

- **WHEN** `include`, `parse_ini_file`, `imagecreatefromjpeg` or `DOMDocument::load` gets
  `$scheme . '://' . $_GET['host'] . '/shop.ini'`
- **THEN** the `include` yields `dynamicCode` and each other call yields `requestUrl`

#### Scenario: Code that sets up a database

- **WHEN** a migration runs `DB::statement` with a text that holds `$this->table`
- **THEN** Security receives no candidate for it

#### Scenario: Output with no escape

- **WHEN** a script prints `<?= $_GET['name'] ?>` and another builds `new HtmlString($body)`
- **THEN** each yields `rawHtml`
- **AND** `<?= htmlspecialchars($_GET['name']) ?>` and an `echo` of a value that is no request value yield none

#### Scenario: Request data that a function passes on

- **WHEN** a script prints `trim($_GET['name'])`, `$title . trim($_GET['name'])`, an item of `$_POST['notes']` in a loop
  or `strip_tags($_GET['note'], '<b>')`, or ends with `die("No page {$_GET['page']}")`
- **THEN** each statement yields one `rawHtml`
- **AND** `intval($_GET['page'])`, `strip_tags($_GET['note'])` and the result of a method such as
  `$request->input('name')` yield none

#### Scenario: A response as a page

- **WHEN** code builds `response('<b>' . $order->note . '</b>')` or Symfony's `new Response($request->input('name'))`,
  or writes such a value to the body of a PSR-7 response
- **THEN** each yields `rawHtml`
- **AND** an escaped value, a value that no visitor sent and a response with a type such as `text/csv` yield none

### Requirement: A template loop is checked through the code that renders it

Code that renders a Blade or Twig template by a literal name SHALL reference the template's file, no matter which class
or closure holds it. A relation read on a loop variable of the template SHALL yield `loopQuery` only if a selected file
passes the template rows of a known model that did not load the relation. Raw output in a template SHALL yield
`rawHtml`.

#### Scenario: A lazy relation in a Blade loop

- **GIVEN** a controller returns `view('orders.index', ['orders' => Order::latest()->limit(50)->get()])`
- **WHEN** `resources/views/orders/index.blade.php` holds `@foreach ($orders as $order)` and
  `{{ $order->customer->name }}`
- **THEN** the template's line yields `loopQuery` for the database subject
- **AND** `Order::with('customer')` in the controller clears it

#### Scenario: A Twig loop

- **WHEN** a Symfony controller renders `order/index.html.twig` with rows of an entity and the template holds
  `{% for order in orders %}` and `{{ order.customer.name }}`
- **THEN** the template's line yields `loopQuery` if `customer` is a lazy relation that the query did not fetch

#### Scenario: A template with no known rows

- **WHEN** no selected file passes the loop's variable, or passes a value with no known type
- **THEN** the template's loop yields no `loopQuery`

#### Scenario: Two controllers render one template

- **WHEN** one controller passes rows with the relation loaded and another passes rows without it
- **THEN** the template's line yields `loopQuery`

#### Scenario: Code that is no controller

- **WHEN** rows reach a template through `Route::view`, a route closure, the `render` method of a Livewire component,
  the `content` or `build` method of a mailable, Symfony's `#[Template('order/index.html.twig')]` with a returned
  array, `renderView` or the `render` method of Twig's `Environment`
- **THEN** each file references the template, and its rows count as a controller's rows do

#### Scenario: Raw output

- **WHEN** a Blade file holds `{!! $order->note !!}` and a Twig file holds `{{ order.note|raw }}`
- **THEN** each line yields `rawHtml`
- **AND** `{{ $order->note }}` yields none

### Requirement: An API resource is checked through the code that passes it rows

A class that extends Laravel's `JsonResource` SHALL take the type of its rows from the code that passes them. A
relation read or a query of the row in the resource SHALL yield `loopQuery` only if a selected file passes the resource
a list of a known model that did not load the relation. A single row is no loop. `whenLoaded` SHALL stay clear.

#### Scenario: A list of rows with a lazy relation

- **GIVEN** `OrderResource::toArray` returns `['customer' => $this->customer->name]`
- **WHEN** a controller returns `OrderResource::collection(Order::latest()->paginate(50))` or calls
  `toResourceCollection()` on the rows
- **THEN** the resource's line yields `loopQuery` for the database subject
- **AND** `Order::with('customer')` in the controller clears it

#### Scenario: A resource inside a resource

- **WHEN** a resource that receives a list writes `new CustomerResource($this->customer)`
- **THEN** the line counts as a read of `customer`
- **AND** `CustomerResource::make($this->whenLoaded('customer'))` yields none

#### Scenario: A query of the row

- **WHEN** a resource that receives a list writes `$this->items()->count()`
- **THEN** the line yields `loopQuery`, because the resource runs it for each row

#### Scenario: A single row

- **WHEN** the only code that uses a resource is `new OrderResource($order)` or `$order->toResource()`
- **THEN** a relation read in the resource yields no `loopQuery`

#### Scenario: A resource that nothing selected uses

- **WHEN** no selected file passes rows to a resource, or a file passes a value with no known type
- **THEN** a relation read through `$this` in the resource yields no `loopQuery`
- **AND** if the read holds only a part of the selected PHP files, no relation read in the resource yields one and its
  other checks still run

#### Scenario: A parent that loads relations for a page

- **WHEN** the parent class of a resource calls `$models->loadMissing($relation)` with a name that the reader cannot
  read
- **THEN** a relation read in the resource yields no `loopQuery`
- **AND** `$models->loadMissing('customer')` in the parent clears only the reads of `customer`

#### Scenario: Many files that pass rows

- **WHEN** more than eight different sets of rows reach one template or one API resource
- **THEN** the file is checked with eight of them, and the read stays inside its time limit

### Requirement: PHP package uses and Composer rows come from the source reader

For Tech Stack the source reader SHALL return each use of a class or function from outside the selection with file,
line, bound name, full name and API. A use is a call on an object or on the class, a construction, or a call of a
function with a namespace. It SHALL return the rows of `composer.json` with their lines: the package's name, its
requirements for production and development and its PHP version. PHP's own names SHALL NOT be package uses.

#### Scenario: A class from a library

- **WHEN** a file imports `GuzzleHttp\Client` and calls `request` on a property of that type
- **THEN** the result holds one use with the full name `GuzzleHttp\Client`, the bound name `Client` and the api
  `request` at that line

#### Scenario: An alias and a grouped import

- **WHEN** a file writes `use Carbon\{Carbon as Date, CarbonPeriod};` and calls `Date::now()` twice
- **THEN** the result holds exactly those two uses under the name `Date`

#### Scenario: PHP's own classes

- **WHEN** a file uses `\DateTimeImmutable`, `\PDO` and `json_encode`
- **THEN** the result holds no package use for the three

#### Scenario: Code that is no use

- **WHEN** a file extends a class of a package, names it as a type or an attribute, reads its constant, calls a method
  that a class of the project inherits from it, or calls a function with no namespace such as `collect`
- **THEN** the result holds no use for that code
- **AND** a chain of calls that starts on a package's object gives one use, its first call

#### Scenario: A Composer file

- **WHEN** `composer.json` requires `php` at `^8.3`, `ext-redis`, `laravel/framework` at `^12.0` and
  `phpunit/phpunit` at `^11.5` for development, and sets `config.platform.php`
- **THEN** the result holds each requirement with its line, its group and its constraint as written, and both PHP
  versions

#### Scenario: A Composer file that cannot be read

- **WHEN** a `composer.json` is no valid JSON
- **THEN** the result holds no row for that file and every other file is still read
- **AND** Tech Stack reports the file as one that it couldn’t parse

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds PHP files and their `composer.json`
- **THEN** the result holds neither package uses nor Composer rows

### Requirement: A long name cannot multiply a result

In every language a symbol SHALL leave out the name of its container if that name is longer than 128 bytes. A PHP name
longer than 512 bytes SHALL read as an empty name, and an observation SHALL end after 256 bytes. The full names that the
reader builds for a PHP file, or for the exports of a Rust file, SHALL take at most ten times the file's own bytes. The
result of a file SHALL NOT grow with the length of a name times the number of its symbols.

#### Scenario: A class with a very long name

- **WHEN** a file declares a class whose name has 80,000 bytes and a thousand methods
- **THEN** the map still lists each method, and the result is smaller than the file

#### Scenario: An import with a long prefix

- **WHEN** one `use` statement of 160,000 bytes gives thousands of names the same prefix of 480 bytes
- **THEN** the names past ten times the file's bytes read as empty, and the file lists at most 256 missing imports
- **AND** every other file of the batch keeps its symbols and its edges

### Requirement: A search of the PHP reader has one limit

A search that can visit many values, names, types or files SHALL have one limit for the whole search, or read each
value of a file once. A limit SHALL count what the search reads and not what it finds. After the limit a relation SHALL
count as loaded, a class SHALL have no file, and a host SHALL count as one that can change. The search for request data
or a column of a row SHALL read the last 256 values of a text and give no lead for the values before them.

#### Scenario: Lists inside lists

- **WHEN** the data of a template, or the relations of `with(...)`, hold lists that spread the same list again and
  again, so that a few lines stand for millions of values
- **THEN** the read ends inside the time limit of one file

#### Scenario: Aliases of aliases

- **WHEN** a class name is an alias of other aliases, and its autoload prefix names thousands of folders
- **THEN** one lookup follows at most 16 names and tries at most 64 folders

#### Scenario: An interface with thousands of classes

- **WHEN** a loop calls a method of an interface that 8,000 classes implement
- **THEN** the reader asks at most 256 of them for the method that runs

#### Scenario: Projects that require each other

- **WHEN** hundreds of `composer.json` files require each other, and each lists many autoload folders
- **THEN** the reader follows at most 8,192 requirements for one project, and keeps at most 65,536 folders and 65,536
  requirements for all of them
- **AND** the first projects of the tree keep all of theirs

#### Scenario: Thousands of closures

- **WHEN** a file writes 10,000 closures inside each other, or starts 2,000 pools that each get a closure
- **THEN** the read ends inside the time limit of one file, and the reader searches the closures of 256 pools

#### Scenario: A long text that many calls use

- **WHEN** a file joins thousands of parts in one text and passes the text to thousands of calls
- **THEN** the read ends inside the time limit of one file
- **AND** the text can change only if one of its parts can, no matter how many it has

#### Scenario: A page in one text

- **WHEN** a script joins a whole page in one text of more than 256 parts and prints it
- **THEN** a value of the request among the last 256 parts yields `rawHtml`

#### Scenario: A host of many texts

- **WHEN** an address joins more than eight fixed texts with no slash before a value that can change
- **THEN** the call yields `requestUrl`, because the value can still belong to the host

#### Scenario: A value with more choices than the reader keeps

- **WHEN** branches give a variable more than eight values and only the last one comes from the request
- **THEN** the variable still counts as a value of the request

### Requirement: The PHP grammar stays inside the build and read limits

The source reader with the PHP grammar SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile PHP,
Blade, Twig or Composer file SHALL NOT end the read of the files beside it.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with the PHP grammar
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A file made to be slow

- **WHEN** a PHP file nests arrays thousands of levels deep, chains thousands of calls or holds one very long line, and
  a `composer.json` nests objects as deep as the JSON parser accepts
- **THEN** the reader ends with no stack overflow and inside the time limit of one file
- **AND** every other file of the batch is mapped

### Requirement: C# symbols have kinds and ranges

For C# the map SHALL list classes, records, structs, interfaces, enums, delegates, methods, constructors and each
property, indexer, event or operator with a body. Each SHALL have its name, kind, containing type and lines, from its
first leading comment or attribute through its last line. A symbol SHALL be exported if another file of the project can
use it.

#### Scenario: A method below its attributes

- **WHEN** `VisitService.ListVisits` spans lines 40 to 58 below a doc comment on lines 35 to 37 and attributes on lines
  38 and 39
- **THEN** the map lists `ListVisits` as a method of `VisitService` from line 35 to line 58

#### Scenario: Records and structs

- **WHEN** a file declares a record `Visit` with a primary constructor, a record struct `Slot`, a struct `Span` and an
  interface `IClock` with one method
- **THEN** `Visit` is a class, `Slot` and `Span` are structs and `IClock` is an interface
- **AND** the interface's method is exported with no modifier of its own

#### Scenario: Top-level statements

- **WHEN** `Program.cs` holds statements outside any type and one local function
- **THEN** the map lists `Program` with the range of the statements and the local function under its own name

#### Scenario: Names another file can use

- **WHEN** a file declares the class `VisitRules` with no modifier, a method in it with no modifier, an `internal`
  method, a `private` method and a `file class`
- **THEN** `VisitRules` and the `internal` method are exported and the other three are not

#### Scenario: A property with a body

- **WHEN** a class declares `public string Name { get; set; }` and `public decimal Total => Lines.Sum(line =>
  line.Price)`
- **THEN** the map lists `Total` as a method and does not list `Name`

#### Scenario: A type in two parts

- **WHEN** `Visit.cs` and `Visit.Billing.cs` each declare a part of the class `Visit`
- **THEN** each file lists its own part with its own range

### Requirement: C# names resolve in the compiler's order

A name in a C# file SHALL resolve as the compiler resolves it: a type parameter, a nested type, each enclosing namespace
from the inner to the outer with the usings written inside it, then the file's aliases and usings together with the
usings of its project. A name that two usings supply SHALL stay unresolved. A name from outside the repository SHALL
resolve only if its namespace is visible in the file, and a type in a package's newest release SHALL come first.

#### Scenario: A type behind a using

- **WHEN** a file writes `using Acme.Billing;` and uses `Invoice` and no other name of that namespace
- **THEN** the file references the file that declares `Acme.Billing.Invoice` and no other file of the namespace

#### Scenario: An enclosing namespace

- **WHEN** a file in the namespace `Acme.Visits.Api` uses `Visit`, which `Acme.Visits` declares, with no using
- **THEN** the name resolves to `Acme.Visits.Visit`

#### Scenario: A closer declaration

- **WHEN** a file with `using Microsoft.EntityFrameworkCore;` uses `DbContext`, and its own namespace declares a class
  `DbContext`
- **THEN** the name resolves to the class of the repository and no rule reads it as Entity Framework's

#### Scenario: Two usings supply one name

- **WHEN** a file's usings bring in `Acme.Billing.Address` and `Acme.Visits.Address` and it uses `Address`
- **THEN** the file references both files, up to eight in all, and records no call on the value

#### Scenario: Types that differ in their type parameters

- **WHEN** one file declares `Result` and another one `Result<T>`, and a third one uses `Result<Visit>`
- **THEN** the third file references only the file that declares `Result<T>`

#### Scenario: A framework type with no visible namespace

- **WHEN** a file uses `HttpClient` and neither the file nor its project has `System.Net.Http` among its usings
- **THEN** the name stays unresolved and no candidate depends on it

#### Scenario: A type that only an older version has

- **WHEN** a file's usings bring in two package types named `IMetadata`, and one of them is only in an older version of
  its package
- **THEN** the name resolves to the other one
- **AND** a type of a package that only an older version of another package brings in comes after both

#### Scenario: A file named after no type

- **WHEN** `Models.cs` declares `Visit` and `Slot`, and another file uses `Slot`
- **THEN** the other file references `Models.cs`

### Requirement: Projects decide between C# declarations of one name

A C# file SHALL belong to the nearest `.csproj` above it. If several selected files declare one full name, the file's
own project SHALL win, then the projects that it references, directly or through another one. If the projects decide
nothing, the file SHALL reference each of at most eight files and record no call. A name that one selected file alone
declares SHALL resolve wherever that file sits.

#### Scenario: A class with the same full name in two projects

- **GIVEN** `Acme.Api` references `Acme.Core`, and `Acme.Core` and `Acme.Tools` each declare `Acme.Shared.Clock`
- **WHEN** a file of `Acme.Api` and a file of `Acme.Tools` use `Clock`
- **THEN** the first resolves to the file of `Acme.Core` and the second to its own project's file

#### Scenario: A reference written with a property

- **WHEN** a `ProjectReference` uses `$(MSBuildThisFileDirectory)`, or `$(SolutionDir)` and the repository holds one
  `.sln` or `.slnx` file above the project
- **THEN** the reference names the project it points at
- **AND** a `ProjectReference` with a wildcard names each project that it matches

#### Scenario: A linked file

- **WHEN** a project compiles `../Shared/Clock.cs` through a `Compile` item or a shared project, and no project owns
  that file
- **THEN** the file belongs to that project

#### Scenario: No project file

- **WHEN** a selection holds a Unity game's scripts and no `.csproj`
- **THEN** a type that one selected file declares resolves for every other file

### Requirement: The usings of a whole project count in each of its files

A `global using` directive, a `Using` item of a project file or of a `Directory.Build.props`, and the implicit usings of
the SDK and of a listed package SHALL count in every file of the project and in no other one. Implicit usings SHALL
count only if the project turns them on. A file that takes a name through a `global using` SHALL also reference the file
that holds it. The file that holds a `global using` SHALL gain no reference from the directive alone.

#### Scenario: A global using

- **GIVEN** `GlobalUsings.cs` holds `global using Acme.Billing;`
- **WHEN** `VisitService.cs` of the same project uses `Invoice` with no using of its own
- **THEN** it references `Invoice.cs` and `GlobalUsings.cs`
- **AND** a file of another project that uses `Invoice` with no using resolves nothing

#### Scenario: Implicit usings

- **WHEN** a web project sets `ImplicitUsings` to `enable` and a file with no using writes `new HttpClient()`
- **THEN** the reader reads the type as `System.Net.Http.HttpClient`
- **AND** the same file in a project that doesn't set it stays unresolved

#### Scenario: Implicit usings for every project

- **WHEN** a `Directory.Build.props` above the projects sets `ImplicitUsings` and adds a `Using` item
- **THEN** both count in each project below it

#### Scenario: A package that adds usings

- **WHEN** a project turns implicit usings on and declares `NServiceBus`, and a file with no using writes `new
  EndpointConfiguration("orders")`
- **THEN** the reader reads the type as `NServiceBus.EndpointConfiguration`
- **AND** the same file in a project with no implicit usings stays unresolved

#### Scenario: The directive's own file

- **WHEN** a namespace of 40 files is brought in by one `global using`
- **THEN** the file that holds the directive references none of the 40

### Requirement: The parts of a C# partial type count as one type

The files that declare parts of one type in one project SHALL reference each other. A type of 64 parts or more SHALL
count its first 64 parts in path order, and each of its files SHALL reference the first eight. A call on the type SHALL
name the file of the part that declares the member. A member that no selected part declares SHALL be unknown and SHALL
NOT count as missing.

#### Scenario: A method in the other part

- **GIVEN** `Visit.cs` and `Visit.Billing.cs` declare parts of `Visit`, and only the second declares `Charge`
- **WHEN** `VisitService.cs` calls `visit.Charge()`
- **THEN** the call names `Charge` and `Visit.Billing.cs`
- **AND** the two parts reference each other

#### Scenario: A part that a generator writes

- **WHEN** a class is `partial`, one file declares it and a method that no file declares is called on it
- **THEN** the map records no call and no unresolved import for the method

#### Scenario: Types of one name in two projects

- **WHEN** two projects that don't reference each other each declare `partial class Startup` in one namespace
- **THEN** the two files don't reference each other

#### Scenario: A type of thousands of parts

- **WHEN** 2,000 files each declare a part of `Settings`
- **THEN** each file references the first eight parts, and the result stays inside the output limit

### Requirement: Small crafted C# files stay inside the time limit

The time and the memory that the reader takes to link C# files SHALL grow with the size of the files. The reader SHALL
limit each search for a name: the namespaces and the usings it asks, the parts of all base types, the extension methods
it compares and the types it asks for a called method. A name that lies past a limit SHALL stay without a link.

#### Scenario: A deep and wide tree of classes

- **WHEN** 1 MB of C# files holds thousands of classes that extend one another and thousands of calls of one method name
- **THEN** the read ends inside its time limit and maps every file

#### Scenario: A namespace of very many names

- **WHEN** a file declares a namespace whose name has more than 32 parts
- **THEN** the file is mapped, and its types count as types with no namespace

### Requirement: The files that a split can read are read together again

If a split leaves single files unread or took designer files out, the reader SHALL read every other file of the
selection together once more, with an output budget of its own. A link that needs the text of two files then survives
the split. The batches SHALL stay if this read fails. A selection with neither SHALL get no such read, and neither SHALL
one whose split a limit ended. The rule SHALL hold for every language.

#### Scenario: A call between two batches

- **GIVEN** `OrderService.java` calls a method of `OrderRepository.java`, and a split reads the two in separate batches
- **WHEN** another file of the selection ends the source reader each time
- **THEN** the map holds the call
- **AND** only the failing file is recorded as unread

#### Scenario: Files that cannot be read together

- **WHEN** the read of every readable file ends at a limit
- **THEN** the results of the batches stay, and each file that a batch read keeps its entry

#### Scenario: A selection that fits only in parts

- **WHEN** the whole selection passes the memory limit and each half is read
- **THEN** the two halves are the read, and no other read of the whole selection starts

### Requirement: A split read keeps the edges of C# files

If the files of a selection are read in separate batches, a C# file SHALL still reference each file outside its batch
that declares a type it uses. Such a type SHALL give a reference and no call. A split read SHALL yield no candidate that
a whole read does not. A read that is not split SHALL send nothing for this. As for every language, the map SHALL drop a
reference to a file that no batch could read.

#### Scenario: A service in another batch

- **GIVEN** `VisitController.cs` uses `VisitService`, and the two files are read in separate batches
- **WHEN** only `VisitService.cs` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `VisitController.cs`

#### Scenario: A context in another batch

- **GIVEN** `ClinicContext.cs` declares the `DbSet` that a loop in `VisitService.cs` reads
- **WHEN** the two files are read in separate batches
- **THEN** the split read yields no `loopQuery` for that loop and every other candidate of the file is unchanged

#### Scenario: A file that ends the reader

- **WHEN** one C# file ends the source reader each time it is parsed
- **THEN** the other files are read and still reference each other
- **AND** the types that the unread file declares lead to no other file with a type of the same name
- **AND** the report lists that file as unread

#### Scenario: A method that a class outside the batch can replace

- **GIVEN** a loop calls a method of an interface, and one class of the batch implements it with a query
- **WHEN** the files outside the batch declare two classes
- **THEN** the call yields no `loopQuery`, because the two classes can implement the method without a query
- **AND** the call yields `loopQuery` if those files declare one class only

#### Scenario: A declaration inside a comment or a string

- **WHEN** a file outside the batch holds `class Visit` only in a comment, a verbatim string or a raw string
- **THEN** no file references it for `Visit`

### Requirement: A C# call names a declaration that the reader found

The map SHALL record a C# call only if the reader found the declaration of the called name: in the resolved type, in one
of its parts, in a base type or as an extension method that one visible file declares. A call on a value whose type is
an interface SHALL name the interface's file. At most 200 calls SHALL be kept for each file.

#### Scenario: A method the receiver's type declares

- **WHEN** a file calls `Schedule` on a field declared as `VisitService`, and `VisitService.cs` declares it
- **THEN** the call names `Schedule` and `VisitService.cs`, with its line

#### Scenario: A method a base type declares

- **WHEN** a file calls `Log` on a `VisitService` that extends `BaseService`, and only `BaseService.cs` declares `Log`
- **THEN** the call names `Log` and `BaseService.cs`, and the calling file references `BaseService.cs`

#### Scenario: A constructor

- **WHEN** a file writes `new VisitService()`
- **THEN** the call names `VisitService` and `VisitService.cs`, with its line

#### Scenario: An interface

- **GIVEN** `VisitService` implements `IVisitService`, and `Program.cs` registers the pair
- **WHEN** a controller calls `Schedule` on a parameter declared as `IVisitService`
- **THEN** the call names `IVisitService.cs`
- **AND** `VisitService.cs` references `IVisitService.cs`, and `Program.cs` references both

#### Scenario: An extension method

- **WHEN** a file calls `visit.ToDto()`, `Visit` declares no `ToDto` and one visible file declares the extension method
- **THEN** the call names that file, for a `this` parameter and for a method in an `extension` block
- **AND** if two visible files each declare a `ToDto` that takes the arguments and extends the value's type, the file
  references both and records no call
- **AND** a `ToDto` that needs another number of arguments, or extends another type, counts for nothing

#### Scenario: An extension method that the value can't have

- **WHEN** a visible file extends `Guid` with `IsNullOrEmpty`, and a file calls `string.IsNullOrEmpty(name)`
- **THEN** the map records no call
- **AND** a `Dictionary` gets no extension method that extends a type of the repository
- **AND** a value of an unknown type gets none with a common name, such as `Where` or `Add`

#### Scenario: An extension property

- **WHEN** an `extension` block adds a property `OpenVisits` to `ClinicContext` and a file reads `context.OpenVisits`
- **THEN** the file references the block's file, and the value has the type of the property
- **AND** the read is no call, and a value of an unknown type gets no such property

#### Scenario: A method no selected file declares

- **WHEN** a file calls `SaveChangesAsync` on a context that inherits it from Entity Framework
- **THEN** the map records no call and the file still references the context's file

### Requirement: An alias for a whole project is a re-export

A name taken through a `global using` alias SHALL be recorded under the aliased type's own name with the path of the
file that holds the alias, as a call through a re-export is. A using alias inside one file SHALL be recorded as if the
file wrote the type's own name.

#### Scenario: A global alias

- **GIVEN** `GlobalUsings.cs` holds `global using Schedule = Acme.Visits.VisitSchedule;`
- **WHEN** `VisitService.cs` calls `Schedule.Create()`
- **THEN** the call names `Create` with the path of `GlobalUsings.cs`, and `VisitService.cs` references that file
- **AND** `GlobalUsings.cs` references `VisitSchedule.cs`

#### Scenario: An alias in one file

- **WHEN** a file writes `using Schedule = Acme.Visits.VisitSchedule;` and calls `Schedule.Create()`
- **THEN** the call names `Create` and `VisitSchedule.cs`

### Requirement: Pages and windows reference their code

A page or a window SHALL reference the file with its own name and `.cs` at the end, and the file of each type that it
names: `@model`, `@inject` and `@inherits` in a Razor file, `x:Class` in a XAML file, and `Inherits` in the first line
of a WebForms page. A name SHALL lead to the file beside the page if it declares the name, and otherwise only to a file
that alone declares it. These files SHALL have no symbols and no calls.

#### Scenario: A page and its model

- **WHEN** `Pages/Visits/Index.cshtml` holds `@model IndexModel` and `Index.cshtml.cs` beside it declares one of several
  classes named `IndexModel`
- **THEN** the page references the file beside it
- **AND** the other files that declare the name get no reference

#### Scenario: A component and a service

- **WHEN** `Visits.razor` holds `@inject IVisitService Visits` and one selected file declares `IVisitService`
- **THEN** the component references that file

#### Scenario: A window

- **WHEN** `MainWindow.xaml` holds `x:Class="Clinic.Desktop.MainWindow"`
- **THEN** it references the file that declares the class

#### Scenario: A WebForms page

- **WHEN** `Search.aspx` starts with `<%@ Page Inherits="Clinic.Web.SearchPage, Clinic.Web" %>`
- **THEN** it references the file that declares `Clinic.Web.SearchPage`

#### Scenario: A name that several files declare

- **GIVEN** two files declare a class named `VisitModel`
- **WHEN** a page with no code beside it holds `@model VisitModel`
- **THEN** the page references neither file
- **AND** `@model Clinic.Web.VisitModel` references the one with that full name

#### Scenario: A page in another part of a split read

- **WHEN** a split read puts a page and the file of its model into different batches
- **THEN** the page still references the model

#### Scenario: A type of a package

- **WHEN** a page injects `ILogger<IndexModel>`
- **THEN** the page references the file of `IndexModel` alone, if one file declares it

### Requirement: A C# receiver takes its type from a declaration

The reader SHALL type a C# value from a declaration: a parameter, a field, a property, a typed local, `new`, a cast, a
pattern or the declared return type of a resolved method. `var` SHALL take the type of its value. A loop variable, a
lambda parameter and a range variable of a query SHALL take the element type of their source. A `Task` SHALL count as
its result only after it is awaited.

#### Scenario: A field that dependency injection fills

- **WHEN** a class has the primary constructor parameter `ClinicContext context` and a method reads `context.Visits`
- **THEN** the reader reads the value as the `DbSet` that `ClinicContext` declares

#### Scenario: Query syntax

- **WHEN** code writes `from visit in context.Visits where visit.IsOpen select visit`
- **THEN** it is read as the same query as `context.Visits.Where(visit => visit.IsOpen)`

#### Scenario: A service from the container

- **WHEN** code writes `var visits = provider.GetRequiredService<VisitService>();`
- **THEN** `visits` has the type `VisitService`

#### Scenario: A value with no known type

- **WHEN** a variable named `context` takes its value from a method that no file declares
- **THEN** its type is unknown, and its name alone yields no candidate
- **AND** a call on it is recorded only if it names an extension method of the repository with an uncommon name
- **AND** the same holds for a name in `var (context, visit) = Load();`, whatever an earlier name of the method holds

### Requirement: C# checks use existing names

The reader SHALL supply C# candidates with their existing check names, subjects, paths and lines. A candidate SHALL come
from a type that the reader resolved, never from a name alone. The reader SHALL distinguish code from strings and
comments. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that register a route, start a
job or run a query.

#### Scenario: Routes, jobs and queries

- **WHEN** a file holds `[HttpGet("visits")]`, `app.MapPost("/visits", Create)`,
  `services.AddHostedService<Reminders>()` and `connection.QueryAsync<Visit>(sql)`
- **THEN** its map entry lists the first two lines as routes, the third as a job and the fourth as a query

#### Scenario: Model and worker bindings

- **WHEN** clients of Semantic Kernel, the OpenAI .NET SDK, Azure OpenAI, Microsoft.Extensions.AI, Microsoft Agent
  Framework, Anthropic, Bedrock and Google are called, and hosted services, Hangfire, MassTransit, Temporal, Quartz and
  Azure Functions triggers are registered
- **THEN** the reader supplies `modelCall` at each call and `workerQueue` at each registration
- **AND** a method of the same name on a type of the repository supplies neither

#### Scenario: Creating a client or enqueuing a job

- **WHEN** code creates a model client with no call, or calls `BackgroundJob.Enqueue`
- **THEN** neither yields a candidate

#### Scenario: Quality structure

- **WHEN** a C# method passes the existing length limit or reaches the existing nesting limit
- **THEN** Quality reports `functionStructure` for it

#### Scenario: Text rules on a parsed file

- **WHEN** a C# file is parsed
- **THEN** its text rule candidates are the `release` matches alone

### Requirement: C# database checks read queries, limits and navigations

The reader SHALL supply `loopQuery` for a query that runs once for each element of a loop, a LINQ lambda or a parallel
body, for a lazy navigation read in one, and for a call in one to a method of the repository that runs a query. It SHALL
supply `unboundedRead` for rows that are loaded with no limit. A query SHALL be followed through its chain and local
variables. A navigation SHALL count as lazy only if the repository turns lazy loading on. A migration SHALL get neither
check.

#### Scenario: A query for each row

- **WHEN** a loop over visits calls `context.Patients.FirstOrDefaultAsync(...)`, `SaveChangesAsync()`, Dapper's
  `QuerySingleAsync` or `ExecuteNonQueryAsync` on a command
- **THEN** each yields `loopQuery`
- **AND** the same calls outside a loop, and in a loop over a list of constants, yield none

#### Scenario: A query in a lambda that a variable holds

- **WHEN** the body of a loop gives a variable a lambda with a query and calls it
- **THEN** the query yields `loopQuery`

#### Scenario: A query one method down

- **WHEN** a `foreach` calls `patients.GetByIdAsync(id)` and the method of the repository runs a query in its own body
- **THEN** the call yields `loopQuery` at its line, with the file and the line of the query
- **AND** it yields none if the method keeps the rows in a cache, returns a closure with the query, or calls another
  method that runs it and that is no helper around a database command
- **AND** a call through an interface yields it only if at least half of the methods that implement it run a query
- **AND** a method that runs a query and only takes an entry out of a cache yields it

#### Scenario: A package whose own classes run queries

- **WHEN** a loop over visits calls `FindByIdAsync` of ASP.NET Core Identity's `UserManager`, `InsertOneAsync` of a
  MongoDB collection, `GetAsync` of an ABP repository or `GetByIdAsync` of an Ardalis repository
- **THEN** each yields `loopQuery`, also on a type of the repository that extends the package's type
- **AND** ABP's `InsertAsync` of an entity yields it only with `autoSave: true`

#### Scenario: A loop with no rows

- **WHEN** a query runs in `while (true)`, in a loop until cancellation, in a loop that tries again, in a loop over
  batches or over the messages of a queue, or in one whose condition is `await context.Patients.AnyAsync(patient =>
  patient.Code == code)`
- **THEN** neither the condition nor the query yields `loopQuery`

#### Scenario: A migration

- **WHEN** the `Up` method of an Entity Framework migration reads every row or runs a query in a loop
- **THEN** it yields neither check
- **AND** the same holds for a class in a file named `Migration.cs` or `Migrations.cs`, and for one below a folder with
  one of these words in its name, such as `ManualMigrations`

#### Scenario: A loop over services

- **WHEN** each round of a loop over the registered services of an interface with a method runs a query
- **THEN** it yields no `loopQuery`, because the code decides how many services there are
- **AND** a loop over an interface with properties alone yields it, because such an interface describes rows

#### Scenario: A number that the code counted

- **WHEN** a loop over visits counts the open ones, and a `for` loop up to that number runs a query in each round
- **THEN** the query yields `loopQuery`

#### Scenario: A context from a pattern

- **WHEN** code writes `services.GetService<ClinicContext>() is { } context` and a loop runs a query on `context`
- **THEN** the query yields `loopQuery`

#### Scenario: A lazy navigation

- **GIVEN** the context calls `UseLazyLoadingProxies` and `Visit` declares `public virtual Patient Patient { get; set;
  }`
- **WHEN** a loop over visits reads `visit.Patient.Name`
- **THEN** the read yields `loopQuery`
- **AND** it yields none if the query includes `Patient`, or if no file turns lazy loading on

#### Scenario: A lazy navigation on a row from elsewhere

- **WHEN** the visits are a parameter, and another query of the same file includes `Patient`
- **THEN** the read of `visit.Patient` yields none
- **AND** a read of a navigation that the file loads nowhere yields `loopQuery`

#### Scenario: A lazy navigation on rows that a method returns

- **WHEN** a loop reads `visit.Patient` on the visits that `visits.ListAsync()` returns, and the query in that method
  includes `Patient`
- **THEN** the read yields none, also through an interface if one class behind it includes `Patient`
- **AND** it yields `loopQuery` if the method includes nothing or another navigation

#### Scenario: Rows with no limit

- **WHEN** code writes `context.Visits.Where(visit => visit.IsOpen).ToListAsync()` or `ToList()` on such a query
- **THEN** the call yields `unboundedRead`
- **AND** a chain with `Take` before the read, `FirstAsync`, `CountAsync`, and `ToList()` on a list in memory yield none
- **AND** a `Take` after `ToList()`, inside an `Include` or inside a projection clears nothing

#### Scenario: A query held in a variable

- **WHEN** code writes `var open = context.Visits.Where(...);` and later `open.OrderBy(...).ToListAsync()`
- **THEN** the later call yields `unboundedRead`, and none if the variable's query has `Take`
- **AND** none if code writes `open = open.Take(20);` before the later call

#### Scenario: A Dapper read

- **WHEN** code calls `connection.QueryAsync<Visit>("select * from visits")`
- **THEN** it yields `unboundedRead`
- **AND** none if the SQL text holds `limit`, `top` or `fetch next`

#### Scenario: A loop over parts of a list

- **WHEN** a loop goes over the chunks of a list, over what a method returns that splits a list, or over a limited
  number of rows in each round of a `while`
- **THEN** a query inside it yields no `loopQuery`

#### Scenario: A value of a constrained type

- **WHEN** a generic class with `where T : DbContext` runs `SaveChangesAsync()` on a value of the type `T` in a loop
- **THEN** it yields `loopQuery`

#### Scenario: A relation in a designer file

- **GIVEN** `Shop.designer.cs` of LINQ to SQL declares the relation `Orders` of `Customer`
- **WHEN** a loop over customers reads `customer.Orders`
- **THEN** the read yields `loopQuery`

### Requirement: C# database checks follow helpers and unlisted packages

A query SHALL also count if a class runs it that no rule lists. A method of the repository SHALL count as a helper if it
has the name of a database command, if it calls such a helper, or if a call gives it the text of a query. Every query
that the checks find SHALL join the `queries` of the repository map. A database library that the repository keeps as
source SHALL keep its rules, and its calls of itself SHALL yield no model, worker or Security candidate.

#### Scenario: A helper around a command

- **GIVEN** `ShopData.ExecuteNonQuery(text)` of the repository runs an ADO.NET command
- **WHEN** a loop calls it, or calls a method that calls it
- **THEN** each call yields `loopQuery`, and the map lists the line of each call among the file's queries
- **AND** a call of `ShopData.Print("select nothing")`, which runs no query, yields none

#### Scenario: A class that no rule lists

- **WHEN** a loop calls `database.LoadFirst("select * from orders where id = @0", id)` or `database.ExecuteScalar(text)`
  on a type that no file and no rule declares
- **THEN** each yields `loopQuery`
- **AND** `printer.Print("select * from orders")` yields none, because its name says nothing about a query

#### Scenario: A repository of a private package

- **WHEN** a loop calls `GetByIdAsync(id)` on an `IRepository<Order>` that no file and no rule declares
- **THEN** it yields `loopQuery`

#### Scenario: A library that calls itself

- **GIVEN** the repository holds the source of Hangfire
- **WHEN** one of its own classes calls `RecurringJob.AddOrUpdate`
- **THEN** the call yields no `workerQueue`, and a call from an app in the same repository does

### Requirement: C# concurrency checks read blocking calls and limits

The reader SHALL supply `blockingRequest` for a call that blocks a thread on async work in code that serves a request or
is itself async, and for an `HttpClient` that a method creates for each call. It SHALL supply `unboundedRead` under
Concurrency and jobs for work started once for each element with no limit. Startup code SHALL stay clear.

#### Scenario: A blocking call in a request

- **WHEN** a controller action, a `MapGet` handler, a middleware or an async method reads `.Result`, or calls `.Wait()`,
  `.GetAwaiter().GetResult()`, `Task.WaitAll` or `Thread.Sleep`
- **THEN** each yields `blockingRequest`
- **AND** `.Result` on a type of the repository that is no task yields none
- **AND** `Thread.Sleep` in a method that serves no request and is not async yields none

#### Scenario: A task that is already done

- **WHEN** code reads `first.Result` after `await Task.WhenAll(first, second)`, or after it asks `first.IsCompleted`
- **THEN** it yields none

#### Scenario: Startup

- **WHEN** `Program.cs` calls `.GetAwaiter().GetResult()` outside a request handler
- **THEN** it yields none

#### Scenario: A client for each request

- **WHEN** an action or a service method creates `new HttpClient()`
- **THEN** it yields `blockingRequest` under Hot path I/O
- **AND** a static client, a client that a field keeps, `IHttpClientFactory.CreateClient()` and a client passed to the
  constructor yield none
- **AND** a client that the constructor of a controller creates yields it, because each request creates the controller

#### Scenario: Fan-out with no limit

- **WHEN** code calls `Task.WhenAll(visits.Select(visit => SendAsync(visit)))` or `Parallel.ForEach(visits, Send)` on a
  list that is not a constant
- **THEN** each yields `unboundedRead` under Concurrency and jobs

#### Scenario: Fan-out with a limit

- **WHEN** the work holds a `SemaphoreSlim`, runs in `Chunk`s that are each awaited, sets `MaxDegreeOfParallelism` or
  uses `Parallel.ForEachAsync`
- **THEN** it yields none
- **AND** a fan-out over the registered services of an interface, over a list that the code writes out or over
  `Environment.ProcessorCount` parts yields none

### Requirement: C# Security checks need a value that can change

The reader SHALL supply the existing Security checks for a C# operation only if its operand can change. A literal, a
constant, a number, a date, a key, an enum, a setting and a text joined from them SHALL stay clear. A list, an array, a
text or a member SHALL count as every value that the code gives it, in any branch and in any order. An API that turns
the values of a text into parameters SHALL stay clear. Secret evidence SHALL stay redacted.

#### Scenario: A query built from a value

- **WHEN** SQL built with an interpolated string, `+` or `string.Format` reaches `FromSqlRaw`, `ExecuteSqlRawAsync`,
  `SqlQueryRaw`, a command's `CommandText` or Dapper's `QueryAsync`
- **THEN** each yields `rawQuery`

#### Scenario: A text that the code fills

- **WHEN** a method adds `"Name = '" + name + "'"` to a list, and the joined list reaches `FromSqlRaw`
- **THEN** it yields `rawQuery`, for a local list, for a field, for `texts[1] = ...`, for `sql += ...` and for a
  `StringBuilder`
- **AND** a list that the code fills with constants alone yields none

#### Scenario: A default value

- **WHEN** code sets `sort = "Name"` if `sort` is null, and then joins `sort` to a query
- **THEN** it yields `rawQuery`
- **AND** a name that every branch gives a constant yields none

#### Scenario: Values with no free text

- **WHEN** a query holds an `int`, a `Guid`, a `DateTime`, an enum, a count, a value picked from a fixed list, or what a
  function returns that returns constants alone
- **THEN** it yields none
- **AND** the name of a table in a member such as `_tablePrefix` yields none

#### Scenario: Parameters

- **WHEN** code calls `FromSql($"... {id}")`, `FromSqlInterpolated($"... {id}")`, `ExecuteSql($"... {id}")` or passes a
  constant text with a parameter object to Dapper
- **THEN** none yields `rawQuery`
- **AND** the older Entity Framework's `SqlQuery<T>($"... {id}")` yields `rawQuery`

#### Scenario: A helper of the app

- **WHEN** a file calls its own `DoScalar("select ... '" + name + "'")`
- **THEN** the call yields `rawQuery`

#### Scenario: Other operations

- **WHEN** a request value reaches `Process.Start`, `CSharpScript.EvaluateAsync`, `Html.Raw`, `File.ReadAllText` and
  `HttpClient.GetAsync`
- **THEN** Security identifies each with the applicable existing check
- **AND** the same calls with constant operands stay clear

#### Scenario: A list of arguments

- **WHEN** code runs `Process.Start("git", ["clone", address])` and `Process.Start("/bin/bash", ["-c", command])`
- **THEN** only the second yields `shellCommand`, because a shell reads its argument as a command

#### Scenario: A value on its way to a query

- **WHEN** a caller's text passes through a decoder, through an encoder for another place such as HTML, into a member of
  an object, through a copy of a record with changed members, or through a function that a list call gets by its name
- **THEN** a query built from what comes out yields `rawQuery`
- **AND** one built from a number that is parsed from the text yields none

#### Scenario: A member set between inner braces

- **WHEN** code starts `new Process { StartInfo = { FileName = tool } }`, and a caller names `tool`
- **THEN** it yields `shellCommand`

### Requirement: C# Security checks count stored data as a value that can change

A row of a database and an object of the repository that a call returns SHALL count as loaded, and a text in it as one
that can change. A call that only names a service, and one that makes its object from literals, SHALL load nothing. A
text that a call writes into a name or an object SHALL count as well. A number, a key and a setting that the app keeps
SHALL stay clear.

#### Scenario: A stored note in a page

- **WHEN** code writes `store.Find(id).Note` or a field of a `DataRow` as markup, and `store` is a class or an interface
  of the repository
- **THEN** each yields `rawHtml`
- **AND** the visit's number yields none

#### Scenario: A service and an object of literals

- **WHEN** code writes `services.Get<ITexts>().Read("title")` and `Badges.Make("home").Html` as markup, and `Make`
  returns an object made of its argument
- **THEN** neither yields `rawHtml`

#### Scenario: A name that a call fills

- **WHEN** `Mails.Send("Hello", out var answer)` fills `answer`, and the code writes it as markup
- **THEN** it yields `rawHtml`
- **AND** a value that `TryGetValue` takes from a list of fixed texts yields none

#### Scenario: An object that a call fills

- **WHEN** `AddFilters(filters, name)` gets a new list, `file.CopyToAsync(memory)` a new stream or `mapper.Map(form,
  user)` a new object, and the code builds a query from it
- **THEN** each query yields `rawQuery`

#### Scenario: A setting

- **WHEN** a path or an address comes from an `IOptions<HookOptions>` or a `HookOptions` that the constructor of a class
  gets
- **THEN** it yields none
- **AND** one from a method's parameter or a loaded row of the type `HookOptions` yields the check

### Requirement: A C# text counts as markup if the code says so

An operation that can write any kind of text SHALL yield `rawHtml` only if the code names `text/html` for it, in an
argument or in the member that holds the type. The controls and the results of an older web app that write HTML by
default SHALL need no such name. The helpers that write to a page of such an app SHALL count only what a visitor sent.

#### Scenario: A result of HTML

- **WHEN** an action returns `Content(text, "text/html")`, `Results.Text(text, "text/html")` or a `ContentResult` whose
  `ContentType` is `text/html`
- **THEN** each yields `rawHtml`
- **AND** the same results with `text/plain` yield none

#### Scenario: An older web app

- **WHEN** a page adds `new LiteralControl(text)`, and an action of MVC 5 returns `Content(text)`
- **THEN** each yields `rawHtml`
- **AND** `HtmlTextWriter`, `ClientScript` and `ScriptManager` yield it only for what a visitor sent

### Requirement: C# path and address checks read the part that matters

A path SHALL count if a folder or the file name in it can change, and an address only if its host can. A fixed file name
in a folder that can change SHALL stay clear. A text that a service gives, which the class keeps or gets in its
constructor, SHALL count as the app's own for a path, an address and a command.

#### Scenario: A file name from a caller

- **WHEN** code opens `Path.Combine(environment.ContentRootPath, name)`
- **THEN** it yields `fileSystemPath`
- **AND** `Path.Combine(folder, "settings.json")` and `Path.Combine("data", Path.GetFileName(name))` yield none

#### Scenario: The name of an upload

- **WHEN** code saves an upload as `Path.Combine("uploads", Path.GetFileName(file.FileName))`
- **THEN** it yields `fileSystemPath`, because the visitor chooses the file's ending

#### Scenario: A file name that the code cleans

- **WHEN** code opens `Path.Combine(folder, SanitizeFileName(name))`, or joins the parts of `name` between the signs of
  `Path.GetInvalidFileNameChars()`
- **THEN** neither yields `fileSystemPath`

#### Scenario: The names in an archive

- **WHEN** code extracts an entry of a zip or a tar archive to `Path.Combine(folder, entry.FullName)`
- **THEN** it yields `fileSystemPath`

#### Scenario: A host

- **WHEN** code requests `url`, `$"https://{name}.example.com"` and `$"https://example.com/visits/{name}"`
- **THEN** the first two yield `requestUrl` and the third yields none
- **AND** a `UriBuilder` yields it if the code gives its `Host` a value that can change

#### Scenario: A host that a stored object names

- **WHEN** code requests `hook.Site + "/visits/" + id`, and a store returned `hook`
- **THEN** it yields `requestUrl`
- **AND** `configuration["Visits:Url"] + "/visits/" + id` yields none

#### Scenario: An address that a call is on

- **WHEN** Flurl requests `url.AppendPathSegment(id).GetStringAsync()`, and a caller names `url`
- **THEN** it yields `requestUrl`
- **AND** the same call on a constant address yields none

#### Scenario: A file behind a package

- **WHEN** a caller's path reaches the file system of `System.IO.Abstractions`, an image of ImageSharp or SkiaSharp, or
  a reader or a writer of XML
- **THEN** each yields `fileSystemPath`

#### Scenario: A folder from a service

- **WHEN** a class gets an `IPlaces` in its constructor and deletes `places.Root`
- **THEN** it yields none
- **AND** `Path.Combine(places.Root, name)` yields `fileSystemPath`

### Requirement: C# Security leads say what a visitor sent

A lead SHALL say that it uses request data if its value comes straight from a visitor: from the request, an upload, a
bound property, an input of a WebForms page, or an argument of a method that a request or a message calls. An argument
that is a service SHALL NOT count.

#### Scenario: An argument of an action

- **WHEN** a public method of a controller joins its argument to a query, and a private method does the same
- **THEN** the first lead says that it uses request data and the second does not

#### Scenario: Other handlers of a request

- **WHEN** a gRPC service, a message consumer of MassTransit or an Azure Function joins a value of its argument to a
  query
- **THEN** each lead says that it uses request data

#### Scenario: A request that a base class holds

- **WHEN** a controller extends a class that no file and no rule names, and joins `Request.Query["name"]` to a query
- **THEN** the lead says that it uses request data

#### Scenario: A minimal API

- **WHEN** `app.MapGet("/", (string id, IStore store) => ...)` opens a file named `id` and one that `store` names
- **THEN** only the first lead says that it uses request data

### Requirement: Pages yield markup that nothing encodes

The reader SHALL supply `rawHtml` for each line of a Razor file or a WebForms page that writes a value with no encoding.
A constant, an encoded or a sanitized value, a translation and a control's id SHALL stay clear, and so SHALL a comment.

#### Scenario: Markup in a Razor file

- **WHEN** a `.cshtml` file holds `@Html.Raw(Model.Bio)`, or a `.razor` file holds `@((MarkupString)Bio)`
- **THEN** Security supplies `rawHtml` at that line
- **AND** `@Html.Raw("<br>")`, `@Html.Raw(Json.Serialize(Model))` and `@@Html.Raw(text)` yield none

#### Scenario: An encoded output beside a raw one

- **WHEN** one line of a page holds `@Html.Raw(Html.Encode(Model.Title)) @Html.Raw(Model.Body)`, or one line of a Blade
  file `{!! e($title) !!} {!! $body !!}`
- **THEN** each line yields `rawHtml`

#### Scenario: A WebForms page

- **WHEN** an `.aspx` file writes `<%= Request["name"] %>` and `<%# Eval("Notes") %>`
- **THEN** each yields `rawHtml`
- **AND** `<%: Request["name"] %>`, `<%= Name.ClientID %>` and an output inside `<%-- --%>` yield none

#### Scenario: A control in the code behind

- **WHEN** the class of a page sets `Result.Text` of a `Label` or `Box.InnerHtml` from the request
- **THEN** each yields `rawHtml` and says that it uses request data

### Requirement: C# package uses and project rows come from the source reader

For Tech Stack the source reader SHALL return each use of a type, a member or an extension method that a known package
ships, with the package, file, line and API. Only a package that the build files declare, or that such a package brings
in, SHALL have a use. The reader SHALL mark a package as incomplete for a file if it leaves uses out. It SHALL return
the rows of the .NET project files with their lines, and a computed value as written. The rows of all these files
together SHALL have a limit.

#### Scenario: A type of a package

- **WHEN** a file with `using Newtonsoft.Json;` calls `JsonConvert.SerializeObject(visit)`
- **THEN** the result holds one use of `Newtonsoft.Json` with the API `JsonConvert.SerializeObject` at that line

#### Scenario: An extension method in a shared namespace

- **WHEN** a file with no using of its own calls `services.AddHangfire(...)`, and `Hangfire` is among the project's
  usings
- **THEN** the result holds one use of the package that ships the method
- **AND** `services.AddLogging()` in the same file is no use of that package

#### Scenario: What a member returns

- **WHEN** a file calls `builder.Build().BeginLifetimeScope()` on a `ContainerBuilder` of Autofac
- **THEN** the result holds `ContainerBuilder.Build` and `ILifetimeScope.BeginLifetimeScope`, each named after the type
  that declares it
- **AND** what a class of the repository inherits from a type of a package is a use too

#### Scenario: The parameter of a lambda

- **WHEN** a file calls `services.AddDbContext<ClinicContext>(options => options.EnableDetailedErrors())`
- **THEN** `EnableDetailedErrors` is a use of Entity Framework, because `AddDbContext` gives its lambda these options
- **AND** a lambda in a named argument has the type of the parameter with that name, or none

#### Scenario: An attribute with a type argument

- **WHEN** a file writes `[ValueObject<int>]` and a visible package ships `ValueObjectAttribute<T>`
- **THEN** the result holds one use of that package

#### Scenario: A file with very many uses

- **WHEN** a file has more than 200 uses of packages
- **THEN** the result keeps 200 of them, the first use of each name before a repeated one
- **AND** each package that lost a use is marked as incomplete for that file

#### Scenario: A type of the repository with the same name

- **WHEN** a project declares its own `JsonConvert` in the file's namespace
- **THEN** its use is no use of a package

#### Scenario: A package that the repository builds

- **WHEN** a repository builds `Acme.Billing`, and other projects of it declare that package
- **THEN** no use names `Acme.Billing`, and the packages that it brings in still have theirs

#### Scenario: A package the reader doesn't know

- **WHEN** a project declares a package whose types the reader has no list of
- **THEN** the result holds no guessed use, and Tech Stack marks the package's call coverage as incomplete

#### Scenario: Project files

- **WHEN** a `.csproj` declares `PackageReference` items with a version attribute, a version element, no version and
  `VersionOverride`, beside `Directory.Packages.props`, `Directory.Build.props` and `packages.config`
- **THEN** the result holds each row with its line, whether it has a condition, and its version as written

#### Scenario: A computed value

- **WHEN** a version is `$([MSBuild]::Add(1, 2)).0`
- **THEN** the row holds that text with its line, and Tech Stack reports the version as a gap

#### Scenario: A hostile project file

- **WHEN** an XML file nests elements thousands of levels deep, declares entities or ends in the middle of an element
- **THEN** the reader keeps the rows before the error, expands no entity and reads the other files

#### Scenario: Very many project files with very many rows

- **WHEN** a thousand project files hold five thousand package rows each, or import a shared file with that many
- **THEN** the read ends inside its memory limit and returns the rows of the first files
- **AND** each project past the limit names the line at which its rows end, and Tech Stack reports it as a gap

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds C# files and their project files
- **THEN** the result holds neither package uses nor package rows

### Requirement: The C# grammar stays inside the build and read limits

The source reader with the C# grammar SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile C# file
SHALL NOT end the read of the files beside it. The C# grammar SHALL change no candidate and no map entry of another
language.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with the C# grammar
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A deeply nested file

- **WHEN** a C# file nests blocks or expressions thousands of levels deep
- **THEN** the reader ends with no stack overflow
- **AND** every other file of the batch is mapped

#### Scenario: C# beside Java

- **WHEN** a Java file and a C# file each declare a class `Acme.Billing.Invoice`, and a file of each language uses that
  name
- **THEN** each file references the class of its own language alone

### Requirement: Each component is one source file

The reader SHALL parse every inline Vue script and script setup block and Svelte instance and module script.
The reader SHALL honor supported script languages in one projected module, using the TypeScript
grammar for mixed JS and TS scripts and for Svelte's default scripts. The reader SHALL return one entry for the original path, text
hash, byte count and line count. Every location in a symbol, signal, call, candidate, package use or excerpt
SHALL use the original file's one-based lines.

#### Scenario: A Vue setup block follows an ordinary script

- **WHEN** a JavaScript script starts on line 3 and a TypeScript setup block starts on line 22 with a call on
  its opening line and another on line 29
- **THEN** the calls are on lines 22 and 29 and each script gets the checks of its language
- **AND** an import at the top of the first block and a method in the second belong to the same file

#### Scenario: A Svelte module and its instance

- **WHEN** a module script uses `module` or `context="module"` and the instance script has no `lang`
- **THEN** the instance uses the TypeScript grammar and can see the module's visible bindings
- **AND** the module cannot see an instance declaration and a local binding wins over an outer one
- **AND** the result is the same if the module appears last

#### Scenario: A single line holds several regions

- **WHEN** tags share a line with code, attributes span lines and the component contains non-ASCII text and CRLF
- **THEN** the cited lines select the original text in the component, including its first and last script lines
- **AND** two distinct uses on one line keep their own bindings

### Requirement: A damaged block leaves the other blocks usable

An unparseable or unsupported region SHALL keep its original lines and applicable shared checks. It SHALL
provide no invented declaration, call or verified package use. Independently readable regions SHALL keep their
syntax results. A line fallback alone SHALL NOT mark the file unread.

#### Scenario: One bad script

- **WHEN** a Vue script has an unfinished expression or a Svelte module uses an unsupported language and a
  second script and template are valid
- **THEN** the damaged block remains readable as lines and the other script and template still supply evidence
- **AND** no duplicate check runs on the same operation and the next file is read

#### Scenario: A damaged template expression

- **WHEN** a template expression cannot be parsed, with a valid handler elsewhere
- **THEN** the reader retries the scripts alone if the markup prevents a clean parse, preserving their ranges and keeping unreadable expressions available as lines

#### Scenario: Apparent tags inside inert text

- **WHEN** a comment, style, attribute string, quoted example or custom data block contains script-like text
- **THEN** it supplies no executable script, template call or package use
- **AND** a real script after it is read

### Requirement: Component symbols cover reactive code

The reader SHALL give functions, methods, Vue computed values and watchers, and Svelte derived values and
effects ranges through their last source line. It SHALL preserve the containing declaration and leading
documentation, and distinguish separate callbacks without inventing exported functions.

#### Scenario: Vue declarations

- **WHEN** an options object has a method, computed getter and watch handler, and setup defines a computed
  value and a watcher
- **THEN** each range covers the corresponding declaration or registration and its body
- **AND** two handlers with the same name in different containers remain distinguishable

#### Scenario: Svelte reactions

- **WHEN** an instance binds `$derived` or `$derived.by` and registers two `$effect` callbacks
- **THEN** the derived value and each effect have separate ranges and the enclosing scope is preserved
- **AND** the effects introduce no public exports

### Requirement: Templates use the component's visible bindings

The reader SHALL follow tags, event handlers and expression calls to visible script bindings. It SHALL distinguish
render-time calls from deferred handlers. Local calls SHALL be available to checks and verification without
introducing self-imports. Each call that reaches another selected module SHALL carry a reference and a call at
the original use.

#### Scenario: Component and handler aliases

- **WHEN** a template renders an imported component, passes an imported handler and calls a helper inside
  a binding, interpolation or conditional
- **THEN** the tag, handler and helper point to their bound declarations at their template lines
- **AND** a handler passed by name counts as a use even before an event fires

#### Scenario: Loop and slot locals

- **WHEN** a Vue slot or `v-for` binding, Svelte each item, snippet parameter or local callback shadows an
  imported function
- **THEN** a use of that local adds no call of the import and a use outside that scope still counts

#### Scenario: A local method makes the request

- **WHEN** a template calls a method defined in the same component and the method calls an imported function
- **THEN** the reader can connect the expression to the method and its outgoing call
- **AND** the map has no caller edge from the component back to itself

### Requirement: Component paths resolve from selected data

Relative paths, workspace entry points, TypeScript and JavaScript path settings and static bundler aliases SHALL
resolve between components and scripts in either direction. Resolution SHALL use only selected paths and literal
data. The reader SHALL never execute a config, load a plugin, read outside the selection or contact a registry.

#### Scenario: A workspace import and an index

- **WHEN** a workspace export leads to an index that re-exports a component's default under a name, then a
  second index renames it again
- **THEN** a component tag or script use through that name keeps its actual import and reaches the correct file
- **AND** another export from the same index is not evidence of a call to it

#### Scenario: A static alias

- **WHEN** a component imports a helper via `jsconfig.json`, a script imports a component via `tsconfig.json`
  and another file uses a literal bundler alias
- **THEN** each use reaches its selected target within the owning project
- **AND** a sibling project's identical alias changes none of them

#### Scenario: Dynamic and ambiguous targets

- **WHEN** an alias depends on environment data, two targets compete, a path escapes the selection, or a
  component is chosen at runtime
- **THEN** keep the consumer in scope with unresolved evidence and make no speculative edge or npm association
- **AND** an unrelated literal alias in a readable declaration can still resolve

### Requirement: Framework conventions give references and calls

A proven Nuxt auto-import or SvelteKit route dependency SHALL count as an import of its selected file.
The reader SHALL bind calls to the corresponding declarations, respect explicit local names and disabled
discovery, and keep each project and runtime scope separate.

#### Scenario: Nuxt discovers an application component and composable

- **WHEN** a page uses a nested component in PascalCase or kebab-case and calls a uniquely exported composable
  without writing either import
- **THEN** the tag and call point to the selected component and composable with their original lines
- **AND** a local component registration or import takes precedence

#### Scenario: A Nuxt server utility

- **WHEN** only a server utility exports `readCart` and server and browser code both call that name
- **THEN** the server handler binds it and the browser call gains no server import

#### Scenario: SvelteKit discovers a loader

- **WHEN** a page receives data from its matching page or layout loader and imports a component through `$lib`
- **THEN** its references include the applicable route files and the selected library component
- **AND** an unrelated endpoint, sibling route and unimported library export contribute no guessed calls

#### Scenario: The reader splits a selection

- **WHEN** a component, its index, its convention targets and its configuration arrive in different batches
- **THEN** their supported references, calls and package uses match a single read
- **AND** an unavailable target stays unresolved while the rest of the batch succeeds

### Requirement: Component operations use the existing checks

Every supported script block SHALL receive the existing JavaScript or TypeScript checks for its kind under
their current names. The reader SHALL also check work repeated by templates and reactivity and requests that
delay initial rendering. A match SHALL carry evidence of the specific operation and remain a candidate until
verified.

#### Scenario: A request during rendering

- **WHEN** a Vue `v-for` or Svelte `{#each}` evaluates a per-item request directly or through a resolved helper
- **THEN** `loopQuery` identifies the repeated expression and the actual request site
- **AND** a batched request, shared cached result or click-only handler gives no such candidate

#### Scenario: A list that grows

- **WHEN** a growing collection is rendered in full with no demonstrated limit or window
- **THEN** `unboundedRead` identifies the loop and its input
- **AND** a fixed menu, actual page bound or virtualized window stays clear

#### Scenario: Repeated deep traversal

- **WHEN** a Vue deep watch writes or sends a growing collection on repeated changes
- **THEN** `unboundedRead` identifies the watcher and the growing source
- **AND** a small literal, shallow subscription or observation of one scalar stays clear

#### Scenario: Independent page requests

- **WHEN** a confirmed page loader or async setup starts a second independent request only after awaiting
  the first and both results delay the page
- **THEN** `blockingRequest` identifies the page wait with both locations and distinguishes it from synchronous I/O
- **AND** dependent requests, prestarted promises, parallel calls and required sequencing stay clear

#### Scenario: Script parity

- **WHEN** equivalent standalone and embedded scripts contain an operation covered by an existing check
- **THEN** its check name, subject and evidence agree after translating its locations
- **AND** unrelated TypeScript, JavaScript and earlier language fixtures keep their recorded results

### Requirement: Components stay inside the existing reader limits

The reader SHALL process components inside the existing build, input, output, memory and time limits. Its
binary SHALL use the existing source reader image publication and service image copy path.

#### Scenario: Hostile or unusually dense input

- **WHEN** a component contains deeply nested markup, many expressions, a very long attribute, malformed tags
  or aliases that form a cycle
- **THEN** the reader bounds the work on that file, preserves independent results and finishes without a stack overflow

#### Scenario: Build and publish

- **WHEN** CI tests, builds and publishes the reader for a change in the crate
- **THEN** it fits the source reader job's disk, time and memory and consumers use the matching binary
- **AND** no new image build step compiles the crate

### Requirement: The same files give the same result

The result of a read SHALL depend only on the selected files, the inspection kind and the rules. The order in which the
files arrive and the number of reading threads SHALL change nothing.

#### Scenario: Another order

- **WHEN** the same files reach the reader in two orders, each with the build files first
- **THEN** both results are the same, apart from the measured memory

#### Scenario: A chain of methods

- **WHEN** `where` gets the result of a method, and three more methods of the file pass that text on
- **THEN** the call yields `rawQuery` if the last one builds the text from a value that can change
- **AND** it yields none if the last one returns a written text

#### Scenario: Two methods that return one value

- **WHEN** a controller has `account_name = mapping.name` and `account_class = mapping.to`, `mapping` returns
  `request.env["account.mapping"]`, and an action calls `send(:"current_#{account_name}")` and
  `send(:"current_#{account_class}")`
- **THEN** both calls yield `dynamicCode`

#### Scenario: More variables than a template gets

- **WHEN** an action sets 300 instance variables, and its template reads all of them
- **THEN** one thread and several threads give the template the same variables

### Requirement: The text of a query can grow in a branch

A PHP or Ruby text SHALL stay the text of its query if the code adds to it in a branch or after one. A limit or a
condition in one branch SHALL count for the whole text.

#### Scenario: A PHP query

- **WHEN** a method starts `$sql = 'SELECT * FROM orders'`, adds `" WHERE city = '$city'"` in an `if`, adds
  `' ORDER BY id'` after it and calls `$connection->query($sql)`
- **THEN** the call yields `rawQuery`, and `loopQuery` inside a loop
- **AND** it yields no `unboundedRead`

#### Scenario: A Ruby query

- **WHEN** a method starts `sql = +"SELECT * FROM rentals"`, adds `" WHERE shop = '#{name}'"` with `<<` in an `if` and
  calls `connection.execute(sql)`
- **THEN** the call yields `rawQuery`

### Requirement: Ruby files are parsed and Ruby templates are read as code

The reader SHALL parse `.rb`, `.rake`, `.gemspec`, `.ru`, `.jbuilder`, `.rabl`, `.arb`, `.builder` and `.prawn` files,
`Gemfile`, `Rakefile` and `Capfile` as Ruby. It SHALL read the Ruby code of `.erb`, `.haml` and `.slim`
templates at its own lines. A template SHALL get references, calls and checks, SHALL get no symbols, SHALL NOT count as
parsed and SHALL keep its line checks.

#### Scenario: A loop over several tags

- **WHEN** `rentals/index.html.erb` opens `<% @rentals.each do |rental| %>` on line 4, prints `<%= rental.customer.name
  %>` on line 6 and closes the loop with `<% end %>` on line 8
- **THEN** the read of `customer` is code of that loop, at line 6

#### Scenario: Endings that other tools use too

- **WHEN** a repository holds the translations `lib/l10n/app_en.arb`, the Russian page `public/index.html.ru` and a
  `Dockerfile.builder`
- **THEN** none of them is read as Ruby

#### Scenario: Haml and Slim

- **WHEN** a Haml template holds `- @rentals.each do |rental|` with `%td= rental.customer.name` below it, and a Slim
  template holds the same loop with `td = rental.customer.name`
- **THEN** each read of `customer` is code of its loop, at its own line

#### Scenario: Tags that hold no code

- **WHEN** a template holds `<%# rental.customer %>`, `<%% rental.customer %>` and a tag with only a Ruby comment
- **THEN** none of them gives a call, a reference or a candidate

#### Scenario: The template of a generator

- **WHEN** `lib/generators/report/templates/report.rb` holds `class <%= class_name %>Report`
- **THEN** the file is read as lines, with no symbols and no calls

#### Scenario: A block that a method passes on

- **WHEN** a helper calls `form_with model: rental, **options, &` with nothing after the `&`
- **THEN** the whole file keeps its symbols and calls

#### Scenario: A long heredoc word

- **WHEN** a file opens a heredoc whose word has 300 letters
- **THEN** the read finishes, and every other file of the read keeps its result

### Requirement: Ruby symbols have kinds and ranges

For Ruby the map SHALL list classes, modules and methods. Each SHALL have its name, kind, containing symbol and lines,
from its first leading comment line through its `end`. A method that a class body declares through `define_method`, and
a class that a constant takes from `Struct.new`, `Data.define` or `Class.new`, SHALL count too. A symbol SHALL be
exported unless it is private or protected.

#### Scenario: A method below its comment

- **WHEN** `RentalsController#index` spans lines 12 to 20 below comments on lines 9 to 11
- **THEN** the map lists `index` as a method of `RentalsController` from line 9 to line 20

#### Scenario: Nested modules

- **WHEN** a file writes `module Billing`, `class Invoice` inside it and `class Admin::ReportsController` below both
- **THEN** `Billing` is a module, `Invoice` is a class whose container is `Billing`, and the third is the class
  `Admin::ReportsController`

#### Scenario: Class methods

- **WHEN** a class declares `def self.open_rentals` and `class << self` with `def late_rentals`
- **THEN** both are methods of the class

#### Scenario: Private methods

- **WHEN** a class declares `total`, then writes `private` and declares `rate`, and a second class writes
  `private def rate` and `private :discount`
- **THEN** only `total` is exported

#### Scenario: A class from a call

- **WHEN** a file writes `Price = Struct.new(:cents, :currency) do` with `def to_s` in the block
- **THEN** the map lists `Price` as a class and `to_s` as its method, each with its lines

### Requirement: Ruby constants resolve as Ruby resolves them

A constant SHALL resolve in the lexical scopes from the innermost to the outermost, then in the ancestors of the
innermost class, then at the top level. `class A::B` SHALL open one scope, and a leading `::` SHALL start at the top
level. Names SHALL match in their exact letter case. A constant that two files can hold, with no rule to prefer one,
SHALL give no call.

#### Scenario: The innermost scope decides

- **WHEN** `module Billing` holds `class Report` with `Invoice.new`, and the files declare `Billing::Invoice` and
  `Invoice`
- **THEN** the name is `Billing::Invoice`
- **AND** `::Invoice.new` in the same place is the top-level class

#### Scenario: One scope for a compact name

- **WHEN** a file writes `class Billing::Report` with `Invoice.new`, and only `Billing::Invoice` exists
- **THEN** the name does not resolve, as in Ruby

#### Scenario: A constant of a parent class

- **WHEN** `RentalJob` extends `ApplicationJob`, which declares the class `Retry`, and `RentalJob` writes `Retry.new`
- **THEN** the name is `ApplicationJob::Retry`

#### Scenario: A gem's class

- **WHEN** code writes `Faraday.new` and no selected file holds a constant `Faraday`
- **THEN** the map records no unresolved import, and a Tech Stack read lists a gem use

### Requirement: An autoloaded constant is an import of its file

A constant that the selection declares SHALL count as an import of the file that declares it. A constant with no
declaration in the read SHALL resolve by Zeitwerk's rule: a file's path below an autoload folder names its constant. A
file that the read holds with other constants SHALL NOT resolve by its path. The folders SHALL be each folder below
`app/`, each `concerns` folder, `lib` and those that the configuration adds, also in engines and packs. The file's own
project SHALL decide first.

#### Scenario: A path names a constant

- **WHEN** a file uses `Billing::InvoiceTotals`, and the selection holds `app/services/billing/invoice_totals.rb`
- **THEN** the file references that file, also if the two files are read in separate batches

#### Scenario: A file that declares another constant

- **WHEN** `app/jobs/regular/send_digest.rb` declares only `Jobs::SendDigest`, and code of the same read uses
  `Regular::SendDigest`
- **THEN** the constant leads to no file
- **AND** a file of that path that declares no constant, or that another batch holds, is still the constant's file

#### Scenario: An acronym

- **WHEN** `config/initializers/inflections.rb` declares the acronym `API`, and code uses `API::HTMLReport`
- **THEN** the constant resolves to `app/services/api/html_report.rb`
- **AND** so it does if a gem's loader maps the file name `html_report` to `HTMLReport`

#### Scenario: Concerns and collapsed folders

- **WHEN** a model includes `Payable`, and the selection holds `app/models/concerns/payable.rb`
- **THEN** the constant resolves to that file
- **AND** a folder that `collapse` names adds no part to a constant

#### Scenario: A folder with a namespace

- **WHEN** a loader calls `push_dir("app/api", namespace: Api)`
- **THEN** `Api::Rentals` resolves to `app/api/rentals.rb`

#### Scenario: Engines and packs

- **GIVEN** `engines/billing` and `packs/fleet` each hold `app/models/invoice.rb`
- **WHEN** a file of `packs/fleet` uses `Invoice`
- **THEN** the constant resolves to the file in `packs/fleet`

#### Scenario: A folder without a file

- **WHEN** code uses `Reports::Daily`, and `app/services/reports/daily.rb` exists with no `reports.rb`
- **THEN** `Reports` is a module of the project and gives no unresolved import

#### Scenario: A constant that nothing holds

- **WHEN** a file uses `Billing::Refund`, the project holds the module `Billing`, and no file declares or names `Refund`
- **THEN** the import is recorded as unresolved

### Requirement: A Ruby class can have several parts

Two files that open one class or module SHALL be parts of one type. Its methods, relations and mixins SHALL come from
every part. A call SHALL name the file of the part that declares the method. A reference to the class alone SHALL name
the file whose path names the class, or else the part with a parent class.

#### Scenario: A class that a second file opens again

- **GIVEN** `app/models/rental.rb` declares `Rental`, and `lib/extensions/rental.rb` opens it again with `late?`
- **WHEN** a controller calls `Rental.find(id).late?`
- **THEN** the call names `late?` with the path of `lib/extensions/rental.rb`
- **AND** the controller references both files

#### Scenario: A namespace in every file

- **WHEN** 40 files of a gem each open `module Fleet`, and one of them declares `Fleet.configure`
- **THEN** a call of `Fleet.configure` names that file, and `Fleet` alone references no other file

### Requirement: Ruby require paths link files

The reader SHALL resolve `require_relative` from the file's own folder, `require`, `load` and `autoload` through the
`lib` folder of the project and of the gems that the repository holds, and a loop that requires each file of a folder.
Paths SHALL be literals, or built from `__dir__`, `__FILE__`, `File.join`, `File.expand_path` or `Rails.root`. A path
that can change, or that names no selected file, SHALL give no edge and no unresolved import.

#### Scenario: Relative and library paths

- **WHEN** `lib/fleet.rb` writes `require_relative "fleet/price"`, `require "fleet/totals"` and
  `autoload :Report, "fleet/report"`
- **THEN** it references `lib/fleet/price.rb`, `lib/fleet/totals.rb` and `lib/fleet/report.rb`

#### Scenario: A folder of files

- **WHEN** a script writes `Dir[File.join(__dir__, "tasks", "*.rb")].each { |path| require path }`
- **THEN** the script references each selected Ruby file directly in `tasks`

#### Scenario: A folder that counts as a project of its own

- **WHEN** `lib/travis/services/` holds `app/`, and `lib/travis/services.rb` requires `travis/services/find_job`
- **THEN** it references `lib/travis/services/find_job.rb`, although the folder counts as a project inside the first one

#### Scenario: A path that can change

- **WHEN** a file writes `require plugin_path`
- **THEN** the map records no reference and no unresolved import for it

### Requirement: A split read keeps Ruby's edges

If the files of a selection are read in separate batches, a constant SHALL still resolve by its path. A split read SHALL
yield no candidate that a whole read does not, unless a file outside the batch holds the only proof that a value is
known, loads relations by itself or changes how a template escapes its output.

#### Scenario: A class in another batch

- **GIVEN** `rentals_controller.rb` uses `RentalTotals`, and `app/services/rental_totals.rb` is in another batch
- **WHEN** only `rental_totals.rb` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `rentals_controller.rb`

#### Scenario: Links that end at their batch

- **WHEN** a class is found only by its declaration, a relation's model is outside the batch, or the code that renders a
  template is
- **THEN** the split read records no call and no candidate that depends on it
- **AND** a whole read of the same snapshot records them

### Requirement: A Ruby call names a declaration that the reader found

The map SHALL record a Ruby call only if the reader found the declaration of the called name in the resolved class, in a
module that it mixes in or in a parent class. A call on `self` or with no receiver SHALL follow the same rule. The
calling file SHALL reference the file of the declaration. `Rental.new` SHALL name `Rental`.

#### Scenario: A service

- **WHEN** a controller calls `RentalTotals.new(rental).total` on line 31, and `rental_totals.rb` declares `total`
- **THEN** the controller's entry references `rental_totals.rb` and lists `RentalTotals` and `total` with their lines
- **AND** the entry of `rental_totals.rb` lists the controller as a caller

#### Scenario: A method of a concern

- **WHEN** `rental.mark_paid` is called, and only the module `Payable`, which `Rental` includes, declares `mark_paid`
- **THEN** the call names `mark_paid` with the path of the module's file

#### Scenario: A helper in a template

- **WHEN** a template calls `rental_price(rental)`, and `app/helpers/rentals_helper.rb` declares `rental_price`
- **THEN** the template's entry lists the call with the path of the helper

#### Scenario: A method that Rails makes

- **WHEN** code calls `Rental.find_by_number("R-1")` or `rental.customer_id`
- **THEN** the map records neither call
- **AND** the file still references the file that declares `Rental`

#### Scenario: Modules that include each other

- **WHEN** a controller includes a module, 20 modules behind it include each other, and the controller calls `super` and
  a method that only its parent class declares
- **THEN** both calls name the file of the parent class

### Requirement: Mixins, delegation and aliases are re-exports

A file that mixes a module in through `include`, `extend` or `prepend` SHALL reference the module's file. A call through
`delegate`, `def_delegator`, `def_delegators`, `alias_method` or `alias` SHALL name the method with the path of the file
that writes it, and that file SHALL reference the class behind it. A constant that takes another class SHALL count as an
alias of that class.

#### Scenario: A delegated method

- **GIVEN** `rental.rb` declares `belongs_to :customer` and `delegate :email, to: :customer`
- **WHEN** a mailer calls `rental.email`
- **THEN** the call names `email` with the path of `rental.rb`
- **AND** the entry of `rental.rb` references the file that declares `Customer`

#### Scenario: A delegated method with a prefix

- **WHEN** `rental.rb` writes `delegate :email, to: :customer, prefix: true` and `delegate :phone, to: :shop, prefix:
  :pickup`
- **THEN** calls of `customer_email` and `pickup_phone` on a rental name those methods with the path of `rental.rb`
- **AND** a method that only `delegate_missing_to` passes on gives no call

#### Scenario: Forwardable

- **WHEN** a class extends `Forwardable`, writes `def_delegators :@totals, :net, :gross` and assigns
  `@totals = RentalTotals.new(rental)`
- **THEN** a call of `net` on it names `net` with the path of that class, whose entry references `RentalTotals`

#### Scenario: Methods that a concern adds to a class

- **WHEN** the concern `Searchable` declares `class_methods do` with `def search`, `Rental` includes it and code calls
  `Rental.search("red")`
- **THEN** the call names `search` with the path of the concern

#### Scenario: A constant that takes a class

- **WHEN** a file writes `LegacyTotals = RentalTotals`, and code calls `LegacyTotals.new(rental)`
- **THEN** the call names the path of that file, and its entry references the file of `RentalTotals`

### Requirement: Ruby code can name a method by its symbol

A symbol or a text that Ruby or Rails uses as a method's name SHALL reference the method that the reader finds in the
same class: a filter or a callback, `validate`, `rescue_from` with `with:`, `helper_method`, `send`, `public_send`,
`try`, `method` and `&:name`. It SHALL give a call only if a method of another selected file is named.

#### Scenario: A filter of a parent controller

- **WHEN** `RentalsController` writes `before_action :require_staff`, and `ApplicationController` declares
  `require_staff`
- **THEN** its entry lists the call `require_staff` with the path of `application_controller.rb`

#### Scenario: A method for each element

- **WHEN** code writes `rentals.map(&:total)`, and `rentals` holds rows of `Rental`, which declares `total`
- **THEN** the map lists the call `total`, and a query in the body of `total` counts as one for each row

### Requirement: Code that hides its target gets no edge

A call whose target is known only at run time SHALL give no edge and no candidate about the target. Its file SHALL stay
in scope with every other result, such as `dynamicCode` for a name from the request. That holds for `method_missing`,
`send` with a name that can change, `define_method` in a loop over names, `const_get` and `constantize` with a value, a
class body from `eval` and a refinement.

#### Scenario: A method from a loop

- **WHEN** a class writes `STATES.each { |state| define_method("#{state}?") { status == state } }`, and code calls
  `rental.open?`
- **THEN** the map records no call for `open?`
- **AND** both files keep their other symbols, references, calls and candidates

### Requirement: A Ruby value takes its class from proof

The reader SHALL give a Ruby value a class only from a relation, a scope, a query, `new`, a constant, a block's source,
a method's returned value, an instance variable of the same class, a YARD or Sorbet type or a rule file. A parameter
SHALL take the class that selected code passes. A name alone SHALL prove nothing.

#### Scenario: Rows of a query

- **WHEN** code writes `rentals = Rental.where(status: "open").order(:due_on)` and `rentals.each do |rental|`
- **THEN** `rental` is a row of `Rental`

#### Scenario: The class of a relation

- **WHEN** `Rental` declares `belongs_to :customer`, `has_many :bikes, through: :rental_items` and
  `belongs_to :agent, class_name: "User"`
- **THEN** `rental.customer` is a row of `Customer`, `rental.bikes` holds rows of `Bike` and `rental.agent` is a row of
  `User`
- **AND** a relation inside `with_options class_name: "User" do` or with `source_type: "User"` holds rows of `User`

#### Scenario: A relation of a class in a namespace

- **WHEN** `Billing::Invoice` declares `has_many :lines`, and the selection declares `Billing::Invoice::Line`,
  `Billing::Line` and `Line`
- **THEN** the relation holds rows of the first of the three
- **AND** without that class it holds rows of the second, and without both rows of the third

#### Scenario: The word for one row

- **WHEN** a class declares `has_many` with `categories`, `boxes`, `statuses`, `people` or `news`
- **THEN** the relation holds rows of `Category`, `Box`, `Status`, `Person` or `News`

#### Scenario: A method that returns rows

- **WHEN** `Rental.open_rentals` is a scope or a class method that returns `where(status: "open").includes(:customer)`
- **THEN** a loop over it holds rows of `Rental` with `customer` loaded

#### Scenario: The signed-in user

- **WHEN** a controller calls `current_user`, and `ApplicationController` declares it with
  `@current_user ||= User.find_by(id: session[:user_id])`
- **THEN** the value is a row of `User`
- **AND** so it is with no declaration if `User` calls `devise`, and `current_admin` is a row of `Admin` if that model
  does
- **AND** a declaration that shows no class, such as `def current_user = context[:current_user]`, returns a row of
  `User` too, and `@current_account` is a row of `Account`, as long as the project declares the model

#### Scenario: The user of the current request

- **WHEN** `Current` extends `ActiveSupport::CurrentAttributes` with `attribute :session` and
  `delegate :user, to: :session`, and a concern assigns `Current.session = Session.find_by(id: cookies.signed[:id])`
- **THEN** `Current.user` is the row that the relation `user` of `Session` gives

#### Scenario: A parameter

- **WHEN** a private method takes `rental`, and its only caller passes a row of `Rental`
- **THEN** the parameter is a row of `Rental`
- **AND** a parameter that no selected code calls with a known value has no class

#### Scenario: Type comments

- **WHEN** a method has the comment `@param rentals [Array<Rental>]` or the signature
  `sig { params(rentals: T::Array[Rental]).void }`
- **THEN** a block variable over `rentals` is a row of `Rental`

#### Scenario: A name with no proof

- **WHEN** a helper reads `order.customer.name`, and nothing says what `order` is
- **THEN** the reader supplies no candidate and records no call for it

### Requirement: Ruby checks use existing names

The reader SHALL supply Ruby candidates with their existing check names, subjects, paths and lines, each from a proven
class, a function of Ruby or the text of a query, and never from a method name alone. It SHALL distinguish code from
texts, comments and HTML. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that register a
route, run a query or leave one to other code.

#### Scenario: A line that looks like a route or a query

- **WHEN** files hold `get "/rentals", to: "rentals#index"` in `config/routes.rb`, `cache.get("rentals")`,
  `params.fetch(:page)`, `Rental.find(id)` and `client.get("/rates")`
- **THEN** the map lists the first line as a route and `Rental.find(id)` as a query
- **AND** it lists no other line as either

#### Scenario: A query that a template runs

- **WHEN** an action sets `@rentals = Rental.late.limit(20)` and `@bikes = @rental.bikes`, and the model has
  `scope :late, -> { where(late: true) }`
- **THEN** the map lists the first line as a query of the controller
- **AND** it lists neither the relation nor the line of the scope

#### Scenario: Routes of Rails

- **WHEN** `config/routes.rb` declares `resources :rentals, only: [:index]` inside `namespace :admin`, and
  `config/routes/api.rb` declares `get "rates", to: "rates#show"`
- **THEN** each line is a route
- **AND** the first file references `app/controllers/admin/rentals_controller.rb` and the second
  `app/controllers/rates_controller.rb`

#### Scenario: Routes of other frameworks

- **WHEN** a Sinatra class or script writes `get "/rentals" do`, a Grape API writes `get :rentals do`, a Roda app writes
  `r.on "rentals" do` and Hanami's `config/routes.rb` writes `get "/rentals", to: "rentals.index"`
- **THEN** the map lists each line as a route

#### Scenario: Code that handles a request with no route beside it

- **WHEN** a selection holds a Rails controller, an ActionCable channel, a Hanami action, a Rack middleware with
  `def call(env)` and a service
- **THEN** the map lists the line of each class but the service as a route
- **AND** a file that registers a route itself lists only the routes that it registers

#### Scenario: Model calls

- **WHEN** code calls ruby-openai, OpenAI's or Anthropic's own SDK, RubyLLM, langchainrb, gemini-ai, the Bedrock
  runtime, Raix or OmniAI through a client, a chat or an assistant of that library
- **THEN** the reader supplies `modelCall` at each call that sends a request
- **AND** a method of the same name on another class supplies none

#### Scenario: Workers and schedules

- **WHEN** a class extends `ApplicationJob` or includes `Sidekiq::Job`, a file schedules work for whenever, Clockwork or
  sidekiq-cron, or a class consumes messages of Karafka, Sneakers or Shoryuken
- **THEN** the reader supplies `workerQueue` at that declaration or call
- **AND** the map lists the line under `jobs` for every inspection kind

#### Scenario: Code about deployments

- **WHEN** `app/models/deployment.rb` writes `has_many :deployments`, and `config/deploy.rb` writes
  `before "deploy", "deploy:check"`
- **THEN** the reader supplies `release` for the second line alone

#### Scenario: Quality structure

- **WHEN** a Ruby method runs past the length limit and another reaches the nesting limit
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a Ruby file is parsed
- **THEN** its text rule candidates are the `release` matches alone

### Requirement: Ruby database checks read relations and limits

The reader SHALL supply `loopQuery` for a query, a write or a lazy relation that is read inside a loop or a block that
runs for each element, and `unboundedRead` for a read of rows with no limit. A relation SHALL run its query only where
code reads its rows. Migrations and seeds SHALL get neither check. The reader SHALL know ActiveRecord, Sequel, Mongoid,
ROM and the clients of PostgreSQL, MySQL, SQLite and Redis.

#### Scenario: A lazy relation

- **WHEN** a loop over rows of `Rental` reads `rental.customer.name`, and nothing loaded `customer`
- **THEN** the database subject receives `loopQuery` at the line of the read
- **AND** `rentals.map(&:customer)` and `rentals.each { it.customer }` give the same result
- **AND** `rental.customer_id` gives none

#### Scenario: A list that nothing reads

- **WHEN** a loop writes `rental.bikes.where(electric: true)` or `rental.bikes.build` and reads no row of either
- **THEN** neither yields a candidate
- **AND** `rental.bikes.each`, `rental.bikes.size` and `rental.bikes.map(&:name)` each yield `loopQuery`

#### Scenario: Reads with no limit

- **WHEN** code reads the rows of `Rental.all`, `Rental.where(status: "open").order(:due_on)`, `Rental.dataset.all` of
  Sequel or `Rental.where(status: "open")` of Mongoid through `each`, `map`, `to_a` or `render json:`
- **THEN** each read yields `unboundedRead` at the line that builds the query
- **AND** none does with `limit`, `first`, `take`, a page of Kaminari, will_paginate or Pagy, a condition such as
  `where(id: ids)`, or `find_each`, `in_batches` and `find_in_batches`

#### Scenario: A query that an action leaves to its template

- **WHEN** an action writes `@rentals = Rental.order(:due_on)`
- **THEN** the line yields `unboundedRead`
- **AND** it yields none if the action writes `@rentals = @rentals.page(params[:page])` after it

#### Scenario: Writes in a loop

- **WHEN** a loop calls `rental.save!`, `rental.update(late: true)`, `Invoice.create!(rental: rental)`,
  `rental.bikes.create(…)` or `rental.destroy`
- **THEN** each yields `loopQuery`
- **AND** `Invoice.insert_all(rows)` after the loop yields none

#### Scenario: The text of a query

- **WHEN** a loop calls `connection.execute("SELECT * FROM rates WHERE id = 1")` or `@db.query(sql)` with such a text on
  an object of no known class
- **THEN** each yields `loopQuery`, because the text proves the query

#### Scenario: The same method on another object

- **WHEN** a loop calls `cache.find(key)`, `list.count`, `hash.select { … }` or `File.exists?(path)`
- **THEN** none of them yields a candidate

#### Scenario: Migrations, seeds and one-time scripts

- **WHEN** a migration, `db/seeds.rb`, a file below `db/data` or a factory reads or writes rows in a loop
- **THEN** the reader supplies no Performance candidate for it

### Requirement: A lead says if loading ahead cannot help

A query that runs for each row even after `includes` SHALL yield `loopQuery` whether or not the relation is loaded, and
its observation SHALL say so. Those are `count`, `sum` with a column, `average`, `minimum`, `maximum`, `exists?`,
`find`, `find_by` and `reload` on a relation, and `where`, `order`, `limit` or `select` with a read after them.

#### Scenario: A count of a loaded relation

- **WHEN** a loop over `Rental.includes(:bikes).limit(20)` prints `rental.bikes.count` and
  `rental.bikes.where(electric: true).first`
- **THEN** each yields `loopQuery` with an observation that says that `includes` does not change it

#### Scenario: Calls that use the loaded rows

- **WHEN** the same loop calls `rental.bikes.size`, `any?`, `first`, `map(&:name)`, `pluck(:name)`, `sum(&:cents)` and
  `select(&:electric?)`
- **THEN** none of them yields a candidate

#### Scenario: A counter cache

- **WHEN** `Bike` declares `belongs_to :rental, counter_cache: true`, and a loop with no `includes` calls
  `rental.bikes.size`
- **THEN** the call yields none
- **AND** `rental.bikes.count` in its place yields `loopQuery`

### Requirement: Ruby rows know which relations are loaded

The reader SHALL follow the loaded relations of Ruby rows from the query to each use. `includes`, `preload`,
`eager_load`, a scope with one of them, `with_attached_…`, `with_rich_text_…` and a `Preloader` SHALL load relations.
`joins` SHALL load none. An array that Ruby makes of a relation SHALL load it. Rows with a type comment alone SHALL
bring what their file loads. If the reader cannot read which relations a call loads, all SHALL count as loaded.

#### Scenario: Nested relations

- **WHEN** rows come from `Rental.includes(:customer, bikes: :brand)`
- **THEN** reads of `rental.customer`, `rental.bikes` and the `brand` of each bike yield no `loopQuery`
- **AND** a read of `bike.category` in the inner loop yields one

#### Scenario: A relation with a scope of its own

- **WHEN** `Shop` declares `has_many :late_rentals, -> { includes(:customer).limit(5) }`, and code loops over
  `shop.late_rentals` and reads `rental.customer`
- **THEN** the read yields no `loopQuery`, and the relation counts as limited

#### Scenario: Calls that load nothing

- **WHEN** a loop over `Rental.joins(:shop)` reads `rental.shop`, and a loop over `Rental.includes(:bikes)` reads
  `rental.brands`, a relation through `bikes`
- **THEN** each read yields `loopQuery`

#### Scenario: Arrays that Ruby makes of relations

- **WHEN** a loop over `Rental.limit(20)` runs `all += rental.bikes`, and another method returns
  `Rental.limit(20).flat_map(&:bikes)`
- **THEN** each of the two lines yields `loopQuery`
- **AND** a loop that counts `late + open`, the sum of two queries, yields none, because the sum is an array

#### Scenario: A parent that Rails knows

- **WHEN** code loops over `rental.bikes` and reads `bike.rental`, and `Bike` declares `belongs_to :rental`
- **THEN** the read yields none
- **AND** a loop over `shop.rentals` that reads `rental.shop` yields none if a concern of `Shop` declares the relation
- **AND** it yields one if the relation has `through`, or if the relation or a `with_options` block around it has
  `inverse_of: :customer`

#### Scenario: The callers of a documented parameter

- **WHEN** a method with the comment `@param rentals [Array<Rental>]` reads `rental.customer` in a loop, and its only
  caller passes `Rental.includes(:customer).limit(20)`
- **THEN** the read yields no `loopQuery`
- **AND** it yields one if the caller passes `Rental.limit(20)`, or if no selected code passes a known row

#### Scenario: Relations that load by themselves

- **WHEN** the project uses the gem `goldiloader`, or the rows come from a query with `strict_loading`
- **THEN** a read of a relation yields no `loopQuery`

#### Scenario: Code that asks before it reads

- **WHEN** a method calls `rental.association(:customer).loaded?` or `rental.bikes.loaded?` and reads that relation in a
  loop
- **THEN** the read yields no `loopQuery`

### Requirement: A Ruby loop counts only if it repeats over data

A loop over a list that the code writes itself SHALL give no `loopQuery`, because the list does not grow with the data.
A list that code adds to SHALL count as data. A loop over batches SHALL give none for one query of each batch, and a
block that runs once SHALL be no loop.

#### Scenario: A list in the code

- **WHEN** a loop with a query runs over `%w[open late]`, a constant that holds a list, `5.times`, `(1..12)` or
  `Rental.statuses`
- **THEN** the query yields no `loopQuery`

#### Scenario: A list that code fills

- **WHEN** code writes `numbers = []`, adds `numbers << row.number` in one loop and runs a query for each of them in
  another
- **THEN** the query yields `loopQuery`

#### Scenario: Batches

- **WHEN** code writes `ids.each_slice(500) { |part| Rental.where(id: part).load }` or
  `Rental.in_batches { |part| part.update_all(late: true) }`
- **THEN** neither yields `loopQuery`
- **AND** a query for each row in the block of `find_each` yields one

#### Scenario: Blocks that run once

- **WHEN** code runs a query in the block of `transaction`, `tap`, `then`, `synchronize` or `File.open`
- **THEN** the query yields none
- **AND** a query in the block of `Rails.cache.fetch` or of a template's `cache` yields none in a loop either

### Requirement: A Ruby loop counts a query one method down

A call in a loop over data SHALL yield `loopQuery` if the called method of the repository runs a query in its own body.
The candidate SHALL have the line of the call and SHALL name the path and the line of the query. If several methods can
run, at least half of them SHALL hold a query. A query two methods down SHALL NOT count.

#### Scenario: A method of the row

- **WHEN** a loop over rows of `Rental` calls `rental.total`, and `total` returns `bikes.sum(:cents)`
- **THEN** the call yields `loopQuery` at its line, with the path and the line of the query
- **AND** so it does if `total` keeps the sum in `@total ||=`, because each row is another object

#### Scenario: A method that keeps its result

- **WHEN** a loop calls `current_rates`, and the method of the same object holds `@current_rates ||= Rate.all.to_a`
- **THEN** the call yields none

#### Scenario: A relation that the caller loaded

- **WHEN** `Rental#bike_names` returns `bikes.map(&:name)`, and a loop over `Rental.includes(:bikes)` calls it
- **THEN** the call yields none
- **AND** it yields `loopQuery` if the rows come from `Rental.limit(20)`

#### Scenario: A row that a service holds

- **WHEN** a loop calls `RentalLabel.new(rental).call`, and `call` prints `rental.number` through `attr_reader :rental`
- **THEN** the call yields none
- **AND** it yields `loopQuery` if the method prints `rental.customer.name`

#### Scenario: A block that runs after the commit

- **WHEN** a loop over data calls `Rental.after_commit { Rental.find_by(number: number) }`
- **THEN** the query yields `loopQuery`, because Rails runs the block once for each element inside the request

### Requirement: A Ruby template is checked through the code that renders it

A template SHALL get the instance variables of the action that renders it, with those that its filters set, and the
values that `render` passes. An action with no `render` SHALL render the template of its own path. A partial with a
collection SHALL run once for each element. A template that no selected code renders SHALL get no candidate from a
value.

#### Scenario: A lazy relation in a page

- **WHEN** `RentalsController#index` writes `@rentals = Rental.limit(20)`, and `rentals/index.html.erb` loops over
  `@rentals` and prints `rental.customer.name`
- **THEN** the line of the template yields `loopQuery`
- **AND** it yields none if the action writes `Rental.includes(:customer).limit(20)`

#### Scenario: A partial for each row

- **WHEN** a page writes `render @rentals`, `render partial: "rental", collection: @rentals` or
  `render "rental", rental: rental` in a loop, and `_rental.html.erb` prints `rental.customer.name`
- **THEN** the line of the partial yields `loopQuery` unless each rendering code loaded `customer`

#### Scenario: Two actions render one template

- **WHEN** two actions render one template, and only one of them loaded `customer`
- **THEN** the read yields one `loopQuery` whose observation names the action that did not

#### Scenario: A template of a parent controller

- **WHEN** `Admin::RentalsController` extends `ApplicationController`, its `index` has no template of its own but
  `application/index.html.erb` exists, and it writes `render "flash"` with only `application/_flash.html.erb` there
- **THEN** both files are the templates of that controller's code

#### Scenario: Rows that a controller with a namespace renders

- **WHEN** a page of `Admin::RentalsController` writes `render @rentals`, and the selection holds
  `admin/rentals/_rental.html.erb` and `rentals/_rental.html.erb`
- **THEN** the first of the two gets the rows

#### Scenario: One action with several templates

- **WHEN** `index.html.erb`, `index.turbo_stream.erb`, `index.json.jbuilder` and `index.html+phone.erb` stand beside
  each other
- **THEN** each of them gets the instance variables of `index`

#### Scenario: Components

- **WHEN** a page renders `RentalRowComponent.with_collection(@rentals)`, the component writes
  `with_collection_parameter :rental` and keeps `@rental = rental`, and its template prints `@rental.customer.name`
- **THEN** the line of the component's template yields `loopQuery` unless `customer` is loaded
- **AND** a component without that line gets each row as `rental_row`, the name that its class gives it

#### Scenario: A variable with no known rows

- **WHEN** a partial reads `order.customer`, and no selected code renders it
- **THEN** the partial yields no candidate

### Requirement: A serializer is checked through the code that gives it rows

A serializer's methods and blocks SHALL run once for each row that selected code gives it. That holds for
ActiveModel::Serializers, Blueprinter, Alba, jsonapi-serializer, Grape entities, jbuilder partials and GraphQL types. A
serializer inside another SHALL get the relation's rows. A dataloader or a batch loader SHALL clear its reads.

#### Scenario: A list of rows with a lazy relation

- **WHEN** an action writes `render json: RentalBlueprint.render(Rental.limit(20))`, and the blueprint declares
  `field(:customer_name) { |rental| rental.customer.name }`
- **THEN** the line of the field yields `loopQuery`
- **AND** it yields none after `Rental.includes(:customer)`

#### Scenario: A serializer that Rails finds by a name

- **WHEN** an action writes `render json: @rentals` with rows of `Rental`, and the project declares `RentalSerializer`
  with `has_many :bikes`
- **THEN** `has_many :bikes` yields `loopQuery` unless `bikes` is loaded

#### Scenario: A GraphQL field

- **WHEN** a query type's method `rentals` returns `Rental.limit(20)` for a field of the type `[Types::RentalType]`, and
  `RentalType#customer` returns `object.customer`
- **THEN** that line yields `loopQuery`
- **AND** it yields none if the method uses `dataloader` or a `BatchLoader`

#### Scenario: A single row

- **WHEN** code gives a serializer one row from `Rental.find(params[:id])`
- **THEN** a read of `rental.customer` in the serializer yields none

### Requirement: Ruby request and fan-out checks read real limits

The reader SHALL supply `blockingRequest` for a web request, a remote read or a sleep that runs in request code, and
`unboundedRead` under Concurrency and jobs for concurrent work over input with no limit. A job, a rake task, a schedule,
a migration and a seed SHALL NOT be request code. Only a real limit SHALL clear a fan-out.

#### Scenario: A web request in a controller

- **WHEN** an action calls `Net::HTTP.get(uri)`, `Faraday.get(url)`, `HTTParty.post(url)`, `RestClient.get(url)`,
  `Typhoeus.get(url)`, `Excon.get(url)`, `HTTP.get(url)`, `HTTPX.get(url)`, `URI.open(url)` or `sleep 2`
- **THEN** each yields `blockingRequest`
- **AND** the same call in a class that extends `ApplicationJob` or includes `Sidekiq::Job` yields none

#### Scenario: A client in an instance variable

- **WHEN** a service writes `@connection = Faraday.new(url: RATES_URL)` in `initialize` and `@connection.get("/today")`
  in a method that a controller calls
- **THEN** the call of `get` yields `blockingRequest`

#### Scenario: A service behind a job

- **WHEN** a controller calls `ImportJob.perform_later`, and only the job calls a service that sends a web request
- **THEN** the finding pass gets no `blockingRequest` for the service
- **AND** it gets one if the controller calls the service itself, or runs the job with `perform_now`

#### Scenario: Mail

- **WHEN** an action calls `RentalMailer.receipt(rental).deliver_now` and another calls `deliver_later`
- **THEN** only the first yields `blockingRequest`

#### Scenario: Work with no limit

- **WHEN** code writes `urls.map { |url| Thread.new { fetch(url) } }.each(&:join)`, or starts one
  `Concurrent::Promises.future` or one async task for each element
- **THEN** the start yields `unboundedRead` under Concurrency and jobs
- **AND** `Parallel.map(urls, in_threads: 5)`, a thread pool of a set size, an `Async::Semaphore`, `each_slice(5)`
  around the threads and a list that the code writes itself yield none

### Requirement: Ruby Security checks need a value that can change

The reader SHALL supply the existing Security checks for Ruby operations whose operand can change. A literal, a
constant, a setting, a number, a value escaped for that operation and a result that the read shows to be known SHALL
stay clear. A migration, a seed and a factory SHALL yield no Security candidate. An observation SHALL name the operation
and never show an argument.

#### Scenario: A query built from a value

- **WHEN** code calls `Rental.where("number = '#{number}'")`, `Rental.joins("JOIN #{table}")`,
  `Rental.sum(params[:column])`, `Rental.find_by_sql("… #{number}")`, `connection.execute(sql + number)`,
  `Rental.find_or_create_by("number = '#{number}'")` or `Rental.order(Arel.sql(params[:sort]))`
- **THEN** each yields `rawQuery`
- **AND** `where(number: number)`, `where("number = ?", number)`, `where("#{table_name}.id = ?", id)`,
  `exists?(params[:id])`, `find(params[:id])` and `connection.quote(number)` in the text yield none

#### Scenario: A sort order

- **WHEN** code calls `Rental.order(params[:sort])` or `Rental.pluck(params[:column])`
- **THEN** each yields `rawQuery` only if a requirement of the project names a Rails release before 6.1

#### Scenario: A half escape

- **WHEN** code calls `where("number LIKE '%#{sanitize_sql_like(query)}%'")`, `where("cents = %s", value)`,
  `where(sanitize_sql("number = '#{number}'"))`, `where("cents = #{connection.quote_string(cents)}")` or
  `where("number = '#{Regexp.escape(number)}'")`
- **THEN** each yields `rawQuery`, because none of these calls makes the value safe
- **AND** `where(sanitize_sql(["number = ?", number]))` and `where("number = '#{connection.quote_string(number)}'")`
  yield none

#### Scenario: Columns that the request lists

- **WHEN** code calls `Rental.select(params[:fields].split(","))`, `Rental.group(*params[:columns])`,
  `Rental.joins(*params[:tables])` or `Rental.where(*params[:filter])`
- **THEN** each yields `rawQuery`
- **AND** `Rental.select(params[:fields] & %w[number note])` and `"TRUNCATE #{table}"` for a name from
  `connection.tables` yield none

#### Scenario: A method that binds one of its arguments

- **WHEN** `Rental.like(column, value)` returns `sanitize_sql_array(["#{column} LIKE ?", "%#{value}%"])`
- **THEN** `Rental.where(Rental.like(params[:column], "open"))` yields `rawQuery`
- **AND** `Rental.where(Rental.like("number", params[:query]))` yields none

#### Scenario: A list that grows

- **WHEN** a method starts `parts = ["id"]`, calls `parts.push(params[:sort])` and passes `Arel.sql(parts.join(", "))`
  to `order`, or adds `"--title=#{name}"` to the words of a command and calls `system(words.join(" "))`
- **THEN** the first yields `rawQuery` and the second `shellCommand`
- **AND** `system(*words)` yields none, and neither does `where(parts)` if the first item is `"number = ?"`

#### Scenario: A value that a condition checks

- **WHEN** an action goes on only if `%w[number note].include?(params[:sort])` holds, or only if
  `params[:sort].match?(/\A[a-z_]+\z/)` does, and puts the value into a query, a command, a path or a page
- **THEN** none of them yields a candidate
- **AND** `params[:sort].constantize` after the pattern yields `dynamicCode`, and none after the list
- **AND** each of them counts as open after `/^[a-z]+$/`, after `/\A[\w ]+\z/`, after `unless` with `return if open?` in
  it, and once the code adds `<< params[:order]` to the checked text

#### Scenario: A request value that a controller keeps

- **WHEN** a `before_action` runs `@type = params[:type]`, in the controller or in its parent, and an action calls
  `@type.constantize`
- **THEN** the call yields `dynamicCode` with the request's mark
- **AND** it yields none if a `before_action` ends the request unless `%w[Rental Shop].include?(@type)` holds, or if the
  value is `params[:type].presence_in(%w[Rental Shop])`

#### Scenario: A column with the name of a key

- **WHEN** a page prints `raw @site.tracking_id`, and no relation, class or method is named `tracking`
- **THEN** the line yields `rawHtml`
- **AND** `raw @site.shop_id` yields none if a model has `belongs_to :shop`
- **AND** `raw typed_total` yields one if only the comment `# @return [Integer]` says that the method returns a number

#### Scenario: Shell commands

- **WHEN** code calls `system("convert #{name}")`, `` `convert #{name}` ``, `Open3.capture2("convert #{name}")`,
  `IO.popen("convert #{name}")` or `open(params[:name])`
- **THEN** each yields `shellCommand`
- **AND** `system("convert", name)`, `IO.popen(["convert", name])` and a value from `Shellwords.escape` yield none

#### Scenario: Code and objects

- **WHEN** code calls `eval(text)`, `instance_eval(text)`, `ERB.new(text).result`, `render inline: text`,
  `Marshal.load(data)`, `YAML.unsafe_load(data)` or `JSON.load(data)` with a value that can change
- **THEN** each yields `dynamicCode`
- **AND** `YAML.safe_load(data)`, `JSON.parse(data)` and `instance_eval { … }` yield none
- **AND** `YAML.load(data)` yields one only if the Gemfile or a gemspec names a Ruby release before 3.1

#### Scenario: Code that the request names

- **WHEN** code calls `params[:type].constantize`, `Object.const_get(params[:type])`, `rental.send(params[:event])` or
  `rental.public_send(params[:event])`
- **THEN** each yields `dynamicCode`
- **AND** none does if the name comes from a hash or a list that the code writes itself, or from a value that no request
  reaches

#### Scenario: Files

- **WHEN** code calls `File.read("exports/#{params[:name]}")`, `send_file params[:path]`, `render file: params[:page]`,
  `Rails.root.join(params[:name]).delete`, `Rails.root.join("exports", params[:name])` with a read after it or
  `File.write` with an upload's `original_filename`
- **THEN** each yields `fileSystemPath`
- **AND** so does `File.read(path)` after `log(path)` if a part of `path` after its folder can change
- **AND** `File.basename(params[:name])` in the path, the upload's own `path` and a folder from a setting yield none

#### Scenario: A folder from another place

- **WHEN** code calls `send_file upload_folder.join(params[:name])` with a folder from a method, a setting or a constant
  of another file, `send_file Pathname.new("/srv/exports") / params[:name]` or `Pathname.new(params[:path]).read`
- **THEN** each yields `fileSystemPath`
- **AND** `upload_folder.join("terms.pdf")` and `params[:names].join(", ")` yield none

#### Scenario: Addresses

- **WHEN** code calls `Net::HTTP.get(URI(params[:url]))`, `Faraday.get(params[:url])` or `URI.open(params[:url])`
- **THEN** each yields `requestUrl`
- **AND** a known host with a value in its query yields none
- **AND** `"https://api.example.com?name=#{name}"`, an address from a method that writes its host, and
  `"#{BASE_ADDRESS}#{path}"` in a method whose callers write paths such as `"/rentals/1"` yield none
- **AND** `"https://api.example.com#{params[:path]}"` yields one, because the value can go on with the host

#### Scenario: Output with no escape

- **WHEN** a Rails page prints `raw rental.note`, `rental.note.html_safe`, `<%== rental.note %>`, `!= rental.note` in
  Haml or `== rental.note` in Slim, or an action calls `render html: "<b>#{note}</b>".html_safe`
- **THEN** each yields `rawHtml`
- **AND** `<%= rental.note %>`, `sanitize(rental.note)`, `raw rental.to_json`, `"<b>".html_safe + rental.note`, a
  `.text.erb` template and a call of a helper that builds its HTML from `tag` or `content_tag` yield none

### Requirement: The framework decides which output is HTML

The reader SHALL read a template's output by the rules of the project's framework. In Rails, Hanami and Phlex an output
SHALL count as escaped unless the code says otherwise. In Sinatra and Roda it SHALL count as HTML unless the app turns
escaping on, and a text that a route returns SHALL count as a page. In a project with both kinds, the folder and the
name of the template SHALL decide.

#### Scenario: A Sinatra page

- **WHEN** a Sinatra route calls `erb :rental` after `@note = params[:note]`, and `views/rental.erb` prints
  `<%= @note %>` and `<%== @note %>`
- **THEN** only the first yields `rawHtml`
- **AND** with `set :erb, escape_html: true` only the second does

#### Scenario: The text of a route

- **WHEN** a Sinatra route returns `"<h1>#{params[:name]}</h1>"`, or a Roda block does
- **THEN** the line yields `rawHtml`
- **AND** `Rack::Utils.escape_html(params[:name])` in the text or `content_type :json` before it clears the line

#### Scenario: A template of no known framework

- **WHEN** no selected code renders `views/rental.erb`, and the project's Gemfile names `sinatra` and no `rails`
- **THEN** the template is read by Sinatra's rule

#### Scenario: A project with both frameworks

- **WHEN** a Gemfile names `rails` and `sinatra`, and `views/rental.erb` and `app/views/rentals/show.html.erb` both
  print `<%= @note %>`
- **THEN** only the first yields `rawHtml`

### Requirement: Ruby gem uses and Gemfile rows come from the source reader

For Tech Stack the reader SHALL list each use of a name that a listed public gem declares and no selected file does: a
constant, a `require` path and a method that a class body, a routes file, a configuration or a template calls with no
receiver. Each use SHALL name all gems that declare the name. A name of Ruby's core SHALL never count as a use. It SHALL
list the dependencies of each `Gemfile`, `gems.rb` and gemspec with requirements, groups, sources and lines, and SHALL
run none of them.

#### Scenario: A constant and a macro

- **WHEN** a model calls `has_paper_trail` on line 3 and `Money.new(cents)` on line 9, and no selected file declares
  either
- **THEN** the reader lists both uses with their lines and the gems `paper_trail` and `money`
- **AND** `Struct.new` and a name that no listed gem declares are no uses

#### Scenario: A library that Ruby ships

- **WHEN** a file calls `JSON.parse`
- **THEN** the reader lists a use of the gem `json`, and Tech Stack counts it only for a project that lists that gem

#### Scenario: A name that several gems declare

- **WHEN** a file calls `Paperclip::Attachment.new`, which `paperclip` and its fork `kt-paperclip` declare
- **THEN** the use names both gems, and the project's lock decides

#### Scenario: A helper in a template

- **WHEN** a template calls `local_time(@rental.starts_at)`, and no selected file declares the method
- **THEN** the reader lists a use of the gem `local_time`
- **AND** such uses are the first ones left out if a file has more uses than the reader keeps

#### Scenario: A constant of the project

- **WHEN** the project declares `Money` itself
- **THEN** `Money.new(cents)` is no use

#### Scenario: A Gemfile

- **WHEN** a Gemfile holds `gem "rails", "~> 8.0", ">= 8.0.2"`, a `group :development, :test do` block, a
  `source "https://gems.acme.example" do` block, `gem "fleet", path: "engines/fleet"`, `gemspec` and
  `%w[rspec-core rspec-mocks].each { |name| gem name }`
- **THEN** each gem has a row with its requirements, its groups, its kind of source and its line

#### Scenario: A Gemfile with conditions

- **WHEN** a Gemfile puts a gem below `if ENV["EDGE"]` and reads another Gemfile with `eval_gemfile "gemfiles/tools.rb"`
- **THEN** the gem has a row that says it is conditional
- **AND** the rows of `gemfiles/tools.rb` belong to the first Gemfile if that file is selected

#### Scenario: Declarations that cannot be read

- **WHEN** a Gemfile calls `gem` with a name that can change
- **THEN** the other rows stay, and the manifest says that it holds declarations that the reader could not read

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read meets a Gemfile
- **THEN** its result holds no manifest row and no gem use

### Requirement: Each search of the Ruby reader has a limit

Each search over scopes, parents, mixins, aliases, values and blocks SHALL stop at a limit and keep what it found. A
file with more operations or values than the reader keeps SHALL be reported as unread. A result SHALL hold each long name
once. A value with more choices than the reader keeps SHALL count as unknown.

#### Scenario: Mixins in a circle

- **WHEN** 5,000 modules include each other, and a class that includes one of them calls a method that none declares
- **THEN** the read ends with no call for it, inside the time that a file of that size takes

#### Scenario: One class in thousands of files

- **WHEN** 20,000 files open the same module, and each calls a method of it
- **THEN** the read stays inside its time and memory limits

#### Scenario: Blocks inside blocks

- **WHEN** a file nests 10,000 blocks, or one hash holds 200,000 pairs
- **THEN** the read ends inside its time and memory limits, and every other file of the read keeps its results

#### Scenario: More operations than a file can keep

- **WHEN** a file or a template has more than 32,768 operations, or its lists have more than 262,144 values together
- **THEN** the read reports it as unread

#### Scenario: Thousands of variables and templates

- **WHEN** an action sets 4,000 instance variables and renders 1,000 templates
- **THEN** each template gets the first 64 of them in the order of their names, and at most 256 together with those that
  the filters set
- **AND** the read ends inside its time and memory limits

#### Scenario: Files that loops load

- **WHEN** a file loads the 4,200 files of a folder in 200 loops with 60 folder patterns each
- **THEN** the reader follows 4,096 files from it, and the file keeps its other results

#### Scenario: One long list for several enums

- **WHEN** a model gives one list of 100 words to three enums
- **THEN** the first 256 values get their methods, and the later ones get none
- **AND** a small model whose enums have long values keeps its parent class

#### Scenario: Hundreds of large Gemfiles

- **WHEN** 40 folders each hold a Gemfile with 4,000 gems, and each gem has eight requirements
- **THEN** the manifests that fit into 32 MB keep their gems
- **AND** each manifest past that limit is one coverage gap

### Requirement: The Ruby grammar stays inside the build and read limits

CI SHALL build the binary with the Ruby grammar on its standard runner, with no new Dockerfile step. The grammar SHALL
be pinned to one commit. A read of Ruby at the size limit SHALL stay inside the time and memory limits that hold for
every language.

#### Scenario: CI builds the binary

- **WHEN** CI's `source-reader` job builds the crate with the Ruby grammar
- **THEN** the image is published as before, and both service images copy the binary from it

#### Scenario: A file made to be slow

- **WHEN** a selected file holds 5 MB of nested texts, heredocs or operators
- **THEN** the read reports that file as unread if it passes the parse limit, and the other files keep their results

### Requirement: Swift symbols span their declarations
For iOS, macOS, package and server code the reader SHALL record names, kinds, containing symbols and inclusive ranges for functions, methods, initializers, computed properties, classes, structs, enums, actors, protocols and extensions. Attributes and leading documentation belong to the range. A malformed declaration SHALL NOT hide independent symbols.

#### Scenario: A computed property inside an extension
- **WHEN** an extension adds a documented property with a getter followed by a method
- **THEN** a citation inside the getter selects that property and its container without including the next method

#### Scenario: Declarations with the same base name
- **WHEN** two initializers use different argument labels and one has attributes
- **THEN** each keeps its own lines and container even if a call cannot be disambiguated

### Requirement: Swift resolves names within selected targets
The reader SHALL use prepared text with tree-sitter-swift 0.7.4, retain original ranges and derive membership from literal package targets and Xcode source membership including synchronized groups, exceptions and shared files. It SHALL resolve references within each target without explicit imports, local imports and proven package products. Missing project data SHALL use directory boundaries with uncertainty recorded. No repository code SHALL execute.

#### Scenario: Two targets have a Store
- **WHEN** the app calls Store without an import and another target defines its own Store
- **THEN** the app references its own declaration and records the call with a line, even across split batches
- **AND** a file shared by both targets keeps separate resolutions without joining those two types

#### Scenario: Membership changes
- **WHEN** a package uses custom paths, explicit sources and excludes, or a synchronized Xcode directory removes an exception
- **THEN** each selected file belongs only to the resulting targets and an excluded path cannot supply an edge

#### Scenario: Unreadable metadata
- **WHEN** neither target description can be read
- **THEN** separate package roots and source directories remain separate and the coverage note identifies the fallback

### Requirement: Swift relationships retain uncertain callers
The map SHALL connect extensions to their owners and requirements to proved implementations. It SHALL emit file references, callers, calls and forwarders for explicit re-exports and type aliases. A possible use with no unique destination SHALL remain in scope with an explanation. No framework call list SHALL classify Swift operations or changes between releases.

#### Scenario: A protocol default and an override
- **WHEN** an extension supplies a default and a conforming type supplies its own implementation
- **THEN** the related declarations remain reachable and an existential call with no unique receiver has no invented destination

#### Scenario: An uncertain dispatch
- **WHEN** overloads, key paths, Objective-C bridging, missing files or a split prevent proof of a link
- **THEN** the read names the limitation, retains plausible callers and refuses to claim a precise edge or a proved unused declaration

### Requirement: Swift fits the existing reader envelope
At the current inspection size limit every kind SHALL meet the existing time, memory and output budgets with two worker slots on both Swift-only and mixed scaled selections. CarlNotes builds and tests SHALL need neither Swift nor Xcode.

#### Scenario: Large repeated projects
- **WHEN** the two selections reach 345,000,000 bytes
- **THEN** each copied target resolves within its project, each measured limit retains at least half its headroom and the report records elapsed time, peak memory and binary sizes before and after

#### Scenario: Large project metadata
- **WHEN** an OpenStep project up to 4 MB or Xcode 27 JSON project up to 2 MB assigns a file to two targets
- **THEN** keep both memberships without increasing ordinary source limits
- **AND** XcodeGen or Tuist inputs without a usable project yield folder membership and a note
