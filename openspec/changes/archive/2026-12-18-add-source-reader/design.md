# Design

## Context

See `proposal.md` for the motivation. This section holds only what shapes the approach.

An Inspection reads its source in child processes of the worker. `inspectionSourceReader.ts` starts
`inspectionMapChild.ts`, measures that child and every process it starts, ends the tree at 90 seconds or 768 MiB and
splits a failing batch down to one file before it joins the rest. The child builds the map in
`inspectionRepositoryMap.ts` with regular expressions. Babel runs elsewhere:

| Where Babel runs | Module | Process |
| --- | --- | --- |
| Function length and nesting | `qualityStaticChecks.ts` | the Quality reader child |
| Calls with a value that is not constant | `securityStaticChecks.ts` | the Security reader child |
| Tech Stack call sites, with scope analysis | `packageCallSites.ts` | the worker itself |
| The line of a dependency in `package.json` | `verifyPackageChanges.ts` | the worker itself |

The Performance checks in `inspectionStaticChecks.ts` are line patterns that run on every language and on deployment
files. They use no parser.

The scoped reads change (`scope-inspection-reads`) merged and was archived on 2026-12-17, and this change starts from
it. Its scopes and its cleanup, structure and duplication scanners read `InspectionRepositoryMapFile`.

Three rules from `packages/pipeline/inspections/AGENTS.md` bind every decision below. An Inspection never fails fast.
A step that cannot finish is skipped and recorded. Once model money is spent the Inspection ends with a report.

## Babel baseline

Captured on 2026-12-17 before any code changed, on an Apple M5 Max with 18 cores and 36 GiB, macOS 26.6 and Bun 1.4.3
(the repository pins 1.4.4). `baseline/` holds the raw output of all 15 runs. Each row is the median of 5 cold runs of
`bun run benchmark:inspection-reader --path <tree> --kind <kind> --runs 5 --json`.

Pinned commits:

- CarlNotes at `215ebd39ee41a8fbb09f8249d223cc72125dd2e8`
- Temporal TypeScript SDK at `fa621726a4a65d75f8151858499ba92ff7528249`
- VS Code at `d14040b32d2ee6071eefcd774c832c7c2cc10fd8`, the latest commit on `main` when pinned, committed
  2026-12-17T14:36:48Z

| Repository and kind | Inspectable MB | Files | Parse ms | Peak reader MB | MB per MB | ms per MB | Failed files | Symbols | Imports resolved | Imports unresolved | Candidates | Static check ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes performance | 18.35 | 4,317 | 273 | 249.5 | 13.60 | 14.88 | 0 | 47,531 | 17,746 | 8,589 | 297 | 553 |
| CarlNotes quality | 29.18 | 6,018 | 392 | 333.9 | 11.44 | 13.43 | 0 | 67,909 | 23,877 | 11,303 | 1,052 | 5,332 |
| CarlNotes security | 47.19 | 8,338 | 619 | 391.7 | 8.30 | 13.12 | 0 | 67,880 | 23,980 | 11,201 | 770 | 2,274 |
| CarlNotes upgrades | 26.84 | 5,677 | 374 | 313.6 | 11.69 | 13.94 | 0 | 66,774 | 23,765 | 11,138 | 69 | 2,429 |
| Temporal performance | 2.66 | 450 | 61 | 101.9 | 38.32 | 22.94 | 0 | 5,709 | 704 | 867 | 102 | 76 |
| Temporal quality | 5.52 | 952 | 96 | 136.5 | 24.73 | 17.39 | 0 | 15,138 | 1,414 | 2,111 | 466 | 890 |
| Temporal security | 5.59 | 964 | 97 | 136.7 | 24.44 | 17.34 | 0 | 15,151 | 1,414 | 2,117 | 208 | 380 |
| Temporal upgrades | 5.14 | 886 | 93 | 136.9 | 26.60 | 18.08 | 0 | 15,092 | 1,414 | 2,080 | 10 | 463 |
| VS Code performance | 50.00 | 5,514 | 613 | 423.6 | 8.47 | 12.26 | 0 | 115,527 | 12,863 | 19,434 | 198 | 1,909 |
| VS Code quality | 47.87 | 5,447 | 597 | 397.7 | 8.31 | 12.47 | 0 | 109,422 | 12,865 | 17,555 | 1,416 | 5,788 |
| VS Code security | 50.00 | 5,569 | 594 | 434.9 | 8.70 | 11.88 | 0 | 115,005 | 12,863 | 19,358 | 897 | 2,434 |
| VS Code upgrades | 50.00 | 5,530 | 616 | 415.6 | 8.31 | 12.32 | 0 | 115,500 | 12,863 | 19,425 | 61 | 4,237 |

MB is the decimal megabyte the benchmark reports. The Tech Stack candidates are the statically identified
dependencies. VS Code's tree is over the 50 MB limit, so the existing selection cut it to what fits.

Scaled mode (`--scaled --json`, kind performance, 25 MB steps, one run a step) repeats whole files at new paths:

| Repository | Largest completed step | Peak there | First step that stopped | Reason |
| --- | ---: | ---: | ---: | --- |
| CarlNotes | 150 MB in 1,979 ms | 799.0 MB | 175 MB | memory, 821.8 MB against 805.3 MB |
| Temporal TypeScript SDK | 300 MB in 3,223 ms | 775.2 MB | 325 MB | memory, 845.8 MB |
| VS Code | 125 MB in 1,388 ms | 719.8 MB | 150 MB | memory, 871.7 MB |

No step reached the 90-second limit, and no file failed to parse. Peak memory at the 50 MB step was 351.3 MB on
CarlNotes, 245.6 MB on the Temporal SDK and 422.4 MB on VS Code.

### What the baseline does and does not measure

1. **The measured reader never runs Babel.** `measureRead` measures `readInspectionSource`, the regular expression
   map child. Scaled mode returns at the map boundary and runs no static check. Every memory number above is the map
   child's.
2. **Babel shows up only as time.** The static check column includes the Babel children: 5.3 seconds for a Quality
   read of CarlNotes against 0.4 seconds for the map. The benchmark does not measure the memory of those children, of
   the in-process Tech Stack parse or of the snapshot child and it runs one slot.
3. **Today's reader finishes a 50 MB repository.** The request cites a fixture that completed 25 MB at 449 MB and
   stopped at the 50 MB step. That reproduces only on `model-calls`, whose 9 files total 3,140 bytes: scaled to 25 MB
   it is 71,656 files of about 350 bytes and peaks at 476.6 MB, and at 50 MB it stops on memory at 848.2 MB. Real
   repositories with ordinary file sizes first stop between 150 and 325 MB.
4. **Memory tracks the snapshot, not the parse.** The reader holds every file's text, receives a second copy over IPC
   and builds the map as JavaScript objects. That costs 8 to 14 MB for each MB of source at production sizes.
5. **Today's reader misses the new headroom rule at 50 MB.** Half of 768 MiB is 402.7 MB. VS Code's 50 MB selection
   peaks at 397.7 to 434.9 MB. The limit can rise only if the new read path costs less memory for each MB than
   today's, which decision 3 is for.

Because of points 1 and 2 the first apply task extends the benchmark to measure the static check children and
captures those numbers on the same three commits before Babel is deleted. They are the only Babel memory numbers the
post can use.

## Goals / Non-Goals

**Goals:**

- One source reader reads syntax for every inspection kind in its own process with the limits and recovery today's
  readers have.
- TypeScript and JavaScript output matches today's candidates and call sites on every eval fixture and on CarlNotes at
  the pinned commit, with every difference listed in this document.
- Go is fully supported: map, static checks for every kind, verification and Tech Stack.
- No other inspectable language loses what its map entry holds today.
- The size limit rises. Whichever process sets it is fixed in this change and measured again, until the headroom rule
  of decision 14 gives the largest size this design can read.
- A pass that the deploy interrupts ends with a report and pays for no step twice.

**Non-Goals:**

- The clone detector, the secret scanner and the reachability, boundary and cycle scanners stay in TypeScript and keep
  reading the map. Moving them is a later change.
- The finding pass keeps reading files from memory in the worker. If that sets the limit, decision 14 names it with its
  numbers and a later change redesigns it.
- No further languages. Python, Rust and the rest stay read-only and follow the pattern Go sets.
- Reviewed replacements through the `carlnotes.replacements` key stay npm-only because `go.mod` has no place for it.
- The root dev dependency on `@babel/parser` stays for `scripts/commentGroups.ts`.

## Decisions

### 1. Name, folder and modules

The domain noun is **source reader**, `sourceReader` in TypeScript, and the crate and binary are `source-reader`. A
`RepositoryReader` fetches a repository's files, and the source reader reads their syntax. The domain-model skill has
no `RepositoryReader` row today, so the new row sits beside Repository map and names both. The row also says that the
source reader has nothing to do with a Topic's Sources.

`inspectionSourceReader.ts` keeps its name: it is the parent that runs a read and measures it. The new TypeScript
modules are `packages/contracts/sourceReader.ts` (the contract and the rules version),
`packages/pipeline/inspections/sourceReader.ts` (starts the binary and converts its result),
`readAvailableSource.ts` (the recovery of decision 4 and the one read of a snapshot in memory) and
`readerTreeMemory.ts` (the memory samples of the reader's process tree).

The crate lives in `crates/source-reader/` at the repository root. `apps/*` and `packages/*` are Bun workspaces that
the image copies whole, and the structure, boundary and dead-code checks walk only those folders. A root-level
`crates/` keeps the crate's source out of the image and out of those checks. One crate needs no Cargo workspace.
*Alternative:* a folder inside `packages/pipeline`. Rejected because the image would hold the source and a `target/`
folder would sit inside a TypeScript package.

Modules follow code-style rule 20: `src/main.rs` reads the request and writes the result, `src/lib.rs` exports one
snake_case module per concern, a module with children is `name.rs` beside a `name/` folder, unit tests sit in
`#[cfg(test)] mod tests` and integration tests sit in `tests/`. The crate's AGENTS.md lists the modules. Library
modules return their own `thiserror` enums, and `anyhow` appears only in `main`. The one `unsafe` block is in
`read_limits.rs`: the macOS read of the process's own peak memory.

### 2. One run for each read, from the map child

The binary runs once for each read, started by `inspectionMapChild.ts`. Its one result holds the map, the inspection
kind's candidates from syntax and text rules, the package call sites and the manifest facts.

- The Quality and Security reader children stop parsing. They receive the syntax candidates and the call sites from
  the primary result and keep their text scanners. They take the files from the snapshot stream of decision 3, one at
  a time, and keep facts about each file, never its text (`qualityFileFacts.ts`). A stream that ends before the number
  of files the request names is an error, so checks that saw only some files never report a result.
- `readDependencies` takes the call sites and manifest facts as inputs. The worker no longer parses customer code in
  its own process.
- `compareInspectionFindings.ts`, `inspectionCandidates.ts`, `inspectionReadDependencies.ts`, the benchmark and the two
  eval scripts call `runPerformanceStaticChecks` today. Each receives the candidates from the read's result or runs
  the read through the same child entry point if it has no result at hand.
- The worker and the api build no map. `inspectionFinder.ts`, `inspectionSubjectSessions.ts` and
  `inspectionReadPreview.ts` rebuild one in process today for the files a session or a quote may see. Each filters the
  read plan's map to those files instead. A reference or a caller outside them is dropped, as today's rebuild drops it.
  A file the session sees only in part keeps the symbols inside that part, and its `bytes` come from the text it sees.
- `compareInspectionFindings.ts` and `inspectionGuidanceEvidence.ts` also build a map in process. They run in later
  activities with no plan at hand, so they run the read through the child entry point, once for each snapshot.
  `readSnapshotSource` holds that read for as long as the snapshot is in memory, and the evals share it.
- The read is an `InspectionSourceRead`: the map, the candidates, the call sites, the incomplete packages, the manifest
  facts and `unreadPaths`. Every step that needs one takes it as a required input. No step falls back to a parse of its
  own.
- Tech Stack reads its metadata files, such as the root `package.json`, after the plan. `packageChangeFinder.ts` runs
  the binary once more on those few manifests alone. Binding call sites to dependencies is a table lookup in the
  worker, so a Tech Stack read has no static check child.

*Alternative:* start the binary from each reader child. Rejected because it parses the selection up to three times
and puts the Quality and Security runs outside the measured process tree.

### 3. Request, snapshot stream and result

The request is one JSON object on the first line of standard input:

```json
{
  "version": 1,
  "rulesVersion": 1,
  "inspectionKind": "quality",
  "snapshotPath": "-",
  "paths": ["apps/api/index.ts", "go.mod"],
  "limits": { "timeMs": 90000, "memoryBytes": 805306368, "threads": 2 }
}
```

`paths` is every selected path. It is what imports resolve against. `snapshotPath` names the **snapshot stream**: the
files to read, each as a 4-byte big-endian path length, the UTF-8 path, a 4-byte big-endian content length and the
UTF-8 content. The binary opens the location once and reads it front to back.

In production the location is `-`, the rest of standard input after the request's line. The worker writes both into
the reader child's standard input through the `stdin` option `runChildProcessRequest` already has, and the child starts
the binary on that same input. No repository byte reaches a disk, and the reader child never holds a file's text.
Resolver manifests lead the stream. The binary parses files as they arrive on a bounded queue and keeps only each file's
result, so it never holds the whole snapshot either. Any other path opens as a file, which the crate's own tests use.
Bun can leave its end of the stream non-blocking, so the binary makes the descriptor block before its first read.

*First attempt, dropped:* the request on standard input and the snapshot on descriptor 3, with
`stdio: [requestBytes, "pipe", "pipe", 0]` in the child. Bun puts the new input in place before it copies descriptor 0,
so descriptor 3 was the request's own pipe and the files never arrived. One stream needs no second descriptor, no
`unsafe` block to take one over and no named pipe.

*Alternatives:* a directory of files in the child's `TMPDIR` was rejected because the spec and the privacy page say
no repository file reaches a disk. Sending the texts inside the JSON request was rejected because the reader child
would hold and escape every byte. Tar was rejected because a framed stream needs no dependency and has no path length
limit.

The result is one JSON object on standard output:

```json
{
  "version": 1,
  "rulesVersion": 1,
  "files": [{
    "path": "src/orders/service.ts", "hash": "<sha256>", "bytes": 4210, "lines": 131, "language": "typescript",
    "symbols": [{ "name": "listOrders", "kind": "method", "container": "OrderService", "line": 38, "endLine": 64,
                  "exported": false }],
    "references": ["src/orders/store.ts"], "unresolved": [], "resolvedPackages": ["hono"],
    "calls": [{ "name": "findOrders", "path": "src/orders/store.ts", "line": 51 }],
    "routes": [12], "jobs": [], "queries": [51]
  }],
  "candidates": [{ "subject": "databaseQueries", "path": "src/orders/service.ts", "line": 51, "checkName": "loopQuery" }],
  "packageCallSites": [{ "ecosystem": "npm", "packageName": "hono", "filePath": "src/app.ts", "symbolName": "Hono",
                         "line": 3, "api": "Hono", "callsOnLine": 1 }],
  "incompletePackages": [{ "ecosystem": "npm", "packageName": "sharp", "filePath": "src/app.ts" }],
  "packageManifests": [{ "manifestKind": "goMod", "path": "go.mod", "modulePath": "example.com/freight",
                         "requires": [{ "packageName": "github.com/go-chi/chi/v5", "version": "v5.1.0",
                                        "indirect": false, "line": 7 }], "replaces": [] }],
  "unreadPaths": [{ "path": "src/generated/huge.ts", "reason": "parseTimeLimit" }],
  "peakResidentBytes": 61341696
}
```

`packages/contracts/sourceReader.ts` defines both objects in zod. A TypeScript test runs the built binary on fixtures
and parses its real output with that schema. In production the parent keeps today's cheap checks (the version, one
entry for each stream path, unread paths inside the stream) and does not run zod over a large map. The binary inherits
the reader child's standard output as it inherits its input, so the parent reads the result from the binary itself. The
child holds neither the files nor the result, and its memory stays near its baseline. The parent stops a result larger
than the binary's memory limit.

