# Spec Delta

## ADDED Requirements

### Requirement: Rust files follow the eight-line rule

The comment check SHALL reject more than eight consecutive uncommented statement lines in a `.rs` file, in the edit
hooks, in preflight and in CI. `//`, `///` and `//!` lines SHALL count as comments. `use` blocks and `#[...]`
attribute lines SHALL be skipped as imports are.

#### Scenario: Nine statements with no comment

- **WHEN** a `.rs` file has nine consecutive statement lines with no comment line among them
- **THEN** the check fails and names the file and the line

#### Scenario: A doc comment ends a run

- **WHEN** a `///` line sits between two runs of five statement lines
- **THEN** the check passes

#### Scenario: A use block and attributes

- **WHEN** a file opens with a `use` block of twelve lines and an item with three `#[...]` lines
- **THEN** none of those lines count as statements

#### Scenario: An edited Rust file

- **WHEN** an agent edits one `.rs` file that breaks the rule and leaves another violation untouched
- **THEN** the edit hook reports the edited file alone

#### Scenario: Preflight covers every Rust file

- **WHEN** preflight or CI runs the check
- **THEN** it covers every tracked and non-ignored untracked `.rs` file and reports how many it checked
