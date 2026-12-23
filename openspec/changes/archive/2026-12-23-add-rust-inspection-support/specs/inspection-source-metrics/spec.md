# Spec Delta

## ADDED Requirements

### Requirement: Scaled Rust reads preserve the current headroom

The offline benchmark SHALL exercise full Rust syntax on whole files scaled to the current Inspection size limit. It
SHALL keep the workload, memory limits, time limits and result fields of the scaled Python read. It SHALL measure
simultaneous reads in a production-sized container. A missing required measurement SHALL leave the result
unverified. A missed limit SHALL be fixed in the reader, and the size limit SHALL NOT move.

#### Scenario: Rust at the current limit

- **WHEN** two slots each read at least 345,000,000 prepared bytes of Rust fixture input
- **THEN** record actual bytes, paths, symbols, imports, candidates, the binary peak, each reader process tree,
  snapshot child, applicable static checks and container peaks
- **AND** require every measured read and applicable check under 45 seconds, each limited process or tree below
  384 MiB, and the container below half its configured memory including idle worker usage

#### Scenario: Scaling preserves Rust work

- **WHEN** two copies hold the same Cargo workspace, its path dependencies and its facade
- **THEN** each copy resolves its own imports and calls, including a call through the facade's re-export
- **AND** a crate root, a `mod.rs` and any file that declares a module in another file keep their text, so every
  scaled module is still declared once
- **AND** the run cannot pass by skipping Rust parsing, losing files, omitting expected evidence or counting a
  partial result as complete

#### Scenario: A scaled read without Rust

- **WHEN** the scaled input holds no Rust file
- **THEN** the benchmark prepares the same files as before this requirement

#### Scenario: A Rust limit is missed

- **WHEN** one slot exceeds the allowance even though the median passes
- **THEN** retain the failing measurements, identify the limiting process and require a corrected read at the
  original limit