The parent converts `files` to `InspectionRepositoryMapFile` and derives `callers` from `references` as
`toRepositoryMap` does today.

**The binary's own peak.** The binary reads its own highest resident memory last and reports it as
`peakResidentBytes` in its result: `VmHWM` from `/proc/self/status` on Linux and `getrusage` on macOS. Bun's
`resourceUsage().maxRSS` for a child cannot be used because on Linux it starts at the peak of the process that
started the child. The benchmark prints the field as `sourceReaderPeakResidentBytes` next to `peakResidentBytes`, the
peak of the whole process tree. It is a benchmark field alone: the inspection row, the trace and the admin reads keep
the fields they have. A read split into batches reports the highest batch.

**Built differently from the plan.** Five details changed while the crate was written:

- `rayon` is not a dependency. Standard threads and one bounded channel read files as the stream delivers them.
- `sha2` writes file hashes, `tree-sitter` is named directly for its node type and `libc` reads the peak on macOS.
- The reader matches each rule itself with ast-grep's matcher. ast-grep's own scan obeys `ast-grep-ignore` comments,
  so a repository could hide its code from a check.
- Line patterns live in one file, `rules/text/patterns.yml`, because the map's signals and the Performance checks
  share them.
- The request and job entry that reaches a blocking call is found in TypeScript because it follows imports across the
  whole map and a batch sees only its own files.

### 4. Limits and failures

| What happens | Who acts | Result |
| --- | --- | --- |
| One file panics a rule or passes its parse deadline | the binary, around each file | the file joins `unreadPaths` and the run continues |
| The run passes `limits.timeMs` | the binary's watchdog thread | exit code 3, mapped to `ReaderLimitError("time")` |
| Resident memory passes `limits.memoryBytes` | the same thread, every 10 ms | exit code 4, mapped to `ReaderLimitError("memory")` |
| The request is invalid or names another rules version | the binary | exit code 2 and one JSON line on standard error. This is a packaging error, so it throws and splits nothing |
| Any other exit or a signal | the parent | a crash, mapped to `ReaderLimitError("killed")` |

The watchdog mirrors `childProcessMemoryWatchdog.ts`, which ends a Bun child past its limit. The parent's own
measurement in `inspectionSourceReader.ts` still ends the whole tree at 90 seconds or 768 MiB, so the binary has two
guards. The request asks the binary for 90% of each limit, so its own watchdog ends the run first and the reader child
collects its exit. A Stop still kills the whole group, and a binary killed that way stays a zombie until the container's
first process collects it.

A limit or a crash goes to the existing recovery: `isolateUnreadableFiles` splits the batch in halves down to one file,
records that file as unread and joins the rest. Each batch run gets the full `paths` and every resolver manifest in its
stream, so `joinSourceReads` only concatenates entries and rebuilds `callers`. It no longer parses imports itself.
Because every batch streams the manifests, the recovery reads them alone first. If they fail together no split could
isolate a file, so they stay unread and no batch streams them.

The parent reads the binary's output up to an output budget: the larger of 16 MiB and the selection's text, shared by
every batch of one read. A result past the budget is a `ReaderLimitError`. The binary's output measured 0.61 to 0.70
times its input on the Go fixture and 0.19 to 0.40 times on CarlNotes.

tree-sitter returns a tree for a file with syntax errors, and the text it could not read sits in `ERROR` nodes. Such a
file is mapped and checked, and only an unread file counts as failed. Babel rejects the same file today, which is a
listed parity difference. For Tech Stack a package is incomplete in a file if one of its names appears in a statement
that holds an `ERROR` node and the reader listed no call there, so a call site that the reader may have missed is never
reported as complete coverage. Names in type positions do not count.

### 5. Full and read-only languages

| Support | Languages | What the map entry holds |
| --- | --- | --- |
| Full | TypeScript, TSX, JavaScript, JSX, Go | symbols with kinds and ranges, resolved imports, calls, syntax and text rule candidates |
| Read-only | every other extension in `INSPECTABLE_EXTENSIONS` | what the regular expression map holds today, produced by text rules |

A **text rule** is a line pattern with a path filter. It needs no grammar. The Performance checks, the route, job,
query and watched queue signals, and the declaration and import guesses for read-only languages all become text rules
with today's patterns. This keeps the Python `inventory-service` fixture, the Python worker in `security-portal` and
the Lua file in `quality-store` at today's output, which the 39 and 97 gate depends on.
*Alternative:* give read-only languages an entry with no symbols. Rejected because it changes subject scopes on the
Python fixture and takes away what those languages have today.

Text rules use the `regex` crate, which runs in linear time and has no lookaround or backreferences. A hostile line
cannot stall it. A pattern that needs lookaround today is rewritten, and each rewrite is listed under parity.

### 6. The map, version 2

`InspectionRepositoryMapFile` keeps every field the scopes and scanners read: `path`, `hash`, `bytes`, `lines`,
`symbols`, `references`, `unresolved`, `resolvedPackages`, `performanceControls`, `callers`, `routes`, `jobs`,
`watchedQueues` and `queries`. Version 2 adds `language`, `calls` and on each symbol a `container` and a `kind` from
one closed list: `function`, `method`, `class`, `interface`, `type`, `enum`, `variable`, `struct`, `trait`.

A symbol's `line` and `endLine` are its declaration's. An optional `startLine` is the first line of the comment or
decorator above it, so a report that starts at a doc comment is still enclosed. `calls` lists the calls a file makes
to an imported local symbol, limited to 200 for each file.

**No entry is reused.** Today an unchanged file keeps its map entry while the checks run over every file anyway. One
pass now produces the entry and the candidates together, so reuse would save nothing and would leave a Go file's
references depending on which other files happened to be in the stream. Every read parses the whole selection, and
`filesReused` reports zero. Reuse of read evidence is separate and does not change: the stored map still holds each
file's hash, which is what an incremental Inspection compares.

### 7. Import resolution

| Ecosystem | Reads | Resolves |
| --- | --- | --- |
| Relative paths | the path set | today's suffix and index rules |
| JavaScript and TypeScript workspaces | every `package.json` `name`, `exports`, `main` and `workspaces`, and `pnpm-workspace.yaml`, up to 256 workspace patterns a manifest | a package name to its workspace folder, then the entry or the subpath |
| TypeScript path aliases | `compilerOptions.baseUrl` and `paths` in each `tsconfig*.json`, following `extends` inside the selection: the first 16 entries of a file and 32 files a chain | an alias to its file |
| Go | the `module` line and local `replace` lines in each `go.mod` and the `use` lines in `go.work` | an import path to its package folder |

The hard-coded `@carlnotes/` rule is deleted. A Go import references the files that declare the names the importer
uses through that package. A name whose declaring file is not in the stream falls back to the package folder's first
non-test file by path, so the edge is never lost. In a read that the recovery of decision 4 split, a batch holds the
text of its own files alone. A call or a reference to a name that another batch declares then names the folder's first
file, and a name of the file's own package that another batch declares gets no edge. `readAvailableSource.test.ts`
holds a split read beside the complete one. An import that resolves to no selected file is `resolvedPackages` if a
manifest declares it and `unresolved` if not. An import of another module's folder in the selection is in
`resolvedPackages` too, so a reader of the map sees that the file depends on that module.

A Go package spans its folder, so a Go file also references the files of its own package that declare the names it uses.
A method is not followed to its file because the map has no types. The map's signals for a Go file are the Go patterns
`goRoute`, `goJob` and `goQueryCall` in place of the three general ones, whose words are JavaScript calls.

Every inspection kind's selection admits `package.json`, `tsconfig*.json`, `go.mod` and `go.work`. Quality alone
admitted `go.work` before this change, so `work` joins the inspectable extensions and the Performance and Security file
rules versions rise with it.

### 8. Static checks as rules

Rules live in the crate and are embedded in the binary:

```
crates/source-reader/rules/
  text/patterns.yml                                  the named line patterns that the map and the text rules share
  performance/text/<checkName>.yml                   text rules for every language
  {performance,quality,security}/<language>/<checkName>.yml   syntax rules, with a folder for typescript and one for go
```

A syntax rule is an ast-grep rule file. Its `metadata` names the `checkName`, the subject and the observation. The
`typescript` folder covers the TypeScript, TSX and JavaScript grammars, whose node kinds these rules share. A text rule
names patterns of `patterns.yml` in place of a syntax pattern. Rust code holds what a pattern cannot express:
`functionStructure` reads its node kinds from its rule file and counts lines and nesting levels, and the package call
sites follow a name through its scopes to its import.

A security rule matches a sink that is called directly or inside one `await`. tree-sitter reads `!run<T>(value)` and
`void run<T>(value)` as a call of the whole unary expression, so a sink with type arguments behind another operator is
not found. No fixture or pinned repository holds one.

**Rewritten patterns.** Four patterns of the old reader needed lookaround or differ in the `regex` crate:

| Pattern | Before | Now |
| --- | --- | --- |
| the queue list of a worker | `\[([^\]]{1,8192})\]` | `\[([^\]]+)\]`, with the 8,192 limit checked in code because a counted repeat that long does not compile small |
| a rollout command | a lookahead that skips a dry run | the pattern without it, and the dry run checked in code |
| every `\w`, `\d` and `\b` | ASCII, as in JavaScript | compiled as ASCII because the crate reads them as Unicode by default |
| a README path | `isReadmePath`, which tests the file's name alone | `(?i)(?:^|/)readme(?:\.[^./]+)?$` on the whole path |

