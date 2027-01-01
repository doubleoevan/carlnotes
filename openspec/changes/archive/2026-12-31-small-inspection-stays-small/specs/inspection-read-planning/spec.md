# Spec Delta

## ADDED Requirements

### Requirement: A shared read stays small if many neighbors changed

A small shared read SHALL select the changed files, the files whose imports now find another file, and the direct
neighbors of both in the previous and the current map. It SHALL select them whatever their size, because their notes are
stored and are not read again. It SHALL become full for every other reason of this spec, and if its confirmed estimate
was full.

#### Scenario: A change in a file that hundreds of files import

- **GIVEN** a finished shared read, and a helper whose 400 importers take 3 MiB
- **WHEN** a commit changes only the helper
- **THEN** the next Inspection is small and selects the helper with its 400 importers
- **AND** an importer of these importers is not selected

#### Scenario: A new file that an import now finds

- **GIVEN** `orders.ts` imports `./totals`, which the repository doesn't have
- **WHEN** a commit adds `totals.ts`
- **THEN** the small read selects `totals.ts` and `orders.ts`

#### Scenario: A confirmed full read

- **GIVEN** an owner who confirmed the default estimate of a full read, because the exact estimate had failed
- **WHEN** the worker plans the read and nothing else asks for a full one
- **THEN** the read stays full with reason coverage

### Requirement: The estimate counts the leads that the read asks again

The estimate of a small shared read SHALL count the leads that the read asks again, chosen by the same rule and with the
same identities. If Carl cannot load the instructions of the judge, the estimate SHALL count every lead.

#### Scenario: A changed verdict prompt

- **GIVEN** a finished read with 1,100 verdicts, and a deploy that changes the verdict prompt of its kind
- **WHEN** Carl estimates and then runs the next small Inspection
- **THEN** both count every lead as due, because every verdict now has another identity
- **AND** the Inspection does not stop at a limit that was set for a few leads

#### Scenario: The instructions can't be loaded

- **WHEN** the verdict prompt can't be loaded while Carl estimates a small Inspection
- **THEN** the estimate counts every lead on a file that has a note, and the error is reported

## MODIFIED Requirements

### Requirement: Incremental evidence has a stopping rule

The reader SHALL use the pinned diff, prior map, architecture, module notes, permitted repository memories and previous
findings. It SHALL follow direct callers, callees and users of shared queries or types. An ordinary read, which has no
file notes, SHALL follow at most two edges for exported contracts and has an allowance. A shared read SHALL follow one
edge and has no allowance, also where another requirement names them.

#### Scenario: Determine which neighbors fit the incremental allowance

- **WHEN** the reader follows a change across file boundaries
- **THEN** The edges SHALL come from the source reader's resolved imports and calls in both the previous and
  the current map, for every language the source reader reads as syntax.
- **AND** A direct caller SHALL include a file whose call
  reaches an exported name of the changed file through re-exports, within fixed limits per call and per map, and a chain
  of re-exports SHALL count as one edge.
- **AND** If the source reader could not read the selection whole and read it in batches,
  each facade SHALL count as an edge of its own for a Rust name that a facade in another batch renames.
- **AND** A neighbor SHALL
  be a file of the current map, so a file that the selection policy leaves out is never selected.
- **AND** The selected files SHALL
  depend only on the two maps, the changed and removed files and the allowance.
- **AND** Extra exploration of an ordinary read SHALL stop at 10% of
  selected bytes or 2 MiB, whichever comes first.

#### Scenario: A changed callee

- **WHEN** the paired fixture has a new problem in changed code and one in its unchanged caller
- **THEN** detect both, confirm the repaired issue and preserve unaffected issues

#### Scenario: Cycles and broad dependencies

- **WHEN** a shared type reaches cyclic callers and exceeds the allowance of an ordinary read
- **THEN** visit once, identify remaining uncertainty, keep mandatory rechecks and obtain a new estimate if required
  evidence will not fit

#### Scenario: A changed helper behind re-exports

- **GIVEN** `api/orders.ts` calls `findOrders` from the package entry `db/index.ts`, which re-exports it from
  `db/store/index.ts`, which re-exports it from `db/store/orders.ts`
