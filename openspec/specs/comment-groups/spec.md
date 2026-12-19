# comment-groups Specification

## Purpose
Make TypeScript files readable from their comments and enforce the same statement limit during editing, in preflight and in continuous integration.

## Requirements

### Requirement: A comment explains each logical group

Each logical group of two or more statements SHALL have one short, lowercase `//` line directly above it. The comment SHALL name the action in imperative voice using the code's own terms. The comments in order SHALL describe the file's actual flow. The eight-line check SHALL serve as a mechanical limit alongside this review.

#### Scenario: Two actions fit within eight lines

- **WHEN** four lines validate an incoming request and the next three write a record
- **THEN** the reader sees a separate, accurate comment above each action even though all seven lines fit within the limit

#### Scenario: A file passes the counter with filler comments

- **WHEN** a reviewer finds repeated labels, a misleading description or comments inserted solely to break up lines
- **THEN** the sweep remains incomplete until the comments describe the actual groups and the reader can follow the file by skimming them

### Requirement: The same eight-line rule applies in both modes

The comment check SHALL reject more than eight consecutive uncommented statement lines in a `.ts` file. It SHALL report the path, run length and limit. It SHALL exempt `.tsx` files and preserve the existing handling of blank lines, comments, wrapped imports and trailing commas. Literal content and continuations within a single declaration SHALL NOT count as separate statements.

#### Scenario: The last line lacks a newline

- **WHEN** a file contains eight consecutive statement lines and a ninth is appended without a final newline
- **THEN** the first version passes and the second fails with a run of nine and a limit of eight

#### Scenario: A template contains SQL or example code

- **WHEN** one template contains more than eight lines of literal text
- **THEN** the check leaves the literal intact and counts real code around it and in its interpolations
- **AND** nine consecutive statements in a surrounding function still fail

#### Scenario: A generator emits a long declaration

- **WHEN** the repository regenerates the route tree
- **THEN** the generated file is checked without hand edits or a path exemption
- **AND** a fixture with the same declaration followed by nine uncommented statements fails on those statements

### Requirement: Edit hooks check only changed files

The default edit command SHALL check comments in changed `.ts` files and structure in changed package manifests. Git SHALL select branch changes, staged and unstaged edits, and non-ignored untracked files. The command SHALL ignore hook input, omit deleted paths, handle unusual filenames and fail on selection errors.

#### Scenario: An unchanged violation exists

- **WHEN** an agent edits a clean file on a branch with an unchanged violation at the comparison base
- **THEN** the hook skips the unchanged violation and checks the changed file only
- **AND** a new untracked violation causes the hook to fail

#### Scenario: A comparison base is supplied

- **WHEN** CI supplies the pull request base or the commit before a push
- **THEN** the changed-manifest check includes the full supplied range
- **AND** an unavailable base fails the check with a diagnostic

### Requirement: Preflight and CI check every TypeScript file

Preflight and CI SHALL run the same comment check over every existing tracked and non-ignored untracked `.ts` file regardless of the Git comparison base. Coverage SHALL include declarations, generated files, tests, fixtures, scripts and root files. The gate SHALL report all failures and fail on an incomplete scan. It SHALL retain changed-manifest validation.

#### Scenario: The change touches only documentation

- **WHEN** a tracked `.ts` file outside the diff exceeds the limit and a contributor changes only documentation
- **THEN** local preflight and the CI gate both fail and name the untouched file

#### Scenario: Files come from several parts of the repository

- **WHEN** a root file, a test, an evaluation fixture and a new file with spaces in its path each violate the rule
- **THEN** one run reports all four paths and exits nonzero
- **AND** a `.tsx` file, a deleted file and an ignored untracked build file contribute no failures

#### Scenario: The sweep is complete

- **WHEN** all eligible files pass and the other checks succeed
- **THEN** the full scan reports its file count with zero violations and `bun run check` passes

### Requirement: The sweep preserves source and compiled output

The sweep SHALL account for every original failure by package. The sweep SHALL add only single-line group comments. A repeatable check SHALL compare every swept file with its recorded baseline, verify the source edits and compile both versions with comments removed. It SHALL require byte-identical output per file and report the verified count. The one approved renderer compatibility condition in `renderVideoScene.ts` SHALL be verified separately.

#### Scenario: Comments change the renderer fingerprint

- **WHEN** the renderer hashes the four newly commented inputs
- **THEN** the new fingerprint resolves to the same published build so retries can reuse saved animation choices
- **AND** the proof compares the final renderer against its baseline plus exactly the approved condition and compares the comment edits alone against the unchanged baseline
- **AND** a missing, altered, duplicated or misplaced condition fails verification

#### Scenario: A package passes

- **WHEN** the implementer verifies a completed package
- **THEN** every changed sweep path has a baseline, only new comment lines differ and each before-and-after pair produces identical output
- **AND** the final verification covers the union of the package batches and accounts for any original false positives

#### Scenario: A change would disappear during compilation

- **WHEN** an edit changes a type annotation, whitespace, an existing line or a compiler directive, even if emitted JavaScript matches
- **THEN** the source comparison fails and names the file

#### Scenario: Proof cannot establish equivalence

- **WHEN** a swept path is missing, a comparison fails to compile, emitted bytes differ or the proof silently omits a path
- **THEN** verification fails with the affected path and reason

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