Check names do not change. After this change each name has these rules:

| Inspection kind | Check names | TypeScript and JavaScript | Go | Every other file |
| --- | --- | --- | --- | --- |
| Performance | `loopQuery`, `blockingRequest`, `unboundedRead`, `modelCall`, `workerQueue`, `release` | today's text rules | today's text rules and a syntax rule for each of the first five | today's text rules |
| Quality | `functionStructure` | syntax rule, parity with Babel | syntax rule | none |
| Quality | `fileStructure`, `noStaticCallers`, `possibleImportCycle`, `declaredDependency`, `unusedExport`, `moduleBoundary`, `matchingTokenSequence` | TypeScript scanners over the map, unchanged | the same scanners, extended to Go entry files, exported names and `go.mod` requires | unchanged |
| Security | `shellCommand`, `dynamicCode`, `rawQuery`, `rawHtml`, `fileSystemPath`, `requestUrl` | syntax rules, parity with Babel | syntax rules for `os/exec`, `database/sql`, `html/template`, `os` and `net/http`. Go has no `dynamicCode` | none |
| Security | `secretShapedValue` | the TypeScript scanner, unchanged | unchanged | unchanged |

`SOURCE_READER_RULES_VERSION` lives in `packages/contracts/sourceReader.ts` and in the crate. A `cargo test` hashes
the rule files and compares the hash with a digest pinned beside the constant, so a rule edit that skips the bump
fails. The contract test proves the binary accepts the TypeScript constant.

Candidates are unique by check name, path, line and observation.

The Quality scanners read Go as follows:

- A reached Go file reaches its whole package folder. The entries are the `package main` folders and the `_test.go`
  files.
- A module with no `package main` is a library, so its files and exported names are not leads.
- `declaredDependency` names a direct `require` of a `go.mod` that no file of the module imports.
- `fileStructure` applies its 400-line rule alone because Go has no components or hooks.
- `possibleImportCycle` skips Go files because the compiler refuses a cycle between packages.

`isWorkerQueueLine` also matches `goWorkerRegistration`, the calls that the Go `workerQueue` rule names. The shared
text pattern stays as it is, so other languages keep parity. The Go `rawQuery` rule finds `fmt.Sprintf` with the text of
a query too, because Go code often builds the text a line above the call.

`isWorkerQueueLine`, `isPerformanceControlPath` and `validateInspectionFindingCandidates` stay in TypeScript because
verification and the scopes call them on single lines and paths. `inspectionStaticChecks.test.ts` holds the two
predicates to the results of the real binary's rules, so one pattern does not drift from the other.

### 9. Call sites and manifests

For JavaScript and TypeScript the crate builds a lexical scope chain from the tree and resolves each name to its
import: default, named, namespace, `require`, a literal dynamic import, constant aliases and destructuring. A name
declared again in an inner scope is a shadow, and a write to a member is recorded as today. The semantics are
`packageCallSites.ts` today, including `simpleFetch`, and the goldens in decision 13 hold them.

For Go the name of an import is its alias, the `package` clause if the package is in the selection, and otherwise
the assumed name that goimports uses (the last path element, skipping a `/vN` suffix). A call site is a selector on
that name that no local declaration shadows. Calls, values and literals are call sites, and a type alone is not. The
package name of a Go call site is the whole import path, which TypeScript matches to the module that holds it.

A file keeps its first 200 call sites, the limit a file's imports already have. Each package of a dropped call is
listed in `incompletePackages`, so Tech Stack never reports its coverage as complete.

`packageManifests` holds the line of each dependency in `package.json`, and each `go.mod`'s module path, `go` and
`toolchain` lines, requires and replaces. TypeScript reads `go.sum` itself because it is three columns a line.
`findDependencyLine` reads the manifest lines and `parseExpression` is deleted.

### 10. Verification by symbol range

`toLocationRefusal` keeps its range, length and focus line checks. The symbol check becomes:

1. `<module>` skips the symbol check, as today.
2. A package change report keeps the text check. Its symbol is an imported name or a package name, never a
   declaration.
3. If the file is in a fully supported language and its map entry holds a symbol whose name is the report's last name
   segment, one such symbol's range must enclose the reported lines. A `container` that matches the report's
   qualifier wins if several share the name. A refusal returns the symbol's range, so the finder can correct the
   report.
4. Every other case keeps today's text check: an unsupported language, an unread file or a name the map does not
   hold.

A finding type that belongs to the whole file (`mixedResponsibilities`, `unusedDependency`) keeps the text check too.
Its finding is stored under `<module>` no matter what symbol the report names, so a range would refuse evidence the
finding needs.

Replay of the committed eval results: the 21 result files hold 442 reports that the text check accepted. 106 name
`<module>`, 57 name a Python function or a `package.json` script and keep the text check, and 279 name a symbol whose
range the map holds. No report names a symbol of a TypeScript or JavaScript file that the map misses. The files store no
line numbers, so a replay cannot list a refusal. Two checks cover that: every label's symbol has a range in the map that
holds the label's focus line (`inspectionFixtures.test.ts`), and the eval runs of decision 18 hold their bars under the
new rule. One scripted test reported lines 1 to the focus line and now reports the focus line alone because the wider
range began before the symbol.

Rule 4's last case stops a callback or an object member that the map does not list from being refused. Fingerprint
inputs stay `inspectionKind`, `filePath`, `symbolName` and the stable finding type.

### 11. Versions and what a deploy invalidates

| Version | Change | Effect |
| --- | --- | --- |
| Map `version` | 1 to 2 | a stored version 1 map is no baseline, so each Topic's next Inspection is a full read |
| `SOURCE_READER_RULES_VERSION` | new, joins `inspectionPolicyKey` for every kind | a confirmation signed under the old key is refused before spend |
| `INSPECTION_SCANNER_VERSIONS` | `cleanup` 6 to 7 and `structure` 4 to 5 | reachability and dependencies read different import edges |
| `INSPECTABLE_FILE_RULES_VERSION` | `upgrades` 6 to 7, `performance` and `security` 3 to 4 | Tech Stack selects Go source beside a `go.mod`, and all three select `go.work` |
| Guidance evidence digest | reads symbol ranges and references | a stored finding's fix guidance is written once more at its next recheck, inside the share that already pays for rechecks |
| Finding prompt version | stays 19 | no prompt changes |

*Alternative:* accept a stored version 1 map as a baseline because a baseline is read only by its paths and hashes.
Rejected because `canUseBaseline` already requires the same map version on both sides, so a fresh read follows a
change in what the map means, and a special case for this one transition would stay in the code. The owner confirmed
one full read for each Topic at review.

The rules version is recorded where the file rules version is: in the policy key that the preview, the confirmation,
the stored read evidence and the checkpoint share. `go.sum` and `go.work` join the metadata that
`pinnedPackageChangeRead.ts` reads beside a selected manifest.

**A pass this deploy interrupts.** The deploy stops `temporal-inspections`, and the workflow schedules each running
pass again on a new replica. With no further work an interrupted incremental read would fail there: its version 1
baseline no longer counts, the plan decides on a full read, and `pinInspectionRead` throws "Inspection estimate
changed" on every attempt. The outcome depends on what the pass had reached:

| Interrupted work | What the new replica does | What the owner gets |
| --- | --- | --- |
| A full read | continues from its checkpoint on the files it committed and the subject scopes it froze. The new map serves the tools and the verifier | the whole report, with each paid step charged once |
| An incremental read that has not stored its read evidence | closes the pass before any further finding step through `closeFindingPass`, as Stop does | a partial report of its findings that names each unfinished subject. The Topic keeps its last complete report card and baseline, and its next Inspection is a full read |
| The same with no paid step yet | the same close | a partial report with no findings that names every subject, and no charge for the finding pass |
| A pass that has stored its read evidence | resumes the rechecks and the publication under the existing rules, which skip each stored result | the whole report |

- The read decision recognizes the case by two facts: the row is pinned as incremental, and the stored baseline's map
  has an earlier version. Every other mismatch still throws.
- A pass that had already finished and stopped before its read evidence was stored keeps its finished ending. Its
  evidence is not stored because the plan it belongs to is gone. The rechecks check every stored finding, the report
  is whole, and the next Inspection is a full read.
- The architecture read and the rechecks of a closed pass run as they do after a Stop. A stored result of either is
  kept and not bought again.
- Read evidence records the policy key in the checkpoint's `usage.policyKey`, the key the pass started under, and not
  the key of the replica that finished it. The next Inspection then reads the paths that the new rules made eligible.
- A Tech Stack ranking that the checkpoint holds is never bought again. If new call sites change its input digest the
  verified order stands with no second call. A paid reply that could not be used is recorded with no scores, so a retry
  does not ask again. A Tech Stack pass with a saved ranking finishes instead of closing because applying the ranking
  costs nothing. Fix guidance in the checkpoint is not written again either.
- A later Inspection of the Topic is a new read at its own confirmed estimate. `inspectionResumeSource.ts` already
  refuses to import a predecessor with another policy key.

*Alternative:* let the interrupted incremental read continue against its version 1 baseline. Rejected because it needs
the special case for version 1 that this decision leaves out.

### 12. Tech Stack for Go

| Step | npm today | Go |
| --- | --- | --- |
| Manifest and workspace | `package.json` and its folder | `go.mod` and its folder |
| Installed version | the lockfile | the `require` version, which `go.sum` confirms |
| Direct dependencies | the dependency groups | `require` lines without `// indirect` |
| Local packages | `workspace:` and `file:` | a `replace` to a local path, skipped |
| Registry | `registry.npmjs.org` | `proxy.golang.org`: `@v/list`, `@v/<version>.info`, `@v/<version>.mod`, `@latest` |
| Stable version | `X.Y.Z` | `vX.Y.Z` with no prerelease. A pseudo-version is placed by its `.info` time |
| Major upgrade | a higher major | the next module path, such as `/v6`, probed once. It needs a migration plan |
| Deprecation | `deprecated` on a version | a `// Deprecated:` comment on the latest `module` line. A retracted version is never recommended |
| Runtime fit | `engines` against the repository's Node or Bun | the module's `go` line against the repository's `go` and `toolchain` lines |
| Release evidence | GitHub releases and the changelog | the same reader. The repository is the `.info` origin or a `github.com` module path, and tags are `vX.Y.Z` or `<folder>/vX.Y.Z` |
| Evidence link with no release notes | the package's npmjs.com page | the module's pkg.go.dev page |
| Call sites | names bound to imports | selectors on the import's name |
| Fix guidance | "Refresh the lockfile with npm" and the test script | `go get <module>@<version>`, `go mod tidy`, `go build ./...` and `go test ./...` |
| Cited location | the first call site or the `package.json` line | the first call site or the `go.mod` require line |

`goModuleProxy.ts` sits beside `npmRegistry.ts` and follows it: `retryRemoteRead("registry", …)`, which wraps
`runWithRetries`, `fetchPublicUrl`, a 12-second request limit, a bounded body, zod validation and a
`GoModuleProxyError`. A proxy that stays down records a coverage gap for each module and the report continues with
everything else. A 404 or 410 means the proxy does not know the module, which is also a recorded gap.

`PackageDependency` and `InspectionPackageChange` gain an `ecosystem` of `npm` or `go`. A stored row with none reads
as `npm`. One version module orders versions for both ecosystems, so `Bun.semver` and the `X.Y.Z` pattern stop being
spread across six files. `PackageReleaseEvidence` keeps neutral fields for each version (deprecation, runtime range,
commit) in place of the npm `versions` type. `stackSelection` in `measureRepository.ts` supports a workspace with Go
source under a `go.mod`.

**Private repositories.** The existing rule looks a package up only with independent evidence that it is public. For
Go that evidence is a `github.com` module path whose repository the GitHub reader reports public, or a path that
starts with `golang.org/x/`. GitHub already knows its own repositories, so that check tells no new party a private
name. Every other module in a private repository is skipped with a recorded reason. A public repository has no such
limit.

**What the apply settled.**

- `ecosystem` is written on Go rows only. An npm row keeps its stored shape, so the digest of a saved ranking stays
  valid across the deploy.
- `goModuleEvidence.ts` returns the same `PackageReleaseEvidence` as npm, and `packageUpstreamEvidence.ts` holds the
  GitHub reader that both share. It reads `.info` and `.mod` for the 40 newest releases with notes, six at a time.
- `goPackageChanges.ts` looks each module up once for all the workspaces that require it.
- A new major path gives a row with no release notes because a path of its own already breaks every import.
- A folder that a user picks inherits the root `go.mod` or `package.json`, and each manifest brings its own metadata
  files: the lockfiles for `package.json` and `go.sum` for `go.mod` and `go.work`.