- **WHEN** only `db/store/orders.ts` changes
- **THEN** the incremental read selects `db/store/orders.ts`, both re-export files and `api/orders.ts`
- **AND** a file that imports `db/index.ts` and calls nothing that `db/store/orders.ts` declares is not selected

#### Scenario: A renamed Rust re-export in another reader batch

- **GIVEN** the selection was read in batches, and a facade's `pub use parcels::fetch_parcel as fetch;` is in another
  batch than the files that call `fetch`
- **WHEN** only the file that declares `fetch_parcel` changes
- **THEN** the incremental read selects the facade and each file that imports the facade
- **AND** a file that calls `fetch` through a second facade is not selected until the next full read

#### Scenario: A private function that shares a called name

- **GIVEN** `api.ts` calls `app.request()` through a package entry, and a file behind the entry declares a private
  `request` function
- **WHEN** only that file changes
- **THEN** the incremental read does not select `api.ts` for that call

#### Scenario: A map that resolves calls too widely

- **WHEN** more than eight files export a called name at one level of re-exports, or the calls of one map read more
  than 2,000,000 imports
- **THEN** planning finishes, and each call past a limit adds no caller through re-exports

#### Scenario: A deleted or renamed symbol

- **GIVEN** an unchanged file called a symbol directly or through re-exports at the last complete read
- **WHEN** the symbol is deleted or renamed, or the file that declared it is deleted or renamed
- **THEN** the incremental read selects the unchanged file from the previous map's imports and calls
- **AND** this holds for TypeScript, TSX, JavaScript, Go, Python and Rust

#### Scenario: A caller that the selection policy leaves out

- **GIVEN** files under spec, eval, fixture, docs, generated and agent folders that import or call a changed file
- **AND** a previous map stored before the policy left them out lists them
- **WHEN** the incremental read widens
- **THEN** it selects none of them

#### Scenario: A change with no edges

- **WHEN** a changed file has no imports, importers or callers in either map
- **THEN** the incremental read selects that file alone and stays incremental

#### Scenario: The smaller allowance applies

- **GIVEN** an ordinary read
- **WHEN** the unchanged files that a change requires total 100,000 bytes in a 1,000,000-byte selection
- **THEN** the read stays incremental
- **AND** at 100,001 bytes the read is full with reason coverage
- **AND** in a 40 MiB selection the allowance is 2 MiB

#### Scenario: A resumed read

- **WHEN** a worker plans an incremental read again at the same commit against the same read baseline
- **THEN** it selects the same files in the same order, with the same mode, reasons and remaining allowance
- **AND** the selection hash and the partial selection's order are unchanged

#### Scenario: A Python package exposes a helper

- **GIVEN** `stock/__init__.py` imports, aliases or explicitly exports a helper from a selected submodule
- **WHEN** the helper changes or disappears
- **THEN** include its unchanged caller through the package entry using both maps and the same limits
- **AND** a caller of a different export is excluded unless independently selected

#### Scenario: A static export list

- **WHEN** a Python package lists a resolvable name in `__all__` and another module calls it through the package
- **THEN** the call reaches its defining symbol as a re-export
- **AND** a dynamic list or cycle creates no invented declaration

#### Scenario: A Rust module behind a facade

- **GIVEN** `crates/api/src/handlers.rs` calls `store::fetch_parcel`, which `crates/store/src/lib.rs` re-exports with
  `pub use` from `crates/store/src/parcels.rs`
- **AND** `crates/api/src/health.rs` imports the library root and calls only the root's own `open_store`
- **WHEN** only `crates/store/src/parcels.rs` changes
- **THEN** the incremental read selects `parcels.rs`, the library root and `handlers.rs`
- **AND** the re-export names `handlers.rs` alone as a caller of `parcels.rs`
- **AND** `health.rs` is selected only by an ordinary read, as an importer of the library root inside the two edges of
  an exported contract

#### Scenario: A Rust function removed behind a facade

