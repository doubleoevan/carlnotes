# Spec Delta

## ADDED Requirements

### Requirement: Scaled Java and Kotlin reads preserve the current headroom

The offline benchmark SHALL exercise full Java and Kotlin syntax on whole files scaled to the current Inspection size
limit. It SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Java and Kotlin fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384
  MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Every language together

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support
- **THEN** every limit of the measurement holds for each Inspection kind
- **AND** a limit that this tree misses is fixed in the reader even if each language alone meets it

#### Scenario: Scaling preserves Java and Kotlin work

- **WHEN** two copies contain the same packages, each below its own build files
- **THEN** each copy resolves its own imports, same-package references and calls
- **AND** the run cannot pass by skipping Java or Kotlin parsing, losing files, omitting expected evidence or counting
  a partial result as complete

#### Scenario: The stored read baseline

- **WHEN** the benchmark stores the read baseline of the scaled snapshot
- **THEN** it records the stored map's size in bytes and its number of stored calls beside the other measurements
- **AND** the next run loads the map through the read history's check, and a map that the check rejects fails that run

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit
