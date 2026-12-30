## MODIFIED Requirements

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax, whether
or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL extend the
list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus Python if it has
the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte, Ruby and
  Swift
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte, Ruby or Swift source is full
  with reason `baseline`

#### Scenario: A Rust file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Rust file
- **WHEN** a commit adds the first Rust file
- **THEN** the next read can be incremental and reads the Rust file as a changed file

#### Scenario: A Kotlin file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Kotlin file
- **WHEN** a commit adds the first Kotlin file
- **THEN** the next read can be incremental and reads the Kotlin file as a changed file

#### Scenario: A PHP file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no PHP file
- **WHEN** a commit adds the first PHP file
- **THEN** the next read can be incremental and reads the PHP file as a changed file

#### Scenario: A C# file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no C# file
- **WHEN** a commit adds the first C# file
- **THEN** the next read can be incremental and reads the C# file as a changed file

#### Scenario: Adding a first component to a current read

- **GIVEN** a TypeScript Topic with a complete current-policy baseline listing Vue and Svelte but no component
- **WHEN** a small change adds its first component
- **THEN** the component counts as a changed file and syntax support alone does not force a full read

#### Scenario: A Ruby file added to a repository later

- **GIVEN** a TypeScript Topic whose last read completed under the current policy and held no Ruby file
- **WHEN** a commit adds the first Ruby file
- **THEN** the next read can be incremental and reads the Ruby file as a changed file

#### Scenario: Adding a first Swift file to current evidence
- **GIVEN** a compatible current baseline listing Swift but containing no Swift source
- **WHEN** a small commit adds one Swift file
- **THEN** planning treats it as a changed file and syntax support alone does not force a full read

## ADDED Requirements

### Requirement: Swift refreshes only obsolete selections
A selection containing Swift with older line-only evidence SHALL refresh with reason `baseline` before spend and reuse all valid notes. Compatible selections without Swift SHALL keep their map version and incremental eligibility. A pinned selection SHALL survive a lost baseline without claiming complete coverage.

#### Scenario: The next read after Swift support
- **WHEN** the older evidence lacks Swift, the selected tree contains Swift and the pass has no pinned selection
- **THEN** quote and worker agree on the full refresh and valid notes incur no new discovery charge
- **AND** a second small edit can use the refreshed baseline

#### Scenario: A pass crosses deployment
- **WHEN** an already pinned incremental pass loses its compatible baseline
- **THEN** it finishes the pinned paths with a gap and retains completed work, charges and the last complete baseline

### Requirement: Swift tracks callers across both maps
Incremental reads SHALL trace references, calls and re-exports in the previous and current maps, including same-target references without imports. A stored file SHALL keep its references and only distinct name and path pairs for calls through re-exports. Uncertainty SHALL widen affected coverage or produce an explicit gap.

#### Scenario: A type changes without an import
- **WHEN** a Swift declaration changes, moves between targets or disappears
- **THEN** affected callers, extensions and conformances remain due even if only the earlier map links them

#### Scenario: A forwarder changes
- **WHEN** a call passes through a renamed type alias and an `@_exported import` then a new commit redirects the alias
- **THEN** both chains contribute callers, repeated forwarded calls take one stored pair and ordinary direct calls store no call rows

#### Scenario: An ambiguous assignment
- **WHEN** the same name can denote several implementations across files and an implementation changes
- **THEN** the possible callers in affected targets are reconsidered without treating any possible call as proof
- **AND** any caller left outside the read limit has a coverage note

#### Scenario: One unclear call in a single target
- **WHEN** an implementation in a 1,000-file target changes and dispatch is uncertain
- **THEN** revisit matching name uses and protocol implementations in both maps, keep unrelated files out and stay incremental