- **GIVEN** the last complete read stored the call from `handlers.rs` to `fetch_parcel` on the library root
- **WHEN** `parcels.rs` no longer declares `fetch_parcel`
- **THEN** the incremental read selects `handlers.rs` from the previous map's call

#### Scenario: A Rust type behind a facade

- **GIVEN** `handlers.rs` calls `Parcel::new()` after `use store::Parcel;`, and the library root and three other
  files each declare a `new`
- **WHEN** only the file that declares `Parcel` changes
- **THEN** the incremental read selects `handlers.rs`, because the stored call names `Parcel`

#### Scenario: A Rust prelude behind a glob import

- **GIVEN** `handlers.rs` has `use crate::prelude::*;` and calls `fetch_parcel(id)`, and the prelude re-exports the
  store module with a glob, which re-exports `fetch_parcel` from `parcels.rs`
- **WHEN** only `parcels.rs` changes
- **THEN** the incremental read selects `handlers.rs` through the two facades
- **AND** a file under the same glob that calls only `Ok` and its own functions is not selected for a call

### Requirement: Baselines advance only on success

A finished read SHALL save a versioned map, architecture note and evidence-backed module notes. Full reads replace
prior notes and incremental reads revise affected evidence and retire deleted references. A read is finished if its
finding pass read every area to its end and each gap of its report is a missed follow-up check. The follow-up checks are
the recheck of an earlier issue, the second check of an issue with its fix guidance, and the package lookups. In this
spec a complete read or baseline is a finished one, and a partial refresh is one that did not finish.

A finished read SHALL become the baseline with its commit and full-read date, even if its report is partial. Within its
limit for checks, the next Inspection SHALL make the follow-up checks that the baseline's Inspection missed, also in
files that did not change. An outage that starts after the areas were read counts as missed checks. Any other gap, such
as an unfinished area, an outage while the areas are read, a Stop, a spent Budget or an incomplete architecture read,
SHALL store no read and SHALL retain the last complete baseline and full-read date. After it, select the next mode
exactly as after a Budget stop, independently of checkpoint eligibility.

#### Scenario: Resume

- **WHEN** a verified commit changes one module
- **THEN** preserve unrelated notes and publish updated edges, lines and citations together

#### Scenario: Interrupted update

- **WHEN** a read fails, loses its write race or stops short of required coverage
- **THEN** preserve the last usable baseline and its full-read date

#### Scenario: An error leaves partial coverage

- **WHEN** an owner requests the same commit after a partial report
- **THEN** allow a new Inspection, apply Budget-stop planning and consider only verified compatible progress for reuse
- **AND** after a finished read, plan an incremental read that judges no file again and makes the missed checks

#### Scenario: No earlier complete report

- **WHEN** the only prior read did not finish
- **THEN** plan a full read without promoting that result to a baseline

#### Scenario: Missing files

- **WHEN** a selected file was skipped or crashed the reader
- **THEN** do not infer a removal or retire evidence for that file

#### Scenario: One second check has no answer

- **GIVEN** a full read that finished every area and reported 255 issues
- **WHEN** one of their second checks gets no usable answer
- **THEN** the report is partial and names the gap, and the read becomes the baseline
- **AND** after a commit whose changes fit the read allowance, the next Inspection is incremental, judges what changed
  and makes that check

#### Scenario: The provider fails during the checks

- **GIVEN** a full read that finished every area
- **WHEN** the provider refuses each recheck and second check for longer than an hour
- **THEN** the report is partial and names the outage, and the read becomes the baseline
- **AND** the next Inspection is small, judges no file again and makes the missed checks

#### Scenario: An earlier issue may have moved

- **WHEN** a finished read cannot verify an earlier issue, because its file is gone and another file names its symbol
- **THEN** the issue stays open, the report is partial, and the read becomes the baseline

#### Scenario: A package has no readable release notes

- **WHEN** the registry or the release notes of one package cannot be read
- **THEN** the report is partial, and the read becomes the baseline
- **AND** no takeaway is retired on the incomplete package list
- **AND** the next Inspection looks up every package again

#### Scenario: A missed check beside an unfinished area

- **WHEN** one area was not read to its end and one second check is missing
- **THEN** store no read and keep the last complete baseline
