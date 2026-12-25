# Spec Delta

## ADDED Requirements

### Requirement: Scaled C# reads preserve the current headroom

The offline benchmark SHALL exercise full C# syntax on whole files scaled to the current Inspection size limit. It SHALL
preserve the existing workload, memory limits, time limits and result fields, and SHALL measure simultaneous reads in a
production-sized container. A missing required measurement SHALL leave the result unverified. A missed limit SHALL be
fixed in the reader, never by lowering the size limit.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of C# fixture input
- **THEN** record actual bytes, paths, symbols, references, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container
  below half its configured memory including idle worker usage
- **AND** aim at 45 seconds for a measured read, accept up to 50 while other work loads the machine, and name each read
  over the goal in the telemetry guide

#### Scenario: Every language together with C#

- **WHEN** two slots each read at least 345,000,000 prepared bytes of the fixture repositories of every language with
  full support
- **THEN** every limit of the measurement holds for each Inspection kind

#### Scenario: Scaling preserves C# work

- **WHEN** two copies contain the same namespaces, each below its own project files
- **THEN** each copy resolves its own types, partial types, usings and calls
- **AND** the run cannot pass by skipping C# parsing, losing files, omitting expected evidence or counting a partial
  result as complete

#### Scenario: A part of a split read

- **WHEN** a batch of a split read gets the other C# files for their declarations alone
- **THEN** the benchmark records the time and the memory of that batch beside the whole read
