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

TypeScript, JavaScript and Go SHALL have full support: symbols with a kind, a name and a line range, imports resolved
for their ecosystem, calls and syntax rules. Every other inspectable language SHALL have read-only support and SHALL
keep the declarations, imports and signals its map entry held before the source reader.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript api, a Go service and a Python worker
- **THEN** the TypeScript and Go files get symbols with line ranges and resolved imports
- **AND** the Python files keep their earlier map entries and the checks that apply to every language

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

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

Imports SHALL resolve from the selected files alone: relative paths, `package.json` workspaces, `tsconfig` paths and
Go modules through `go.mod` and `go.work`. No repository's own package names SHALL be built into the resolver.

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

- **WHEN** a Python file runs a query inside a loop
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
snapshot. The Inspection SHALL report what was found and mark the read partial.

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

For a Code Quality or a Tech Stack read the source reader SHALL return each use of an imported package with its file,
line, bound name and api, and each dependency's line in `package.json` and `go.mod`. A name declared again in an inner
scope SHALL NOT count as a use. A Performance or a Security read uses neither, and its result SHALL hold none.

#### Scenario: A renamed import

- **WHEN** a file imports `fetch as request` from a package and calls `request` twice
- **THEN** the result holds exactly those two call sites under the name `request`

#### Scenario: A shadowed name

- **WHEN** a function declares its own `request` and calls it
- **THEN** that call is no call site of the package

#### Scenario: A Go selector

- **WHEN** a Go file imports `github.com/go-chi/chi/v5` and calls `chi.NewRouter()`
- **THEN** the result holds a call site of that module with the api `NewRouter`
