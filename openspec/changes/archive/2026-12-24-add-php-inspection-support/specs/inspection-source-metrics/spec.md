# Spec Delta

## ADDED Requirements

### Requirement: Scaled PHP reads preserve the current headroom

The offline benchmark SHALL exercise full PHP syntax on whole files scaled to the current Inspection size limit. It
SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure simultaneous
reads in a production-sized container. A missing required measurement SHALL leave the result unverified. A missed limit
SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the PHP fixture
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384
  MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Every language together

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support, PHP among them
- **THEN** every limit of the measurement holds for each Inspection kind
- **AND** a limit that this tree misses is fixed in the reader even if each language alone meets it

#### Scenario: Scaling preserves PHP work

- **WHEN** two copies contain the same namespaces, each below its own `composer.json`
- **THEN** each copy resolves its own classes, facades and calls
- **AND** the run cannot pass by skipping PHP parsing, losing files, omitting expected evidence or counting a partial
  result as complete

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit
