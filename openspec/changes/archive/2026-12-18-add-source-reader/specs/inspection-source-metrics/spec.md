# Spec Delta

## ADDED Requirements

### Requirement: Source reading reports one numeric contract

The primary read SHALL report parse wall milliseconds, peak resident bytes of the reader child and all descendants,
files parsed, failed and reused, mapped symbols, resolved and unresolved imports and the static check candidate
count for the Inspection kind. The parent SHALL measure the child boundary and count results from the returned
Repository map and checks. Every read parses every selected file, so reused files SHALL be zero.

#### Scenario: A full read returns a map

- **WHEN** two files return three symbols, two resolved references and one unresolved reference
- **THEN** the Inspection row and trace contain those counts, two parsed files, no failures, no reuse and the measured
  child wall time and peak process-tree resident bytes
- **AND** the peak includes the source reader binary and the reader child at the same instant
- **AND** duplicate imports of the same target within one file count once and reverse edges contribute nothing

#### Scenario: The source reader replaces the earlier reader

- **WHEN** the source reader produces the map and the checks
- **THEN** telemetry, the benchmark and the admin reads keep every field they had

#### Scenario: An incremental read parses every selected file

- **WHEN** an incremental Inspection reads three files and its earlier map holds an unchanged entry for one of them
- **THEN** the counts are three parsed, zero reused and zero failed, with symbols and references counted over all three
- **AND** preview reads, rechecks and secondary indexes add nothing to the primary count

#### Scenario: A reader reports an individual file failure

- **WHEN** four eligible files produce three entries and one unread file
- **THEN** the row reports three parsed, zero reused and one failed even if a returned entry has no symbols
- **AND** a file excluded before parsing, a file with a syntax error and an unresolved import do not count as failed

#### Scenario: Candidate counts use the selected inspection kind

- **WHEN** Performance, Quality or Security finishes its static checks
- **THEN** the measurement counts bounded candidates before verification, with a measured zero if the checks found none
- **AND** Tech Stack counts the statically identified dependency candidates before release enrichment and verified
  actions

### Requirement: The benchmark measures every process the size limit depends on

The benchmark SHALL report the source reader binary's own peak beside its process tree's. Behind flags it SHALL run
reads in several slots at once and measure the static check children, the production snapshot child and the whole
container. A run without the flags SHALL print every field it printed before.

#### Scenario: The binary's own peak

- **WHEN** the benchmark reads a repository with the source reader
- **THEN** it reports the binary's peak resident bytes beside the process tree's
- **AND** the Inspection row, the trace and the admin reads gain no field

#### Scenario: Two slots

- **WHEN** the benchmark runs with two slots
- **THEN** it reports each slot's peak process-tree resident bytes and wall time
- **AND** in a container it reports the container's peak while both slots hold what a finding pass holds

#### Scenario: The snapshot child

- **WHEN** the benchmark measures the snapshot child
- **THEN** it packs the prepared selection, reads it through the production snapshot child and reports that child's
  peak resident bytes and wall time
- **AND** it writes nothing to storage

#### Scenario: A run without the new flags

- **WHEN** the benchmark runs as it did for the earlier reader
- **THEN** its JSON holds every earlier field and adds only the binary's own peak, so results before and after the
  source reader compare directly

## REMOVED Requirements

### Requirement: Source reading has a stable numeric contract

**Reason**: The source reader produces a file's map entry and its candidates in one pass, so no read reuses a map
entry, and the scenario for a reused entry no longer describes the system.

**Migration**: `Source reading reports one numeric contract` keeps every measurement and field. Reused files report
zero.
