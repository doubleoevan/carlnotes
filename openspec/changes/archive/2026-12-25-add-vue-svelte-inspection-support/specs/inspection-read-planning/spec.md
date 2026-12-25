# Spec Delta

## MODIFIED Requirements

### Requirement: The read evidence lists the languages read as syntax

A completed read SHALL record in its read evidence one list of the languages that its reader parsed as syntax, whether
or not the snapshot held a file of each. The list SHALL replace the Python marker, and a later language SHALL extend the
list and add no marker. Evidence with no list SHALL be read as TypeScript, TSX, JavaScript and Go, plus Python if it has
the Python marker.

#### Scenario: A read under the current policy

- **WHEN** a read completes under the current policy key
- **THEN** its evidence lists TypeScript, TSX, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue and Svelte
- **AND** it has no separate Python marker

#### Scenario: Evidence from before the list

- **WHEN** stored evidence has the Python marker and no list
- **THEN** planning reads it as TypeScript, TSX, JavaScript, Go and Python
- **AND** evidence with neither is read as TypeScript, TSX, JavaScript and Go

#### Scenario: A read staged under an older policy

- **WHEN** a pass whose files were read under an older policy key completes after the release
- **THEN** its evidence lists TypeScript, TSX, JavaScript and Go alone
- **AND** the next read of a selection with Python, Rust, Java, Kotlin, PHP, C#, Vue or Svelte source is full with reason `baseline`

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

## ADDED Requirements

### Requirement: Older component evidence refreshes only affected selections

An inspected Topic whose selected snapshot holds a `.vue` or `.svelte` file and whose baseline lacks the
corresponding syntax language SHALL plan a full read with reason `baseline` in preview and execution.
Rechecks SHALL NOT skip work using that baseline. The map version SHALL stay 2 and the single syntax list
SHALL keep all earlier languages.

#### Scenario: A component without calls

- **WHEN** the earlier read treated the only selected Vue component as lines and it has no imports
- **THEN** the missing language still forces a full read, preserving other applicable reasons
- **AND** a baseline listing Vue but missing Svelte behaves the same way for selected Svelte source

#### Scenario: A component outside the selection

- **WHEN** components are present only under excluded output or unpicked modules, or the only Svelte files
  end in `.svelte.ts` or `.svelte.js`
- **THEN** the syntax change alone causes no full read for a compatible Topic
- **AND** a Topic never inspected keeps the reason `first`

#### Scenario: Restore eligibility

- **WHEN** a refresh of a line-based baseline publishes with partial coverage
- **THEN** the earlier complete baseline remains in place and the next eligible read is full
- **AND** after a complete refresh the next small change can use incremental planning

### Requirement: An older component pass resumes according to its selection

An incremental pass that resumes with a missing component syntax baseline SHALL continue as a full read with
reason `baseline` if no selection was pinned. With a pin it SHALL finish the original selection and publish
with a baseline gap. Either path SHALL reuse finished work and charge each step at most once.

#### Scenario: An older incremental pass resumes before pinning

- **WHEN** no selection or finding charge exists and the earlier component baseline is unusable
- **THEN** re-plan the full selection before charging, continue through verification and publish the report
- **AND** the change of mode alone causes no gap, early close or partial grade

#### Scenario: An older incremental pass resumes after pinning

- **WHEN** an earlier attempt pinned the paths and excerpts and finished one subject
- **THEN** finish the remaining work against that pin, recheck outstanding findings without the stale shortcut,
  and publish all verified findings and Fix Prompts with the `baseline` gap
- **AND** store no new baseline, keep the last complete read and require a full read next time

### Requirement: Both maps connect components and scripts

The incremental read SHALL use imports, importers and calls through re-exports in both the last complete map
and the current map, within existing limits. Auto-imports and route discovery SHALL participate. It SHALL
select only current eligible paths. Unresolved changes SHALL retain affected consumers without claiming a
specific unproven caller.

#### Scenario: A changed composable and a changed child

- **WHEN** a selected Nuxt composable changes or a child used only by a template changes
- **THEN** include its unchanged consuming components even if no import statement names it
- **AND** a neighboring component with no connection stays outside the expansion

#### Scenario: Crossing between TypeScript and components

- **WHEN** a TypeScript helper changes
- **THEN** include the Vue and Svelte files that import it or call it from expressions
- **AND** when a component changes instead, include its TypeScript importers and its selected imports

#### Scenario: A route or an alias changes

- **WHEN** a SvelteKit loader changes or a selected config changes which file an alias resolves to
- **THEN** include the route component or affected alias consumers using old and new bindings
- **AND** unresolved consumers remain eligible even when their own text is unchanged

#### Scenario: An index or child disappears

- **WHEN** a component was used through a renamed export of an index and the child or index is renamed or removed
- **THEN** follow the previous map to its surviving callers and the current map to its new callers
- **AND** missing or excluded files never re-enter the read

#### Scenario: Compact stored calls

- **WHEN** a component calls a helper through an index twice and uses a second helper directly
- **THEN** retain both original call lines in the live map and store the re-export call once as a name and path
- **AND** store no lines, local calls, direct calls, template text or calls whose names no file exports
- **AND** the same rule applies to a component tag imported through a script index
