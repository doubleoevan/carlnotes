# Design

## Context

See proposal.md for the motivation. The read decision widens an incremental read in two steps today:

1. `decideInspectionRead` in `inspectionReadDecision.ts` calls `expandInspectionReadNeighborhood`. Its seeds are the
   changed and removed paths. `adjacentPaths` adds each seed's references and importers from both maps. For a seed that
   exports a symbol or has queries, it also adds the importers of those importers from the current map. A neighbor
   counts only if the current map has it. Neighbors are ordered by priority (a file with routes or jobs first), then
   by path, and charged against the allowance of `min(floor(bytes / 10), 2 MiB)`. A neighbor that does not fit adds
   reason `coverage`, which makes the read full.
2. `expandIncrementalReadPaths` in `inspectionReadEvidence.ts` adds the kind's own evidence from the remaining
   allowance: Performance controls and queue consumers, Quality clone counterparts and Security imports. If that
   evidence does not fit, the read is full.

This change replaces the edge walk of step 1. Step 2, the allowance and the ordering stay.

The design relies on these facts about the repository map:

- `references` are a file's resolved imports at file level. In TypeScript and JavaScript they include re-exports and
  type imports. In Go an import names a folder, and the references are the files that declare the names the file
  uses, files of its own package included.
- `callers` are a file's importers: the files whose references include it. `toInspectionMap` computes them.
- `calls` are `{ name, path, line }`, at most 200 per file. In TypeScript and JavaScript, `path` is the file the import
  specifier resolves to, which can be a re-export file. `name` is the exported name, the namespace member, or the local
  name of a default import. In Go, `path` is the first file that declares the name. Every call's path is among the
  file's references, so a call adds a file edge only through re-exports.
- `symbols` have a name, a kind, an optional container, lines and `exported`.
- `toStoredInspectionMap` drops every call before the read evidence is stored.

The baseline load has two failure points. `planInspectionRead` selects `readBaseline` through the
`encryptedReadEvidence` column type, so a value that fails to decrypt, unzip or parse throws inside the select. A map
of the current version whose file list is malformed throws later, in `hasOmissions`, `changedPaths` or `adjacentPaths`.
`unchangedInspectionEvidence` selects the baseline the same way. `isBaselineOutdated` already closes a read pinned as
incremental if its baseline's map version is older, through `isIncrementalReadInterrupted`: the pass stops before its
next step and publishes a partial report.

A resumed read plans again on every attempt. The first attempt freezes the subject scopes in the checkpoint, the
selection hash is `toModulePathsHash(modulePaths, kind)`, and `selectInspectionSnapshotFiles` orders a partial selection
by the snapshot. Nothing stores the selected paths themselves: an attempt that cannot read the baseline cannot plan
them again. A quoted start stores the read mode and the model, so a read is pinned as incremental from its start.

## Goals / Non-Goals

**Goals:**

- Reach a changed file's callers through re-exports of any depth, in the previous and the current map, for every
  language the source reader reads as syntax.
- Store only what the next read compares.
- Never fail a read because of its baseline.
- Select the same files on every attempt of one read.

**Non-Goals:**

- Narrowing today's import walk. The map has no per-symbol change data, so a changed type cannot be told from a
  changed function. The importer walk keeps the users of a changed type, so every file it selects today stays selected.
- Changing the source reader or the meaning of a map entry. A call's path stays the file its import names.
- Changing the per-kind expansions of step 2.
- Edges for languages the source reader reads as lines. They have none today and get none.

## Decisions

### 1. The planner resolves calls through re-exports from the map

A new module, `inspectionReadNeighbors.ts`, builds for each map the callers that reach a file through re-exports. A
file's declared names include its members' names, because a call to a class's member names the member. A file's
exported names are its exported symbols and the methods of those symbols. A private declaration is never a callee,
because no import reaches it. For each call whose named file does not declare the called name, and whose name some
file exports:

- Follow references from the named file level by level, through files that do not export the name. The first level
  with a file that exports it gives the callees. If no level does, the named file is the callee.
- Record the calling file as a caller of each callee.
- Keep a visited set, so a cycle of re-exports ends. Resolve each pair of name and named file once per map.

Three limits bound the work on a crafted map. Past any of them a call's callee is the named file, which adds no caller:

| Limit | Value |
| --- | --- |
| Files that export the name at the first level that has one | 8 |
| Files that one call's walk visits, checked before each level | 1,000 |
| Imports that the walks of one map read together | 2,000,000 |

