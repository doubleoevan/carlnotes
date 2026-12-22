## ADDED Requirements

### Requirement: Scaled Python reads preserve the current headroom

The offline benchmark SHALL exercise full Python syntax on whole files scaled to the current Inspection size limit. Preserve the existing workload, memory limits, time limits and result fields. Measure simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result unverified.

#### Scenario: At the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Python fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree, snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below 384 MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves Python work

- **WHEN** two copies contain the same packages and absolute imports
- **THEN** each copy resolves its own calls, including through package initializers
- **AND** the run cannot pass by skipping Python parsing, losing files, omitting expected evidence or counting a partial result as complete

#### Scenario: A limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the original limit
