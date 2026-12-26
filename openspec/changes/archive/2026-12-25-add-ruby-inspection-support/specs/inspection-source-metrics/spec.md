# Spec Delta

## ADDED Requirements

### Requirement: Scaled Ruby reads preserve the current headroom

The offline benchmark SHALL exercise full Ruby syntax and Ruby templates on whole files scaled to the current Inspection
size limit. It SHALL preserve the existing workload, memory limits, time limits and result fields, and SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result unverified. A
missed limit SHALL be fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the Ruby fixture
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container
  below half its configured memory including idle worker usage
- **AND** aim at 45 seconds for a measured read, accept up to 50 while other work loads the machine, and name each read
  over the goal in the telemetry guide

#### Scenario: Ruby in the tree of every language

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support, Ruby among them
- **THEN** every limit of the measurement holds for each Inspection kind

#### Scenario: Scaling preserves Ruby work

- **WHEN** two copies contain the same constants, each below its own Gemfile
- **THEN** each copy resolves its own classes, mixins, templates and calls
- **AND** the run cannot pass by skipping Ruby parsing, losing files, omitting expected evidence or counting a partial
  result as complete