On CarlNotes' own map, 5,320 files, the walks read 85,445 imports in 16 ms. An eightfold copy reads 683,560 in 126 ms.
A crafted map whose calls name exported functions behind a 1,000-file chain stops at the import limit in about 0.3 s.
The planner skips the neighborhood for a read that its reasons already make full.

A call that names the declaring file needs nothing more, because the calling file is already an importer of it. Go
calls always name the declaring file, so Go has no callers through re-exports. Its references already point at the
declaring files.

Alternatives considered:

- Resolve re-exports in the source reader, so that a call's path is the declaring file. It is more exact, but it changes
  what a call's path means, so the map version would rise and every Topic would pay for one full read. The crate's
  image would also be published again.
- Treat a file with no declarations as transparent in the importer walk. It needs no calls, but it brings in every
  importer of a package entry. That exceeds the allowance in the very repositories that use re-exports.

### 2. The neighborhood is today's walk plus callers through re-exports

A file's direct callers in a map are its importers and its callers through re-exports. For each seed, in each map
that has the seed:

- The first edge adds the seed's references and direct callers.
- If the seed exports a symbol or has queries in that map, the second edge adds the direct callers of each of those
  direct callers, read from the current map. Each of them is read once, however many seeds it calls.

Without callers through re-exports this is today's walk, so the new neighborhood contains the old one. The previous
map's first edge brings back the former importers and former callers of a changed or removed file. That is how a
deleted or renamed symbol brings back its former callers, with no symbol-by-symbol comparison: a former caller of a
symbol that still exists either still calls it, which the current map shows, or changed itself and is a seed.

### 3. The baseline stores only the calls through re-exports

`toStoredInspectionMap` keeps, for each file, the calls whose named file does not declare the called name and whose name
some file exports: each pair of name and path once, in the source reader's order, without its line. Decision 1 reads
exactly these calls, so planning against a stored map selects the same files as planning against the live map. One
predicate in `inspectionRepositoryMap.ts` decides both, with the map's declared and exported names beside it.

A new `StoredInspectionMap` type has calls without lines. `InspectionReadEvidence.map` and every function that reads a
previous map take it, and the live map satisfies it. Go maps store no calls, and TypeScript maps store only the calls
through re-export files.

### 4. The map version stays 2

The source reader's entries keep their meaning. The stored map keeps a few of them that it dropped before. A version 2
baseline stored before this change has no calls, so its first incremental read finds former callers through re-exports
only as far as today's walk does, which is one re-export file. That read then stores the calls for the next one.

The alternative is to raise the version to 3. Every Topic would then pay for one more full read, right after the source
reader's release gave each one a full read, and every incremental read under way at the deploy would lose its
baseline. The gain is one read's recall of former callers behind more than one re-export.

### 5. The plan decodes and checks a baseline before using it

One decoder, `decodeReadEvidence` in `inspectionReadHistory.ts` beside `InspectionReadEvidence`, takes the stored value
as `planInspectionRead` and `unchangedInspectionEvidence` select it, as written, and decodes it with the column's
`mapFromDriverValue` inside a `try`, as `scripts/inspectionReadSlots.ts` decodes read evidence. It returns:

| Stored baseline | Result |
| --- | --- |
| No value, no map, a map without a version, or a map of a later version | missing, as today |
| Decrypting, unzipping or parsing throws | unreadable |
| A map version below 2 | outdated, as today |
| A version 2 map whose file list fails the check | unreadable |
| Anything else | usable, before today's commit check |

The check walks the file list once and copies nothing. The list must be an array, and each file needs a string path
and hash, a number of bytes, and arrays of references, importers, unresolved imports, symbols and queries. Calls are
optional for a baseline stored before this change. `unchangedInspectionEvidence` uses the same decoder and returns
nothing for an unreadable baseline, so every outstanding finding takes the model recheck.

An unreadable baseline calls a warning helper that `warnCheckpointFailure` also uses. It logs and sends a Sentry
warning with the Topic id and whether decoding or the check failed, and never a path. The plan's `isBaselineOutdated`
becomes `isBaselineUnusable`, true for an outdated or an unreadable baseline. Decision 6 says what a pinned read does
with it.

Alternatives considered:

- A zod parse of the stored map. It copies the whole map, and a worker's memory is tight while the planner holds the
  current map, the snapshot and the previous map.
- A `catch` around the whole plan. It would hide the planner's own bugs.

### 6. A pinned read that loses its baseline keeps going on its pinned selection

The finding activity pins the selection of every attempt whose plan is incremental, right after `pinInspectionRead`
and before the finding pass: the selected paths and the excerpts go into one `inspection_steps` row, written once with
`onConflictDoNothing`, encrypted like the commit pages. A later attempt with a usable baseline plans the same selection
anyway (decision 7).