- A Fix Prompt's shared steps say "the lockfile or go.sum" because one export can hold both ecosystems. Each issue's
  own fix names the exact commands.
- A `pkg.go.dev` link is labelled "Evidence" and never "Release notes" because that page holds none.

**The Go fixture.** `tech-stack-go.json` holds a `go.work` of two modules, 7 planted changes and 6 look-alikes: three
new features, a new major path, a breaking release, a deprecated module and a retracted version, against a current
version, an unused feature, a newer `go` line, a local replace, a release after the inspection date and an indirect
module. Its suite is `go-upgrades`, with full reads only, and it passes with all 7 found and none flagged. The release
gate counts no Go suite.

**The Go code fixture.** `freight-gateway` is one tree with a label file for each of Performance, Quality and Security.
Each suite runs full reads only and passes with every planted issue found, no clean symbol flagged and at most 2
findings outside its labels. One kind's planted code can be another kind's true finding: a query built from user input
also differs from every other query. So a finding on a symbol that another label file plants is listed apart and counts
neither way. The first paid run found all 17 planted issues. Quality missed its bar on 1 flagged symbol and 13 others,
for four reasons, all fixed before the second run: a symbol labelled clean was not, the tree held real defects that no
label named, findings on another kind's planted code counted against it, and a workspace's guide beside its `go.work`
was not read.

### 13. Parity before deletion

A script runs the old and new readers on every eval fixture tree, on the Tech Stack fixture's files and on CarlNotes
exported at `215ebd39`. It compares candidates for every kind, call sites and the map signals of read-only
languages, and writes each difference to `parity/`. The old reader's output on the eval fixtures is then frozen as
golden files under `crates/source-reader/tests/golden/`, and the crate's integration tests hold the binary to them
after Babel is gone. No eval fixture has a function past the Code Quality limits, so the crate keeps a Go fixture of its
own under `tests/fixtures/long-functions/` whose golden file holds two `functionStructure` candidates.

Every difference on the eval fixtures is listed one by one in **Parity differences** below with its cause and why
it is right. The CarlNotes differences are listed one by one in `parity/` and grouped below by cause, with the count,
an example and why the new value is right. Expected causes are a file Babel rejects that tree-sitter maps, a
rewritten pattern, a symbol range that now includes its doc comment, and imports that now resolve, which remove
cleanup candidates whose callers the old map could not see.

Verification gets the same treatment: every report the current rule accepts in the committed eval results is replayed
through the new rule, and each new refusal is listed.

### 14. The size limit

`INSPECTION_SIZE_LIMIT_BYTES` becomes the largest size, in whole steps of 5,000,000 bytes, at which every run of 5
meets all of these on each pinned repository's scaled series and each inspection kind:

- the primary reader's process tree peaks under 402,653,184 bytes, half of 768 MiB
- the snapshot child peaks under 402,653,184 bytes
- the Quality and Security reader children and the duplicate search child each peak under 402,653,184 bytes. Each has
  the same 768 MiB limit. A check's child that dies costs the read its static candidates, and the duplicate search's
  turns an incremental read into a full one
- the read finishes in under 45,000 ms
- the whole worker container peaks under 4,294,967,296 bytes, half of its 8 GB, with two slots at the limit

Every run has two slots at once in the production image under `docker run --cpus 4 --memory 8g`.

**The container.** Each slot does what a finding pass does before its first model call: the snapshot read, the read
plan, the static checks, the redacted copy, and one session's files, map and prompts. It holds all of that until both
slots are done. Each run after a size's first also loads the first run's stored read evidence through its column, as
a later Inspection loads the Topic's last read, and every run packs and encrypts its own evidence at the end. Decision
19 has why. The benchmark packs the selection into an archive once and then lets go of the texts it packed, so each
slot's files are the only copies, as on a worker. The peak is `memory.peak` from the container's cgroup, which counts
every process and the file cache, the cache of the benchmark's own read of the repository folder included: 283 MB for
VS Code. The total adds the memory of an idle inspections worker, measured in the same image because the benchmark is
not the worker. Both choices err high.

**Fix, then measure again.** Raising the limit is a goal, so the first result is not the last:

1. Find the process that misses first as the size grows.
2. Fix it.
3. Run the same steps again and return to 1, until the limiter is one that this change leaves.

Three fixes are known before the first run:

| Process | What it holds today | Fix |
| --- | --- | --- |
| Snapshot child | every decoded file, in `readArchiveFiles`, although it already sends each file on and needs only their count | writes each file to its standard output in the frame format of decision 3, waits for the pipe to drain and keeps a count |
| Quality and Security reader children | two copies of every file's text, one of them from IPC | take the snapshot stream and scan file by file |
| Worker | the maps it builds in process, and a serialized copy of the selection for each child it sends files to | builds no map (decision 2) and writes the snapshot stream frame by frame |

The measurements added twelve more:

| Process | What it held or did | Fix |
| --- | --- | --- |
| Reader tree | the reader child parsed the binary's result and serialized it again for the worker | the binary inherits the child's standard output, and the worker reads the result from it |
| Source reader binary | a copy of each repeated path, package and symbol name for every reference and call site, and every call site twice while it joined the files' lists | equal texts share one allocation (`shared_text.rs`), and the output is written from each file's own list |
| Quality reader child | the module boundary rules, parsed again for every file, and garbage between files that no timer could collect | parses the rules once and checks for a collection after each file |
| Quality reader child, again | one call site for each file and package, the exported methods that no check reads, and the clone index after its limits had stopped it | is sent one call site for each folder and package and no methods, and drops a stopped index |
| Duplicate search child, `incrementalCloneReaderChild.ts` | every file's text as a string, and a SHA-256 of every 25-token window of every file in each round | holds the files compressed and hashes only the windows that start a row of 50 tokens whose neighbouring pairs the changed files also have |
| Worker | the bytes of each stream it wrote or read, which its collector counts too late | collects after each chunk it writes to a child, after the snapshot and after the read, if its memory has grown 32 MiB since the last collection |
| Worker, the map | a copy of the whole map for the static checks, another for the Quality checks' request and a third for each session, although the files were all seen whole | `limitInspectionMap` returns the map itself if no file is dropped or cut, and a list that keeps every item is shared |
| Worker, the binary's result | the result three times while it parsed: the chunks, the joined bytes and the text | decodes each chunk as it arrives, takes the text out of its promise and collects before it parses |
| Worker, an earlier read | what an earlier Inspection let go of, still uncollected while the next snapshot arrived | checks for a collection after each file of the snapshot |
| Worker, the secret value search | each file's matches, uncollected while the search of a Security or Performance selection went on | `findFileSecretValues` checks for a collection after each file |
| Worker, the redaction | each file's text between one pattern's replacement and the next, uncollected while the rest of the selection was redacted | `maskKnownValues` checks for a collection after each file |
| Worker, the session map | the lines of every redacted file. A redacted file is longer than the map says, so the session map takes it for a file seen in part and splits it into lines | `limitInspectionMap` checks for a collection after each file it cuts |

The duplicate search runs before an incremental Quality read and had no measurement of its own. At 150 MB it took 39
seconds and 761 MB, and at 250 MB it passed its memory limit, which turns an incremental read into a full one at the
full cost. It now has its own row in the benchmark under the same halves. On 120 random sets of changed files in the
three pinned repositories it returns what the old search returned, except for two sets where the old search stopped at
its limits and the new one finishes.

A limiter is left for a later change only if fixing it means redesigning how the finding pass reads files. The chosen
limit below then names it with its numbers. If the rule still gives less than 50,000,000 bytes, the limit stays at
50,000,000, this document records which process missed and by how much, and the work continues.

**The benchmark** gains what the rule needs, each behind a flag. `--slots <count>` runs reads at once and reports each
slot and the container's peak. `--static-checks` measures the static check children. `--snapshot-child` packs the
selection and measures the production snapshot child on it. Scaled mode refines the last 25 MB step in 5 MB steps.
`--size-mb <size>` measures one scaled size in place of a series because a container's `memory.peak` never falls and a
size after one that missed needs a container of its own. A run without flags prints the fields it printed before, plus
the binary's own peak once the source reader runs.

The selection order, the selection hash rules, the estimate, the reservation and the finding pass budget formulas do
not change.

### 15. Build, CI and deploy

- **Local.** `bun run build:source-reader` runs `cargo build --release --locked` on the crate. The Dockerfile's Rust
  stage has no Bun, so it runs cargo itself, which the README notes beside the script. The worker hash reads the
  binary, so no worker starts without it: the dev worker's script builds it first, and `smoke.yml` builds it before
  its worker starts.
- **Startup.** The inspections worker runs the binary with `--version` at its start and compares the rules version
  with the constant. A missing binary or another rules version stops the replica before it polls.
- **Setting.** `SOURCE_READER_PATH` in `packages/server/inspectionSettings.ts`, with the default
  `crates/source-reader/target/release/source-reader` under the repository root. The image copies the binary to that
  same path under `/app`, so one default serves both and production sets nothing. The reader child gets no
  environment, so the parent resolves the path and sends it in the child's request.
- **Dockerfile.** A first stage on the digest-pinned `rust` image of the runtime's Debian release installs a pinned
  cargo-chef, cooks the dependencies from the recipe and builds with `--release --locked`. The runtime stage copies
  only the binary. `.dockerignore` and `.gitignore` gain `crates/source-reader/target`.
- **Preflight and CI.** `scripts/preflight.sh` runs `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D
  warnings`, `cargo test --locked` and the build before `bun test`, which needs the binary. The CI gate installs the
  toolchain from `rust-toolchain.toml` and caches `~/.cargo` and the crate's `target` by the lockfile.
  `scripts/image-smoke.sh` runs the binary inside the image. The suites that write to a database of their own hold the
  preview routing, the pass that a deploy interrupts and the unread file in a report. The gate has no database, so
  CI's `inspection-integration` job builds the binary, migrates a Postgres service of its own and runs them through
  `bun run test:inspection-integration`. The worker's chaos suite takes a quarter of an hour and stays a run by hand.
- **Worker hash.** The default path is a literal `new URL`, so `inspectionWorkerHash.ts` hashes the binary with no
  list to edit, and a crate-only change deploys `temporal-inspections`.
- **Pins.** `rust-toolchain.toml` pins the toolchain, and `scripts/dependencyPins.ts` fails if it differs from the
  Dockerfile's `rust` tag or from the `RUSTUP_TOOLCHAIN` that the stage sets. Dependabot gains a `cargo` entry for the
  crate, grouped like the Bun entry, with a three-day cooldown that matches the install rule for npm packages. The
  `advisories` job asks GitHub's advisory database about the versions in `Cargo.lock` for the `rust` ecosystem and
  applies the same allowlist file, so no new tool runs in CI. CodeQL adds `rust` with no build step.
- **Sizing.** `apps/docs/deployment.md` keeps the formula `slots × (limit + 1 GiB + measured peak) × 1.5` with the
  new limit and a peak measured again with the binary, and records the container's peak with two slots. The new disk
  and memory go into that file alone. The owner changes `temporal-inspections` in Northflank, and the hand-off lists
  the exact change. No task writes to Northflank.

### 16. Skills and Rust code style

The request names `npx skills`. AGENTS.md forbids `npx`, so the tasks run the same CLI as `bunx skills`: first
`bunx skills update -y`, then the three installs into `.agents/skills` for every agent, recorded in
`skills-lock.json`: `ast-grep` from `github.com/ast-grep/agent-skill`, `openai-codex-rust-patterns` from
`pproenca/dot-skills` and `rust-best-practices` from `apollographql/skills`. `apps/docs/ai-scaffolding.md` documents
the commands, which it does not today. The code-style copy in `.agents/skills` already holds rule 20 and is never
edited by hand.

AGENTS.md gains one rule: where a vendored Rust skill disagrees with code-style on comments or naming, code-style
wins. AGENTS.md must stay within the 32 KiB that the agent parity check allows.

Tools enforce what they can:

- `rustfmt.toml` sets `single_line_if_else_max_width = 0` and `single_line_let_else_max_width = 0`.
- `Cargo.toml` denies `missing_docs`, `clippy::missing_docs_in_private_items`, `clippy::min_ident_chars`,
  `clippy::unwrap_used`, `clippy::expect_used` and `clippy::undocumented_unsafe_blocks`. `clippy.toml` allows
  `unwrap` and `expect` in tests and sets an empty list of allowed short names. That is stricter than rule 20, which
  keeps `i` as a loop index, so a loop index in the crate gets a full name.
- `scripts/commentGroups.ts` counts `.rs` files by line. `//`, `///` and `//!` lines are comments. `use` blocks and
  `#[...]` attribute lines reset a run as imports do, and so does a line that continues a pattern with `|`. Lines inside
  a multi-line string do not count. A comment after a statement on the same line ends no run, as in TypeScript.
  `check-comment-groups.sh` and `check-edits.sh` list `.rs` beside `.ts`. The check names the file and the first line
  of its longest run.

