## MODIFIED Requirements

### Requirement: Incremental evidence has a stopping rule

The reader SHALL use the pinned diff, prior map, architecture, module notes, permitted repository memories and previous
findings. It SHALL follow direct callers, callees and users of shared queries or types, with at most two edges for
exported contracts. The edges SHALL come from the source reader's resolved imports and calls in both the previous and
the current map, for every language the source reader reads as syntax. A direct caller SHALL include a file whose call
reaches an exported name of the changed file through re-exports, within fixed limits per call and per map, and a chain
of re-exports SHALL count as one edge. A neighbor SHALL be a file of the current map, so a file that the selection
policy leaves out is never selected. The selected files SHALL depend only on the two maps, the changed and removed files
and the allowance. Extra exploration SHALL stop at 10% of selected bytes or 2 MiB, whichever comes first.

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
- **AND** this holds for TypeScript, TSX, JavaScript, Go and Python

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

### Requirement: An unusable read baseline takes the missing-baseline path

A missing, outdated or unreadable baseline SHALL count as missing. This includes a baseline without Python syntax support when the selected snapshot contains Python source. Choose a full read with reason `baseline`, or `first` for a Topic never inspected. An unreadable baseline SHALL log a warning.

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

### Requirement: A pinned incremental read keeps going without its baseline

Each attempt that plans an incremental read SHALL pin its selection before its first finding step. A read pinned as
incremental whose baseline becomes unreadable or outdated SHALL finish its finding pass on that selection, report a
gap that says the earlier read could not be compared, and store no read evidence. If no attempt pinned a selection,
the worker SHALL re-plan a full read with reason `baseline` and continue before charging its first finding step.

#### Scenario: A pinned incremental read loses its baseline

- **GIVEN** an incremental read whose first attempt pinned its selection and finished one subject
- **WHEN** a later attempt finds its read baseline unreadable or of an earlier map version
- **THEN** it finishes the other subjects on the pinned files, with no full read
- **AND** it publishes one report with every subject graded and a gap that says the earlier read could not be compared
- **AND** the rechecks call the model for every outstanding finding
- **AND** its Topic's next Inspection is a full read

#### Scenario: A baseline lost before the selection is pinned

- **WHEN** the first attempt of a read started as incremental finds its read baseline unreadable or outdated
- **THEN** it continues as a full read with reason `baseline`
- **AND** it charges each finding step only once and publishes the resulting report

## ADDED Requirements

### Requirement: Python keeps the compact read baseline

A completed Python read SHALL preserve ordinary import edges and store only the same distinct re-export calls used for other languages. A version change during a paid read SHALL preserve the pinned work and the existing lost-baseline behavior.

#### Scenario: Repeated and direct calls

- **WHEN** a file calls the same helper twice through an initializer and once by importing its defining module
- **THEN** the stored file retains one name and package-entry path without line numbers for the re-export and no direct call

#### Scenario: An older incremental pass resumes

- **WHEN** an interrupted incremental pass has pinned its selection but its Python baseline lacks syntax support
- **THEN** finish on the pinned selection, record the baseline gap, preserve completed charges and publish without replacing the baseline
- **AND** if the earlier attempt never pinned a selection, re-plan a full read with reason `baseline` and continue without closing early