An attempt of a read pinned as incremental whose plan finds the baseline unusable reads that row back. With a pinned
selection, the attempt:

- Runs the finding pass as incremental on the pinned paths and excerpts. The checkpoint, its frozen subject scopes and
  its spend carry on as they do for any resumed pass.
- Records the report gap `baseline`, labeled "Earlier read could not be compared", through `recordInspectionGap`.
- Stages no read evidence, as an interrupted read does today. `unchangedInspectionEvidence` then has no current
  evidence and returns nothing, so every outstanding finding takes the model recheck.

The gap marks the report partial, as every gap does. A partial report advances neither the Topic's read baseline nor its
last inspected commit, so the next plan meets the same unusable baseline and plans a full read with reason baseline.
Every subject still finishes, so the report card has a grade, as it does for a read with the `reader` gap.

With no pinned selection, no attempt has run a finding step, and the read closes as today: the pass stops before its
first step and publishes a partial report that names every subject, with nothing charged for the finding pass.
`isIncrementalReadInterrupted` stays the name of that case alone. It arises if a deploy or a decoding failure lands
between a quoted start and its first attempt.

Alternatives considered:

- Run the rest of the read as a full read. The reservation and the Budget fit the incremental quote, so the pass would
  stop at its Budget with a partial report and spend more for it.
- Rely on the checkpoint's frozen subject scopes. They are saved with the first finished step, so a crash during the
  first paid step leaves none, and the static checks and the finder's files need the selected paths, not their
  per-subject subsets.
- A gap that leaves the report complete. A gap is coverage the report omits, and the report card, the email and the
  Inspection log read any gap as a partial report.

### 7. The selection stays deterministic

The neighborhood depends only on the two maps, the seeds and the allowance. Both maps are sorted by path, the order of
the selected paths stays today's (changed files, policy paths, then neighbors by priority and path), and the selection
hash depends only on the module paths. A resumed read plans from the same snapshot and the same stored baseline, so it
selects the same files in the same order. The walk's limits count in the map's order, so they stop the same calls on
every plan.

### 8. Tests run the real source reader

The new tests build maps with `runSourceReader` from small TypeScript and Go trees, as `sourceReadTestFixtures.ts`
does, so a call's name and path are what production sees. The allowance tests use synthetic maps, because the 2 MiB
bound needs a selection above 20 MiB. The eval harness calls `decideInspectionRead` directly, so the offline plan checks
show the new selection for every fixture.

## Risks / Trade-offs

- [More callers make more reads full in repositories with re-exports] → The paired-read evals keep the Performance
  ratio at or below 0.5, and the cost query after the deploy compares the share of incremental reads.
- [The source reader keeps at most 200 calls per file] → A file past the limit loses call edges. The importer walk
  still covers it up to two edges, as today.
- [The nearest exporting level can pick a method of an exported class that shares the name by chance] → It can only add
  a caller. Every file that today's walk selects stays selected.
- [A call to a private function through an exported object, such as `request.send()` for
  `export const request = { send }`, finds no callee] → The second edge still reaches its callers behind one re-export
  file. Counting private names instead matched `app.request()` in 55 test files to an unrelated private `request`, and
  a change to that file selected 141% more bytes.
- [A default import's call names its local name] → If no file exports that name, the call adds no caller, and the
  calling file is already an importer of the named file.
- [Resolution cost on a large map] → One pass over the calls, with each pair of name and named file resolved once. Only
  calls through re-exports walk, and decision 1's limits bound the walks.
- [A limit stops a real call in a very large repository] → That call adds no caller, as if its chain were one re-export
  file. CarlNotes' map reads 4% of the import limit.
- [A baseline stored before this change] → One read with today's recall for former callers behind more than one
  re-export.
- [The paired fixture's selection grows] → `pairedSnapshots.test.ts` lists the selected files. A new file is accepted
  only if it is a real caller of a changed file.
- [One more step row for each incremental read] → Paths and excerpts within the allowance, encrypted, and deleted with
  the Inspection's other steps.
- [A read that loses its baseline reports a partial read] → Every subject is graded and the gap names the cause. Only
  the comparison with the earlier read is lost, and the next read is full.
- [A previous map stored before the selection policy lists files the policy now leaves out] → The widening selects
  only files of the current map, and a test builds the current map through the policy.

## Migration Plan

No data migration. The stored map gains calls only after a read under this change completes. A worker of the previous
release ignores stored calls, so a rollback is safe, and the baselines this change stored stay readable by it. It also
ignores a pinned selection's step row. A read under way at this deploy has no pinned selection, but its version 2
baseline stays usable, so it plans as before.