### 17. Copy and docs

The limit shows from the constant in the picker and its total, the `create_inspection` description and preview, and
the inspection notice email. These hold the number as text and are edited: `health-code-inspections.md` and
`add-to-ai.md` in the docs, `apps/docs/deployment.md`, `packages/pipeline/AGENTS.md`, comments in
`inspectionEstimates.ts` and `newInspectionModules.ts`, the story fixture in `newInspectionStories.ts`, the web
`NewInspectionDialog.stories.tsx` and the tests that assert `50.0 MB`.

An estimate at the new limit has four digits before the decimal point, so `toDollarLabel` in
`packages/core/lib/labels.ts` and `toDollarText` in `apps/api/mcp/results.ts` group thousands: `$1,155.15` where they
wrote `$1155.15`. Every dollar label from a thousand dollars up reads this way in both apps and in MCP results.

The Tech Stack copy that says "JavaScript or TypeScript workspace with a package.json" gains Go and `go.mod` in
`newInspection.ts` and `createInspectionResults.ts`. The coverage reasons that say npm name the ecosystem. The fallback
manifest link in `InspectionFindingsList.tsx` follows the ecosystem. `PrivacyPage.tsx` names the Go module proxy.

The docs gain a language list: full support for TypeScript, JavaScript and Go, and read-only support for the other
inspectable languages. The domain-model skill, the pipeline and worker AGENTS.md files, the root AGENTS.md module
map, the README Development section, `apps/docs/deployment.md` and `apps/docs/telemetry-coverage.md` are updated in
the same change. The crate gets its own AGENTS.md.

### 18. Model spend

This change spends under $100 on models in total. The last full findings eval cost $14.03 for its 97 labels. The Go
suites should add about $7.50, what the Quality, Security and Tech Stack suites and one Performance fixture cost in
that run.

| Paid work | When | Limit |
| --- | --- | ---: |
| Affected suites through `--suite <kind>` | after a change to a check, a scope or the verifier | $35 |
| One full run with the Go suites | once, at the end | $25 |
| Local Inspections of repositories under 1 MB | after the full run | $35 |

- `INSPECTION_EVAL_LEDGER` names one file for every eval run of the change, so its total outlasts restarts. A new
  `INSPECTION_EVAL_LIMIT_DOLLARS` lowers the harness's $200 limit to $60 for this change. The harness refuses the call
  that would reach it and refuses to start unless the value is a number above 0 and at most 200.
- Before each paid run the Model spend table below gets the expected cost. After it the table gets the actual cost and
  the running total. A run that could take the total past $95 does not start.
- The parity, contract, unit and scope tests, `--plan` and `--dry-run` make no model call. They come first, and a suite
  is paid for only after they pass.
- The paid `--dogfood-carlnotes` run is skipped. Its offline plan check runs instead, and the owner's first production
  Inspection is the real check.

### 19. Reads outside the finding pass

Decision 14 measures the inspections worker. Three other places read a whole selection or its stored map, and a limit
seven times larger reaches each of them.

**The read preview.** A repeat Inspection's estimate comes from a read: the snapshot, the source read and the read plan.
The api runs it for "Inspect again" and again at the confirmed start. The scheduled sweep runs it for each scheduled
Inspection that has a baseline. Both ran it in process. The `app` service has 1 vCPU and 2,048 MB, and the `scan-sweep`
job has 1 vCPU and 1,024 MB. A read at the limit is killed in a container of the sweep's size and fills 84% of one of
the api's size before the api's own memory is counted, as the section The chosen limit measures. A sweep that dies takes
every later scheduled Inspection of its run with it.

- The api and the sweep first measure the selection with `measureRepository`, which reads the tree listing and the
  workspace manifests and no file of the selection.
- A selection of 50,000,000 bytes or less is estimated in the calling process, as before. Both processes served that
  size before this change, and the source reader holds less at it than the old reader did.
- A larger one is estimated by `previewInspectionReadWorkflow` on the `inspections` queue. Its one activity calls the
  same estimate function and takes a slot beside the finding passes. So the container rule still means two readers at
  once.
- The workflow and its one attempt have `INSPECTION_READ_PREVIEW_TIMEOUT_MS`, 5 minutes from the start, whether or not
  a slot took it. A preview of a new commit also stores the snapshot, which an Inspection's own step gets 10 minutes
  for, so the time of one read is not enough.
- A person's request waits `INSPECTION_READ_PREVIEW_REQUEST_WAIT_MS`, 90 seconds, which ends before a proxy's 100. A
  scheduled preview has no request and waits the 5 minutes.
- The workflow id names the Topic, the user and the two options. A request for a preview that is already running joins
  it instead of starting a second read, so a person who asks again gets the first preview's quote, and repeated
  requests cannot fill the slots.

What this costs:

- A preview of a large repository waits for a free slot. If both slots of every replica hold finding passes for
  longer than the caller waits, the estimate is unavailable. The api returns its existing estimate error, and nothing
  is charged or started.
- A first preview of a new commit near the limit can outlast a request's 90 seconds: the archive, the snapshot, a read
  of 20 to 40 seconds and, for Code Quality, a duplicate search of 18. The person sees that the estimate is
  unavailable, and asking again joins the preview or finds the snapshot stored. No real repository of that size was
  timed, so how often this happens is not measured.
- A scheduled Inspection whose preview fails waits for a later sweep. The sweep writes the commit check before the
  preview, so that is the next day's. The sweep has 10 minutes for all its work, and two previews that each take
  their 5 minutes use it up.
- A waiting preview counts in `carlnotes_inspection_demand`, so the autoscaler adds a replica as it does for a waiting
  Inspection.
- An api process runs four previews at once and refuses a fifth as busy, as before. A preview that waits for the
  worker keeps its place among the four for up to 90 seconds, where a local read kept it for a few. Once the wait ends
  the api stops polling for the result.
- The activity heartbeats, so a preview whose 5 minutes run out stops its read and frees the slot.

A slot of its own for previews was the alternative. It means three readers at once in the container, which the half of
8 GB does not hold at this limit, so it needs either a lower limit or a 16 GB plan. Sharing the two slots keeps the
limit and the plan, and the cost is the wait above.

**The stored evidence.** A pass stores its read evidence, the map without its calls, and a succeeded Inspection copies
it to the repository's read baseline. The next Inspection loads the baseline to decide what changed. At 375 MB the
map is 99 to 110 MB of json and 130 to 147 MB once parsed. The benchmark of decision 14 loaded no last read and stored
no evidence, so its first full runs measured a Topic's first Inspection only.

| What held memory | Fix |
| --- | --- |
| The baseline, loaded before the source read and held through it | the read plan loads it after the source read |
| The baseline's map, kept by the plan for the whole pass although a later step compares only each file's hash | the plan keeps a map of path to hash and lets go of the map, and the finding activity collects it before the pass |
| The json text of the evidence, whole, on each write and each read, beside its encrypted copy | `encryptedReadEvidence` packs the files as gzipped pages of 500, so a write or a read holds one page of text |
| Each page's text and bytes after its use, which a heap of gigabytes collects late | the pack and the unpack check for a collection after each page, with `createMemoryCollection`, which moved to `packages/server/memoryCollection.ts` so the column can call it |
| The baseline, selected with the repository row by a manual start and by a preview, which only ask whether one exists | `authorizedRepositoryColumns` leaves it out and adds `hasReadBaseline` |
| The evidence, selected with the Inspection row by a publication and by a resume, which read none of it | `inspectionColumnsWithoutReadEvidence` |

The column keeps its `jsonb` type, so no migration runs, and a value that an earlier release stored unpacked still
reads. The packed text is stored as a json string. The earlier release parses it as a string with no map and takes a
full read, so a rolling deploy and a rollback both read it. The benchmark now does what a later Inspection does: every
run after a size's first loads the first run's evidence through the column's own decryption and unpacking once the
source is read, holds its map through the plan, keeps the hashes, and packs and encrypts its own evidence at the end
while it still holds everything else.

**The main worker.** The comparison and the fallback publication run on `inspection-writes` on `temporal-worker`, which
has 4,096 MB and runs 8 of that queue's activities at once. A publication reads the stored selection back from its
pages, 8 pages at a time, and holds the files while it compares: about the size of the selection, so up to about 0.35 GB
at the limit where it was 0.05 GB. It reads no source: the finding pass saves in its checkpoint the subjects a report
card can grade, found over the whole selection while it holds its source read. Only a pass saved before this release
reads the source again. The success step loads the evidence once more, about 0.15 GB parsed, to write the Takeaways, and
so does the podcast episode's script for its background. The baseline is copied from the Inspection row in SQL, so it is
not packed again inside the transaction. An inspections replica ends at most two passes at once, the service runs 1 to 4
replicas, and 2 to 4 main workers share the queue. So two or three publications on one main worker, about 1 GB, is the
expected most. Eight on one worker would be 2.8 GB and would not fit beside its other work, so a main worker runs at
most 3 comparisons at once and the rest wait. A fallback publication has a limit of 1 of its own, so it never waits
behind a comparison that has passed its timeout and still holds its place, and the two together stay under 1.4 GB.
The queue's other writes do not wait for them.

**Inside a slot, after the pass.** The rechecks of an incremental read load the evidence and the baseline together,
about 0.3 GB parsed, beside the stored selection. A finding pass has ended by then, and it held more than both.

**The database.** Each Inspection stores its selection as encrypted pages of 512 KB in `inspection_steps`, about 1.33
times the selection, so about 460 MB at the limit where it was 67 MB. The packed evidence of a 375 MB selection is
about 16 MB gzipped and about 28 MB as stored, in the Inspection row and again in the repository's baseline. This
change does not alter when either is deleted.

## Risks / Trade-offs

- [The limit may barely rise, or not at all] → Decision 14 fixes the process that sets it and measures again. Three
  fixes are already known. The limit never drops below 50,000,000 bytes, and a limiter left for later is named with its
  numbers.
