# Spec Delta

## MODIFIED Requirements

### Requirement: Incremental evidence has a stopping rule

The reader SHALL use the pinned diff, prior map, architecture, module notes, permitted repository memories and previous
findings. It SHALL follow direct callers, callees and users of shared queries or types, with at most two edges for
exported contracts. The edges SHALL come from the source reader's resolved imports and calls in both the previous and
the current map, for every language the source reader reads as syntax. A direct caller SHALL include a file whose call
reaches an exported name of the changed file through re-exports, within fixed limits per call and per map, and a chain
of re-exports SHALL count as one edge. If the source reader could not read the selection whole and read it in batches,
each facade SHALL count as an edge of its own for a Rust name that a facade in another batch renames. A neighbor SHALL
be a file of the current map, so a file that the selection policy leaves out is never selected. The selected files SHALL
depend only on the two maps, the changed and removed files and the allowance. Extra exploration SHALL stop at 10% of
selected bytes or 2 MiB, whichever comes first.

#### Scenario: A changed callee

- **WHEN** the paired fixture has a new problem in changed code and one in its unchanged caller
- **THEN** detect both, confirm the repaired issue and preserve unaffected issues

#### Scenario: Cycles and broad dependencies

- **WHEN** a shared type reaches cyclic callers and exceeds the allowance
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
- **AND** `health.rs` is selected only as an importer of the library root, inside the two edges of an exported
  contract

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

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline whose read evidence does
not list, among its syntax languages, a language with syntax support that the selected snapshot holds. Choose a full
read with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

#### Scenario: The first incremental read after the source reader ships

- **GIVEN** a Topic whose read baseline has a map from the earlier reader, of map version 1
- **WHEN** its next Inspection is planned
- **THEN** the plan is a full read with reason baseline
- **AND** nothing fails

#### Scenario: An unreadable baseline

- **WHEN** the stored read baseline cannot be decrypted, unzipped or parsed, or its map has no file list, or a file
  lacks its path, hash, size, imports, importers, unresolved imports, symbols or queries
- **THEN** the plan is a full read with reason baseline
- **AND** the worker logs a warning and sends it to Sentry
- **AND** the rechecks call the model for every outstanding finding, as with a missing baseline

#### Scenario: A line-based Python baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline from before Python syntax support
- **WHEN** its selected snapshot includes a Python file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks

#### Scenario: Only a complete read restores eligibility

- **WHEN** the refresh is partial
- **THEN** the last complete baseline stays in place and the next eligible Python read still requires a full read
- **AND** after a complete refresh an unchanged Python file with zero calls can support incremental planning

#### Scenario: No selected Python

- **WHEN** an otherwise compatible Topic contains Python only under excluded paths or has no Python
- **THEN** releasing Python support alone causes no full read and the existing map version remains usable

#### Scenario: A line-based Rust baseline

- **GIVEN** an inspected Topic with a valid version 2 baseline whose read took Rust files as lines
- **WHEN** its selected snapshot includes a Rust file, even one with no imports or calls
- **THEN** both preview and execution choose full with reason `baseline`, retaining any other applicable reasons
- **AND** the earlier baseline supplies no shortcut for rechecks
- **AND** the map version stays 2

#### Scenario: One full read restores Rust eligibility

- **WHEN** the full read of a Rust selection completes
- **THEN** the next Inspection can be incremental, and an unchanged Rust file with zero calls can support its planning
- **AND** a partial refresh leaves the last complete baseline in place and the next read is still full

#### Scenario: No selected Rust

- **WHEN** an otherwise compatible Topic has no Rust source or has Rust only under excluded paths
- **THEN** releasing Rust support alone causes no full read and the existing map version remains usable

## ADDED Requirements

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax,
whether or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL
extend the list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus
Python if it has the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python and Rust
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python or Rust source is full with reason `baseline`

#### Scenario: A Rust file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Rust file
- **WHEN** a commit adds the first Rust file
- **THEN** the next read can be incremental and reads the Rust file as a changed file

### Requirement: Rust operations keep their files in a subject's scope

A Performance or Security subject SHALL read each Rust file that names one of its operations by the name that Rust's
own libraries give it. The names SHALL apply to Rust files alone. Adding them SHALL change no other language's scope
and SHALL cause no full read on a Topic with no Rust source.

#### Scenario: Concurrency, shutdown and cryptography in Rust

- **WHEN** a selection has a file with `buffer_unordered`, one with `with_graceful_shutdown` and one with `ring::aead`
- **THEN** Concurrency and jobs reads the first, Worker reliability the second and Cryptography the third
- **AND** a Rust file with none of a subject's operations stays out of its scope

#### Scenario: The same words in another language

- **WHEN** a Swift file holds the text of a Rust operation
- **THEN** no subject's scope gains the file

### Requirement: Rust keeps the compact read baseline

A completed Rust read SHALL keep ordinary import edges and SHALL store only the distinct calls through re-exports
that every language stores. A pass interrupted across the release of Rust syntax support SHALL keep its pinned work
and the existing lost-baseline behavior.

#### Scenario: Repeated and direct calls in Rust

- **WHEN** a file calls one function twice through a `pub use` facade and once through the module that declares it
- **THEN** the stored file keeps one name and the facade's path without a line for the re-export, and no direct call

#### Scenario: An older Rust pass resumes with a pinned selection

- **WHEN** an interrupted incremental pass has pinned its selection and its baseline read Rust as lines
- **THEN** it finishes on the pinned selection, records the baseline gap, keeps completed charges and publishes
  without replacing the baseline

#### Scenario: An older Rust pass resumes before its selection was pinned

- **WHEN** an interrupted incremental pass never pinned a selection and its baseline read Rust as lines
- **THEN** it re-plans a full read with reason `baseline` and continues without closing early
- **AND** it charges each finding step once and publishes the resulting report