- [The worker's own copies of the selection set the limit] → They count under the container rule. Decision 14 removes
  the maps and the serialized copies. Removing the files themselves means that the finding pass reads them another way,
  which is the one fix left for a later change.
- [Scope analysis in Rust differs from Babel's in a rare case] → Goldens from Babel on every fixture, the CarlNotes
  comparison and a listed reason for each difference before Babel is deleted.
- [The symbol range rule refuses a report the text rule accepted] → The fallback in decision 10, a refusal that
  returns the range, the replay of accepted reports and the 39 and 97 gate.
- [Every Topic's next Inspection is a full read] → Stated in the proposal. The estimate formulas cover it, and the
  scheduled funding rules decide it.
- [A hostile file crashes a C parser] → The crash ends one process. The recovery isolates the file and the report
  marks it unread.
- [A pass interrupted by the deploy resumes under a new policy key] → Decision 11 states the outcome for each case.
  Tests resume a checkpoint written under the earlier key in both read modes, with and without a paid step, and count
  the model calls.
- [An eval that misses its bar needs another paid run] → Suites run alone first. Only a suite that missed runs again,
  inside the limits of decision 18. One that cannot run again within them is reported with its result.
- [A rebuilt binary differs byte for byte and redeploys the inspection service] → Builds with the same toolchain,
  paths and lockfile are stable, and a redeploy only resumes running passes. On 2026-12-17 the dev worker's start
  rebuilt a binary that had been moved away, and the new file had the same bytes as the old one. If rebuilds prove
  unstable, hash a digest of the crate's inputs instead.
- [A large selection costs more than a finding pass may spend] → The formulas do not change, so the estimate grows
  with the selection and the pass limit of $500 does not. On the default model a full Performance read passes $500 at
  about 150 MB, a Code Quality read at about 72 MB and a Security read at about 190 MB. A pass that reaches its limit
  ends with a partial report of what it read, as it does today, and the report names what it did not reach.
- [A repository that used to start as a 50 MB partial read now needs more Budget than its plan has] → The start check
  needs the whole estimate. A Performance read of 100 MB is estimated at about $338, which is more than the Enterprise
  plan's $250 Budget, where the first 50 MB cost about $174. The owner picks workspaces until the estimate fits, and
  the picker shows the estimate as the pick changes. The docs page says so.
- [Contributors need a Rust toolchain for preflight] → `rust-toolchain.toml` installs the pinned version through
  rustup, and preflight says so if `cargo` is missing.
- [The first Rust build takes minutes] → cargo-chef in the image, a cargo cache in CI and incremental builds locally.
- [The map grows with ranges, kinds and calls] → `calls` is limited for each file and the stored map drops them. At
  375 MB the stored map is 99 to 110 MB of json, which decision 19 stores as gzipped pages of about 28 MB in all
  and loads only where it is used.
- [A large repository's estimate waits for a slot] → Decision 19. A person's request waits 90 seconds, the preview runs
  on for up to 5 minutes, and asking again joins it. A scheduled Inspection whose preview fails waits for a later sweep.
- [The redaction of a Security or Performance read masks ordinary words across a large repository] → The chosen limit
  has the numbers: on VS Code a test's passwords such as "user" and "bar" are masked in 61% of the files, and the
  redacted copy holds 645 MB a slot at 375 MB. That copy sets the limit at 345 MB. Its memory is bounded by the limit.
  What the model reads is not: the owner decides which found values spread to other files.
- [Several publications of large selections at once on the main worker] → Decision 19 gives the numbers: about 0.35 GB
  each at the limit, two or three at once expected, and nothing that limits eight. The owner decides whether the
  comparison moves or gets a limit of its own.
- [The Go module proxy learns module names] → Public repositories only, plus proven-public modules of private ones.
  Privacy names the proxy.
- [A released mobile app does not know `ecosystem`] → The field is optional, so the contract freeze passes. An older
  app links a Go package change that has no call site to `package.json` in the module's folder. Its evidence link,
  versions and summary come from the server and are right. The next app version includes the fix.

## Migration Plan

1. Ship in one release. The image includes the binary, the worker hash changes, and `temporal-inspections` deploys
   before the main worker as the release already orders it.
2. If `deployment.md` gives new numbers, the owner sets the disk and memory of `temporal-inspections` in Northflank
   before the deploy, so no larger selection meets the earlier size.
3. The deploy stops each running pass, and a new replica takes it over. A full read continues from its checkpoint. An
   incremental read publishes what it found as a partial report. Neither pays for a step twice (decision 11).
4. Each Topic's next Inspection is a full read that saves a version 2 map. No database migration runs.
5. Rollback is a revert. The old reader reads version 1 maps only, so a Topic inspected after the deploy takes one
   more full read.
6. After the deploy the reading metrics of the first production Inspections are compared with the measurements
   below.

## Measurements to record during apply

Each table is filled by the task that produces it. Every result file stays in this change's folder: Babel's in
`baseline/`, the source reader's in `source-reader/` and the parity output in `parity/`. A repeated run gets a folder
of its own, such as `source-reader/after-snapshot-stream/`, and overwrites nothing. Each folder logs its commands in
`run-log.txt` because Git ignores `*.log`.

### Babel static check children

Measured on 2026-12-17 on the baseline's machine, before any reader code changed. Each row is the median of 5 cold
runs of `bun run benchmark:inspection-reader --path <tree> --kind <kind> --runs 5 --json --static-checks`. The peak is
the child's own high-water mark. The upgrades rows run `readDependencies` in a measured child because the worker runs
it in its own process today.

| Repository and kind | Inspectable MB | Peak child MB | Highest run MB | MB per MB | Child ms | Candidates |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes quality | 29.18 | 583.5 | 584.9 | 20.0 | 4,940 | 1,052 |
| CarlNotes security | 47.19 | 432.2 | 456.0 | 9.2 | 3,068 | 770 |
| CarlNotes upgrades | 26.84 | 421.7 | 431.2 | 15.7 | 2,511 | 69 |
| Temporal quality | 5.52 | 352.0 | 353.3 | 63.8 | 916 | 466 |
| Temporal security | 5.59 | 211.3 | 216.4 | 37.8 | 484 | 208 |
| Temporal upgrades | 5.14 | 293.8 | 302.7 | 57.1 | 614 | 10 |
| VS Code quality | 47.87 | 840.2 | 857.7 | 17.6 | 6,014 | 1,416 |
| VS Code security | 50.00 | 446.4 | 468.8 | 8.9 | 3,425 | 897 |
| VS Code upgrades | 50.00 | 731.2 | 752.5 | 14.6 | 4,224 | 61 |

The candidates equal the first baseline's on every row. Three results matter for the post and for decision 14:

1. **The children that parse cost more memory than the map.** The Quality child peaks at 1.7 to 2.6 times the map child
   on the same files, and the Tech Stack parse at 1.3 to 2.1 times. The Quality child also runs the clone detector, so
   its number is not Babel's alone. The Tech Stack parse is.
2. **The Quality child has no room at 50 MB.** VS Code's runs peaked at 840.2 to 857.7 MB against a limit of 805.3 MB.
   They still finished. The watchdog reads the current resident memory every 10 ms, so a shorter peak can pass it.
3. **The Tech Stack parse costs the worker itself** up to 752.5 MB on VS Code, with no limit of its own.

The snapshot child and two slots at once, for the performance kind with the same runs. The last two columns are the
benchmark process, which runs in place of the worker and holds what decision 14 names:

| Repository | Inspectable MB | Snapshot child MB | Snapshot child ms | Reader MB, two slots | Reader ms, two slots | Snapshot child MB, two slots | Worker side MB, one slot | Worker side MB, two slots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes | 18.35 | 124.0 | 83 | 255.1 | 296 | 128.6 | 341.2 | 537.6 |
| Temporal | 2.66 | 56.4 | 30 | 101.5 | 200 | 57.9 | 181.0 | 179.7 |
| VS Code | 50.00 | 205.7 | 178 | 464.3 | 721 | 275.6 | 614.4 | 1,314.6 |

### Source reader

Measured on 2026-12-17 on the baseline's machine with the baseline's commands, commits and 50,000,000 byte limit, so
each row reads the files its baseline row read. `source-reader/baseline-form/` holds the raw output of all 30 runs.
Peak reader MB is the process tree's, the reader child with the binary, and compares with the baseline. Peak binary MB
is the binary's own.

| Repository and kind | Inspectable MB | Files | Parse ms | Peak reader MB | Peak binary MB | MB per MB | ms per MB | Failed files | Symbols | Imports resolved | Imports unresolved | Candidates | Static check ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes performance | 18.35 | 4,317 | 1,507 | 82.3 | 40.1 | 4.49 | 82.14 | 0 | 27,143 | 21,573 | 180 | 297 | 1 |
| CarlNotes quality | 29.18 | 6,018 | 2,154 | 104.4 | 54.7 | 3.58 | 73.82 | 0 | 32,623 | 27,810 | 210 | 1,055 | 269 |
| CarlNotes security | 47.19 | 8,338 | 2,315 | 90.0 | 53.4 | 1.91 | 49.06 | 0 | 32,594 | 27,914 | 107 | 769 | 632 |
| CarlNotes upgrades | 26.84 | 5,677 | 1,911 | 98.4 | 53.2 | 3.67 | 71.21 | 0 | 31,553 | 27,698 | 110 | 69 | 27 |
| Temporal performance | 2.66 | 450 | 206 | 72.2 | 19.7 | 27.15 | 77.47 | 0 | 4,896 | 1,048 | 38 | 102 | 0 |
| Temporal quality | 5.52 | 952 | 411 | 73.7 | 22.1 | 13.35 | 74.45 | 0 | 7,795 | 2,467 | 43 | 468 | 75 |
| Temporal security | 5.59 | 964 | 430 | 72.4 | 22.8 | 12.95 | 76.89 | 0 | 7,808 | 2,469 | 47 | 208 | 93 |
| Temporal upgrades | 5.14 | 886 | 443 | 73.7 | 22.2 | 14.33 | 86.11 | 0 | 7,749 | 2,443 | 39 | 10 | 5 |
| VS Code performance | 50.00 | 5,514 | 3,830 | 108.3 | 63.7 | 2.17 | 76.60 | 0 | 92,060 | 26,336 | 4,200 | 210 | 2 |
| VS Code quality | 47.87 | 5,447 | 3,282 | 106.4 | 60.5 | 2.22 | 68.56 | 0 | 88,112 | 24,821 | 3,938 | 1,416 | 636 |
| VS Code security | 50.00 | 5,569 | 3,744 | 106.0 | 61.1 | 2.12 | 74.88 | 0 | 91,728 | 26,274 | 4,194 | 965 | 623 |
| VS Code upgrades | 50.00 | 5,530 | 3,172 | 106.4 | 60.4 | 2.13 | 63.44 | 0 | 92,036 | 26,329 | 4,198 | 61 | 9 |

What changed against the baseline:

1. **Memory at 50 MB falls to a quarter.** VS Code's process tree peaks at 106.0 to 108.3 MB where the old reader
   peaked at 397.7 to 434.9 MB, which is 2.1 to 2.2 MB for each MB of source against 8.3 to 8.7. A small repository
   saves less because about 70 MB is the reader's own: the Temporal SDK's 2.66 MB peak at 72.2 MB against 101.9 MB.
   The binary's share is 19.7 to 63.7 MB.
2. **The read takes longer and the checks after it take almost no time.** One read now parses every file with a
   grammar and runs the rules, where the old map ran regular expressions and the checks parsed afterwards. Read plus
   checks is faster for Code Quality and Tech Stack on all three repositories: 2,423 ms against 5,724 ms for CarlNotes
   Code Quality and 3,181 ms against 4,853 ms for VS Code Tech Stack. It is slower for Performance and Security: 3,832
   ms against 2,522 ms for VS Code Performance and 4,367 ms against 3,028 ms for VS Code Security.
3. **Fewer symbols and almost no unresolved imports.** A plain local variable is no longer a symbol. An import of a
   declared package counts in neither import column, and a workspace name or a `tsconfig` path resolves to its file.
4. **No file failed to parse**, as in the baseline.

Five candidate counts differ from the baseline. The parity run compares what the two readers return. These counts are
taken later, after the scanners that read the map and after each subject's limit. Both readers' lists for the three
rows that parity does not explain were compared line by line, with Babel's taken from a checkout of `94a651d9`:

| Row | Baseline | Now | Why |
| --- | ---: | ---: | --- |
| CarlNotes quality | 1,052 | 1,055 | Three declared dependencies are new candidates: `@sentry/bun` and `@opentelemetry/api` in `packages/models` and `react` at the root. Their only imports are text in a test's template string, which the old map counted as imports. The structure subject holds 1,000 candidates before and after: six files that export through a list or a destructured declaration gain a file candidate because the map now reads those names as exported, and the last six in path order no longer fit |
| CarlNotes security | 770 | 769 | the equal candidates on one line, in the parity table |
| Temporal quality | 466 | 468 | 12 function candidates in the files Babel rejected, in the parity table. Six files lose their file candidate: each exports fewer than three capitalized names, and the old expressions counted more (`failure-tester.ts` exports one function). The cycle scanner follows the map's references and reports 8 cycles where it reported 12 |
| VS Code performance | 198 | 210 | 12 more blocking calls. A blocking call counts only in a file that a route reaches, and the map now resolves the `.js` names that lead from a route file to those files. Of the 59 counted, 32 are in a route file and 27 are reached through a reference. No other candidate differs |
| VS Code security | 897 | 965 | 68 candidates in the files Babel rejected, in the parity table |

The three new declared dependency candidates are a loss of precision for a script that a test writes as text and then
runs. The finder verifies each candidate before it reports one, as it did before.

Scaled mode (`--scaled --json`, kind performance, 25 MB steps, one run a step, one slot):

| Repository | Largest completed step | Tree peak there | Binary peak there | First step that stopped | Reason |
| --- | ---: | ---: | ---: | ---: | --- |
| CarlNotes | 1,100 MB in 88,088 ms | 634.7 MB | 525.2 MB | 1,125 MB | time, 90,046 ms against 90,000 ms |
| Temporal TypeScript SDK | 1,075 MB in 68,919 ms | 781.5 MB | 683.5 MB | 1,100 MB | memory, 810.9 MB against 805.3 MB |
| VS Code | 1,200 MB in 88,491 ms | 580.5 MB | 384.8 MB | 1,225 MB | time, 90,395 ms |

The old reader stopped at 175, 325 and 150 MB. At the 50 MB step the tree peaked at 108.4 MB on CarlNotes, 127.3 MB on
the Temporal SDK and 105.5 MB on VS Code, against 351.3, 245.6 and 422.4 MB. This series is the reader alone, with one
slot and 18 cores. It compares the two readers and sets no limit: the chosen limit comes from the production image with
4 CPUs, two slots and every other process of a read.

The children that run the checks, with the baseline's command and `--static-checks`:

| Repository and kind | Inspectable MB | Peak child MB | Highest run MB | Child ms | Duplicate search MB | Duplicate search ms | Candidates |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes quality | 29.18 | 170.0 | 173.5 | 246 | 109.1 | 475 | 1,055 |
| CarlNotes security | 47.19 | 124.1 | 124.9 | 1,361 |  |  | 769 |
| Temporal quality | 5.52 | 101.7 | 102.8 | 70 | 61.7 | 87 | 468 |
| Temporal security | 5.59 | 79.0 | 80.8 | 155 |  |  | 208 |
| VS Code quality | 47.87 | 161.8 | 163.7 | 628 | 166.1 | 1,340 | 1,416 |
| VS Code security | 50.00 | 127.1 | 129.5 | 1,359 |  |  | 965 |

The Quality child peaks at 101.7 to 170.0 MB where it peaked at 352.0 to 840.2 MB, and the Security child at 79.0 to
127.1 MB where it peaked at 211.3 to 446.4 MB. Tech Stack has no row because nothing parses for it any more: its call
sites come in the binary's result. The duplicate search is the child that runs before an incremental Quality read,
which the baseline did not measure.

The snapshot child and two slots at once, for the performance kind. The last two columns are the benchmark process,
which holds what the worker holds:

| Repository | Inspectable MB | Snapshot child MB | Snapshot child ms | Reader MB, two slots | Binary MB, two slots | Reader ms, two slots | Snapshot child MB, two slots | Worker side MB, one slot | Worker side MB, two slots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CarlNotes | 18.35 | 94.5 | 115 | 83.3 | 40.9 | 1,766 | 96.1 | 247.1 | 258.8 |
| Temporal | 2.66 | 73.9 | 52 | 70.2 | 20.2 | 214 | 70.3 | 135.7 | 160.0 |
| VS Code | 50.00 | 120.7 | 200 | 114.6 | 63.9 | 4,622 | 119.8 | 371.0 | 508.8 |

Two VS Code slots held 1,314.6 MB on the worker side with the old reader and hold 508.8 MB now.

### The chosen limit

`INSPECTION_SIZE_LIMIT_BYTES` is 345,000,000, where it was 50,000,000.

Every run here is from 2026-12-17 in the production image under `docker run --cpus 4 --memory 8g`, with two slots at
once, the snapshot child and the static check children. Scaled mode repeats a pinned repository's files under numbered
folders up to the size. Each cell is the highest of a pair's five runs, and memory is in MB of 1,000,000 bytes. An
idle inspections worker held 446 MB in the same image once it had started, so every container figure includes 450 MB
for it. The halves are 402.7 MB for a process, 45,000 ms for the read and 4,295 MB for the container. Each run's
output is in a folder of its own under `source-reader/`, with a `run-log.txt` that names its image.

**At the limit.** 345 MB, from `headroom-with-last-read-at-345/`. A pair's first run is a Topic's first Inspection.
Every later run loads the first run's stored evidence, as a later Inspection does:

| Repository and kind | Reader tree | Binary | Snapshot child | Check child | Duplicate search | Read ms | Worker side | Container | Nearest its half | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| CarlNotes performance | 298 | 278 | 129 |  |  | 41,964 | 2,582 | 3,393 | read time at 46.6% | passes |
| CarlNotes quality | 360 | 327 | 129 | 387 | 372 | 26,417 | 3,193 | 3,895 | check child at 48.0% | passes |
| CarlNotes security | 215 | 179 | 135 | 107 |  | 18,857 | 2,541 | 3,302 | container at 38.4% | passes |
| CarlNotes upgrades | 368 | 336 | 126 |  |  | 28,600 | 2,830 | 3,502 | reader tree at 45.7% | passes |
| Temporal performance | 343 | 325 | 114 |  |  | 28,366 | 2,242 | 2,949 | reader tree at 42.6% | passes |
| Temporal quality | 357 | 324 | 119 | 343 | 286 | 26,161 | 2,844 | 3,367 | reader tree at 44.4% | passes |
| Temporal security | 304 | 270 | 119 | 109 |  | 26,137 | 2,122 | 2,727 | reader tree at 37.8% | passes |
| Temporal upgrades | 367 | 332 | 118 |  |  | 27,968 | 2,894 | 3,323 | reader tree at 45.6% | passes |
| VS Code performance | 230 | 204 | 125 |  |  | 33,939 | 2,832 | 3,725 | container at 43.4% | passes |
| VS Code quality | 240 | 206 | 128 | 275 | 230 | 27,088 | 2,462 | 3,376 | container at 39.3% | passes |
| VS Code security | 204 | 177 | 127 | 149 |  | 27,670 | 3,326 | 4,231 | container at 49.3% | passes |
| VS Code upgrades | 236 | 202 | 123 |  |  | 28,493 | 2,619 | 3,363 | container at 39.1% | passes |

**Each size measured.** A run stopped by hand after its first miss has fewer than 12 pairs:

| Size | Last read | Folder | Pairs run | Pairs that pass | The pair nearest its half, or the first miss |
| ---: | --- | --- | ---: | ---: | --- |
| 350 MB | none | `headroom-at-350/` | 12 | 12 | CarlNotes quality: check child at 383 MB, 47.5% |
| 365 MB | none | `headroom-at-365/` | 12 | 12 | CarlNotes quality: check child at 393 MB, 48.8% |
| 370 MB | none | `headroom-at-370/` | 12 | 12 | CarlNotes quality: check child at 394 MB, 49.0% |
| 375 MB | none | `headroom-at-375/` | 12 | 12 | CarlNotes quality: check child at 401 MB, 49.8% |
| 380 MB | none | `headroom-at-380/` | 5 | 4 | CarlNotes quality: container at 4,588 MB, 53.4% |
| 385 MB | none | `headroom-at-385/` | 4 | 3 | CarlNotes quality: check child at 414 MB, 51.4% |
| 375 MB | held, evidence stored as one text | `headroom-with-last-read-at-375/` | 3 | 1 | CarlNotes performance: container at 5,002 MB, 58.2% |
| 375 MB | held, evidence in pages | `headroom-with-last-read-paged-at-375/` | 1 | 0 | CarlNotes performance: container at 4,839 MB, 56.3% |
| 375 MB | held, each page collected | `headroom-with-last-read-collected-at-375/` | 12 | 11 | VS Code security: container at 5,346 MB, 62.2% |
| 345 MB | held, the redaction's fixes | `headroom-with-last-read-at-345/` | 12 | 12 | VS Code security: container at 4,231 MB, 49.3% |

`headroom-limit-search/` holds CarlNotes quality and upgrades alone at 380, 385 and 390 MB, one container for each,
with no last read. Both pass at 380 and at 385 MB, and upgrades stops at 390 MB with the reader tree at 50.0%. So
CarlNotes quality passes at 380 and 385 MB in one run and misses at each in another. The container's peak moves by up
to 0.8 GB between runs of one pair, 3,782 to 4,588 MB there, because it counts what the collector has not yet freed.
The half is what absorbs that.

**VS Code changed under the benchmark.** Scaled mode repeats the selection that fits the image's own limit. The image
of the runs up to `headroom-at-385/` was built with the 50 MB limit, so its VS Code rows repeat the first 50 MB of
VS Code up to the size. From `headroom-with-last-read-collected-at-375/` on the image's limit is the size measured, and
VS Code's whole selection fits it: 133.2 MB in 11,965 files for Performance, 235.5 MB in 19,037 for Code Quality, 239.8
MB in 19,124 for Security and 222.6 MB in 17,317 for Tech Stack. Those rows now read the real repository once and
then part of a second copy, and they found what copies of its first 50 MB had not.

**VS Code as it is.** `vscode-whole/` holds the repository once, not repeated, with two slots, the snapshot child, the
static check children and the last read held, in five runs for each kind. It is the one real repository near the limit
that was measured:

| Kind | Inspectable MB | Files | Reader tree | Binary | Snapshot child | Check child | Duplicate search | Read ms | Worker side | Container | Share of the container |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Performance | 133.21 | 11,965 | 130 | 91 | 105 |  |  | 13,480 | 1,200 | 1,960 | 22.8% |
| Code Quality | 235.51 | 19,037 | 177 | 148 | 120 | 224 | 190 | 18,861 | 1,686 | 2,575 | 30.0% |
| Security | 239.81 | 19,124 | 159 | 128 | 122 | 129 |  | 19,661 | 2,299 | 3,200 | 37.3% |
| Tech Stack | 222.62 | 17,317 | 170 | 138 | 114 |  |  | 17,969 | 1,598 | 2,390 | 27.8% |

Two Inspections of all of VS Code at once leave more than 60% of the container free, and no process of a read passes
a third of its own limit.

**The Security redaction.** A Security or Performance pass redacts secret values before a model reads a file. It
searches every file for values that look like a credential and then masks each value in every file because a copy of
a real secret can sit in a file that never names it. On VS Code's Security selection at 375 MB the search finds 963
values, and many are ordinary words that a test gives as a password or a token: "user" is in 5,992 of the repository's
files, "override" in 4,572, "bar" in 3,193, "CancellationToken" in 2,670 and "original" in 2,442. So the pass rewrites
18,591 of its 30,582 files, 323 million characters. The mark `••••` is outside Latin-1, so each rewritten file takes
two bytes a character: about 645 MB a slot, held for the whole pass beside the unredacted files.

`vscode-security-probes/` holds one pair, VS Code security at 375 MB, after each fix. Each is the image of
`headroom-with-last-read-collected-at-375/` with the changed source files mounted over its own, in two or three runs,
and the `.stages.txt` files show resident memory after each stage of a slot:

| Step | Worker side | Container | Share of the container |
| --- | ---: | ---: | ---: |
| Before | 4,954 MB | 5,490 MB | 63.9% |
| The search collects after each file | 4,574 MB | 5,289 MB | 61.6% |
| The redaction collects after each file | 4,169 MB | 4,882 MB | 56.8% |
| The session map collects after each file it cuts | 3,890 MB | 4,696 MB | 54.7% |
| The benchmark lets go of the texts it packed | 3,584 to 3,746 MB | 4,439 to 4,679 MB | 51.7% to 54.5% |

The last row is the benchmark's own correction and no fix of the product: it held a third copy of the selection that
a worker never has. After it the pair still misses at 375 MB, and what is left is the redacted copy itself. Five runs
of the pair pass at 340 MB with 49.3% and at 345 MB with 49.0% and miss at 350 MB with 51.6%.

**What set the limit, round by round.**

| Round | Limit under the rule | What missed first above it | What changed next |
| --- | ---: | --- | --- |
| Before any fix, `headroom-before-fixes/`, one run a step | 95 MB | CarlNotes quality's check child, 51.5% at 100 MB. Then CarlNotes upgrades' reader tree at 105 MB and the snapshot child from 180 MB | the three fixes known before the first run, and the binary's result read straight by the worker |
| After the stream fixes, `headroom-after-streams/`, CarlNotes, one run a step | 85 MB | the duplicate search, measured for the first time, 51.1% at 90 MB. The other three kinds reached 300 to 325 MB and stopped on the container | the duplicate search's rewrite, the Quality child's trims and the binary's shared text |
| After those | about 340 MB | the container, 5,263 MB at 345 MB | the worker's four fixes in decision 14's table. The container at 345 MB fell to about 3,500 MB |
| After the worker's fixes, `headroom-at-350/` to `headroom-at-385/` | 375 MB | the container at 380 MB and the check child at 385 MB | the benchmark began to hold the last read |
| With the last read held | under 375 MB | the container, 58.2% at 375 MB | the stored evidence's fixes in decision 19's table |
| With those fixes and VS Code read whole | under 375 MB | VS Code security's container, 62.2% at 375 MB | the redaction's three fixes in decision 14's table |
| With those fixes | 345 MB | VS Code security's container, 51.6% at 350 MB | nothing: the limiter is left |

The third round's two container figures are from single pairs run between the saved runs, and their output was not
kept.

**The number.** The rule gives 345,000,000 bytes. All 12 pairs pass at it in `headroom-with-last-read-at-345/`, the
first run of each as a Topic's first Inspection and the later four with the last read held. VS Code security misses at
350 MB in five runs of that pair alone. The other eleven pairs passed at 375 MB with the last read held, so that one
pair holds the limit 30 MB lower.

**The margin is thin and uneven.** VS Code security's container peaks at 4,231 MB, 49.3% of the container and 64 MB
under its half. The pair alone read 49.0% at 345 MB and 49.3% at 340 MB in the probes, so another run at the limit can
land on either side of the half, as CarlNotes quality did at 380 and 385 MB. The rule accepts that: the half is the
margin, and a miss by a few percent still leaves most of the other half. After that pair the nearest are CarlNotes
quality's check child at 387 MB, 48.0%, and the reader tree of both Tech Stack reads at 45.7% and 45.6%. Every other
pair is under 45%, CarlNotes performance's read time aside: its 41,964 ms is one run that shared the machine with other
work of this change. `carlnotes.performance.second-run.headroom.json` in the same folder is that pair alone afterwards,
with 34,233 ms at the highest and the container at 3,400 MB.

**The disk.** The files under the container's `/tmp`, sampled five times a second at 375 MB on CarlNotes quality,
CarlNotes security and VS Code upgrades, peaked at 12 KB. The formula in `apps/docs/deployment.md` gives
2 × (0.345 GB + 1.074 GB + 0) × 1.5 = 4.3 GB, so the service gets 5 GB.

**A read outside the worker.** `small-container/` holds the read that a preview does: one slot of Tech Stack on
CarlNotes with the snapshot child and a last read, under `--cpus 1`. In 1 GB, the sweep's size, a 50 MB selection peaks
at 451 MB and reads in 7,434 ms, and a 345 MB selection is killed, with exit code 137 in `run-log.txt`. In 2 GB, the
api's size, the 345 MB read finishes with the container at 1,810 MB, 84% of it before the api's own memory is counted,
and takes 50,094 ms on the one core. So neither process can estimate a selection at the limit, which is why decision 19
sends it to the worker.

**The limiter left.** Above 345 MB the first miss is the container on a Security read of a repository like VS Code,
and what fills it is the redacted copy: 645 MB a slot at 375 MB, two bytes for every character of each file that a
found value appears in. Every stream, copy and late collection found in the worker's process is fixed above. What is
left is the hold itself, and there are two ways to lower it:

- A pass that redacts each file as a session reads it, and keeps no redacted copy of the selection. That is a
  redesign of how the finding pass reads files, which decision 14 leaves for a later change.
- A search that does not take an ordinary word for a secret, so that fewer files are rewritten. That changes what a
  Security Inspection hides from a model, which is the owner's decision and no part of a memory fix. It would also
  change what the model reads: today an identifier such as `toolbar` reaches it as `tool••••` in a repository where a
  test's password is "bar".

Without that copy the next limiters are the ones the runs with no last read found: the Quality check child at 401 MB
at 375 MB and 414 MB at 385 MB, and the reader tree at 402 MB at 390 MB. Each has a 768 MiB limit of its own, which a
larger container does not raise. So either change would move the limit to about 375 MB and no further.

**Not measured.**

- 355 to 370 MB with the last read held and the redaction's fixes. VS Code security misses at 350 MB, so no size above
  it can pass.
- More than two slots, so a higher `INSPECTION_CONCURRENCY` needs its own runs.
- A real repository at the limit. VS Code is real up to its 240 MB, and the rest of each row at 345 MB is a second
  copy of its files. A repository of 345 MB can have more imports between distant files or more files that a found
  value appears in.
- A read that reuses files. Every benchmark run reads in full, which reads no less than an incremental read does.
- The wall time of a real preview near the limit, from the archive download to the quote.
- The in-process snapshot read of a resumed pass, the rechecks and the podcast episode script's evidence load.
  Decision 19 reasons that each holds less than a running pass, and no run measured them.

### Model spend

One row for each paid run: the date, the command or the Inspection, the expected cost, the actual cost and the
running total.

| Date | Paid run | Expected | Actual | Running total |
| --- | --- | ---: | ---: | ---: |
| 2026-12-17 | `--suite go-performance`, `--suite go-quality` and `--suite go-security` | $7.50 | $10.96 | $10.96 |
| 2026-12-17 | `--suite go-quality` again, on the corrected fixture | $5.90 | $5.42 | $16.38 |
| 2026-12-17 | 8 local Inspections: each kind of `carlnotes-inspection-fixture-orders-api` and of a public Go repository | $35.00 | $37.11 | $53.49 |
| 2026-12-17 | `bun run eval:inspection-findings`, every suite with the Go suites, once | $25.00 | $25.62 | $79.11 |

The total is $79.11, under the $100 of decision 18.

The full run, at finding prompt version 19 on the tree of this change, met every bar: 39 of 39 planted issues, none
flagged and 97 of 97 graded labels. Each Go suite passed in its own row: Performance 10 of 10 labels for $3.46, Code
Quality 12 of 12 for $5.47, Security 12 of 12 for $1.75 and Tech Stack 13 of 13 for $0.23. The npm Tech Stack suite
passed 20 of 20 for $0.26, where the reference run in `evals/results/scoped-reads/before.json` cost $0.20, and the eval
warns about a suite that costs over 20% more. The fixture digest is the same in both runs, so the model wrote more for
the same input: the architecture call cost $0.23 where it had cost $0.18. `evals/results/inspection-findings.json` and
the three Go files in `evals/results/scoped-reads/` hold the run.

### Local Inspections

On 2026-12-17 the dev worker ran 8 Inspections on the local dev stack: each inspection kind for the GitHub copy of the
`orders-api` eval fixture, in TypeScript, and for `xesina/golang-echo-realworld-example-app`, a public Go repository.
Podcast episode recording and topic video rendering were paused in the local admin console and restored afterwards.
All 8 ended `succeeded` with a report.

| Repository and kind | Inspectable bytes | Files parsed | Parse ms | Reader peak MB | Candidates | Findings | Report gaps | Cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| TypeScript performance | 7,068 | 11 | 50 | 51.5 | 2 | 3 | none | $1.63 |
| TypeScript quality | 7,068 | 11 | 43 | 53.8 | 8 | 9 | none | $4.72 |
| TypeScript security | 7,068 | 11 | 39 | 51.0 | 2 | 4 | none | $0.81 |
| TypeScript upgrades | 7,068 | 11 | 41 | 52.0 | 5 | 0, with 0 package changes | package | $0.20 |
| Go performance | 188,859 | 27 | 42 | 51.8 | 15 | 10 | context | $6.39 |
| Go quality | 212,139 | 32 | 58 | 52.1 | 52 | 42 | context, recheck, provider | $20.42 |
| Go security | 210,417 | 30 | 53 | 55.5 | 0 | 2 | context | $2.62 |
| Go upgrades | 209,248 | 29 | 43 | 55.2 | 11 | 1, with 1 package change | context, package | $0.32 |

What the runs showed:

1. **The read measurements include the binary.** Every row holds the files parsed, the parse time, the symbols, the
   imports, the peak and the candidates, and the admin console's weekly read returns them for each kind.
2. **Tech Stack works for Go from end to end.** The report holds `github.com/swaggo/echo-swagger` from v1.0.0 to
   v2.0.1 with its call site at `main.go:32` and a fix that changes the import path to `/v2` and runs `go get`,
   `go mod tidy`, `go build ./...` and `go test ./...`. One package has the gap that the Go module proxy did not return
   every release, and the report still published.
3. **The `go.mod` link** was checked in the web Storybook story of the Tech Stack section at desktop width and at 375
   px, where the row's link is the repository's `services/gateway/go.mod` at the inspected commit. The same story on
   the iPhone 17 simulator shows the same row and popup, as `apps/mobile/parity.md` records. The Topic page of the
   local run was not opened signed in on either client, and Android was not exercised.

The gaps in the Go reports:

- **`context`** on all four. The repository's homepage is `https://realworld.io`, and the page reader returns no text
  for it, which the context step reports as a gap. Reading the step alone for this repository gives the same result.
  The step reads the releases, the homepage and the README's links, and nothing from the source reader. The fixture
  has no homepage.
- **`recheck` and `provider`** on Code Quality. The workflow's history shows the recheck of the 42 findings failing 30
  minutes after it started, which is the step's limit for one attempt, and then the field notes after 6 seconds and the
  titles after 5 seconds. The Inspection compared, ranked and published with both gaps at $20.42. The history stores
  each failure encrypted and the model proxy's log shows no error for those calls, so the cause was not found. The read,
  the static checks and the finding pass had completed before the recheck, and the same three steps completed in the
  other seven Inspections.

The owner account of these runs was closed and its model key deleted afterwards.

### Parity differences

**The eval fixtures have none.** The seven fixture trees and the 21 files of the Tech Stack fixture give the same
candidates, call sites, incomplete packages, manifest lines and map signals from both readers for every inspection kind.
Each file in `parity/` for them says `no difference`.

**CarlNotes at `215ebd39`.** Every file was read. `parity/carlnotes.txt` lists each difference.

| What differs | Count | Example | Why the new value is right |
| --- | ---: | --- | --- |
| An unresolved import is now a declared package | 8,297 of 8,589 (performance), 10,307 of 11,245 (quality), 10,237 of 11,138 (upgrades), 10,303 of 11,201 (security) | `drizzle-orm` | a manifest above the file declares it. The old map listed every package as unresolved |
| References added | 3,829 (performance), 3,971 (quality, security), 3,970 (upgrades) | `@/lib/...` in `apps/web` | `tsconfig` paths and workspace names now resolve to files |
| References removed | 2 (performance), 37 (the others) | an `import` line inside a test's template string | the text is a string or a comment, not an import |
| Unresolved imports removed | 112 (performance), 791 (the others) | the same strings and aliases | they were never imports, or they now resolve to a file |
| Performance and Quality candidates | 0 | | |
| Security candidates | 1 fewer | `inspectionFindingRows.ts:49` | one line calls `sql.raw` twice, and equal candidates are listed once |
| Call sites added | 2 | `apps/mobile/.rnstorybook/storybook.requires.ts` | Babel could not parse the file, so `node-fetch` in `apps/mobile` counted as incomplete. It no longer does |
| Call sites removed | 8 | `pgTable` in `packages/db/schema/inspections.ts` | a loss, not a gain: one type in the file is outside the grammar and the whole file sits in an `ERROR` node. The reader records `drizzle-orm` and `@carlnotes/contracts` as incomplete there, so the coverage gap is stated |
| Incomplete packages added | 4 | `apps/web:@/lib` | the same rule for a statement the grammar could not read |

The quality and upgrades kinds both read call sites, so the last three rows hold for each of them.

**The Temporal TypeScript SDK.** Every file was read. `parity/temporal-sdk-typescript.txt` lists each difference.

| What differs | Count | Example | Why the new value is right |
| --- | ---: | --- | --- |
| An unresolved import is now a declared package | 777 of 867 (performance), 2,015 of 2,117 (quality, security), 1,986 of 2,080 (upgrades) | `@temporalio/proto` | a manifest declares it |
| References added | 345 (performance), 1,056 (quality, security), 1,030 (upgrades) | `@temporalio/common` | the workspace names resolve to their folders |
| References removed | 1 | `gen-payload-visitor.ts` | the import is text that the script writes |
| Unresolved imports removed | 52 (performance), 55 (the others) | `./helpers/samples.js` in `packages/create-project` | a `.js` name now resolves to its `.ts` file, or the name was in a comment or a string |
| Quality candidates added | 12 | `packages/client/src/workflow-client.ts` | Babel rejected the file for its decorators, so its functions were never checked |
| Call sites removed | 1 | `wf.defineSignal<[string?]>` | a loss: the grammar does not read an optional element in type arguments. The package is recorded as incomplete |

**VS Code at `d14040b3`**, an extra check. `parity/vscode.txt` holds the counts of its map lines and every other line.

| What differs | Count | Why the new value is right |
| --- | ---: | --- |
| An unresolved import is now a declared package | 1,454 of 19,434 (performance) | a manifest declares it |
| References added | 13,474 (performance), 11,957 (quality), 13,412 (security), 13,467 (upgrades) | the source imports files by their `.js` names, which now resolve |
| References removed | 1 | the text is not an import |
| Unresolved imports removed | 13,780 (performance), 12,253 (quality), 13,715 (security), 13,773 (upgrades) | the same `.js` names |
| Quality candidates added | about 1,199 | Babel rejected files with parameter decorators |
| Security candidates added | 68 | the same files |
| Loop candidates moved | 2 | `typescripts.ts` has a type member named `abstract`, which the grammar does not read, so the nearest statement starts one line lower |
| Files that now give call sites | 2 | Babel could not parse `otelChatDebugLogProvider.ts` and `xterm-update.js`. Their workspaces no longer count `node-fetch` as incomplete |
| Incomplete packages added | 1 | `@vscode/prompt-tsx` appears in a statement that the grammar could not read |

**Differences by design**, which no comparison counts:

- A symbol has a range: `line` and `endLine` are the declaration's, and `startLine` is the first line of the comment
  above it, present only if it has one. The old map had a line alone.
- A plain local variable is no longer a symbol. The old expressions could not tell a local from a declaration.
- A TypeScript method is never exported. Its class is.
- A decorated method starts at its decorator, as Babel has it.
- The order of candidates, and so which 100 of a longer list a limit keeps, is not compared.

## Open Questions

None is open. The owner confirmed these at review on 2026-12-17:

- The skills CLI runs as `bunx skills`.
- The root dev dependency on `@babel/parser` stays for the TypeScript comment check. Babel leaves `packages/pipeline`
  and the production image.
- The Quality and Security reader children count under the headroom rule.
- A private repository's Go module is looked up only with proof that the module is public.
- The map moves to version 2 with one full read for each Topic and no special case for version 1.
- Reused files report zero.
- `clippy.toml` allows no short names, loop indexes included.
