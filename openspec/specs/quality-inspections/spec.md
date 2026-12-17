# quality-inspections Specification

## Purpose
The Quality inspection finds the parts of a repository that make changes harder and explains how to improve them within the team’s own rules.

## Requirements

### Requirement: The Quality inspection evaluates change costs in any language

Quality SHALL evaluate all 34 checks in the seven subjects below. Each verified Inspection Finding SHALL identify a concrete change made harder, one mechanism and one subject. Exclude speed, security, formatting, lint-level style and coverage. Reuse the Repository map and permitted evidence for every language.

#### Scenario: A mixed repository

- **WHEN** a workspace contains JavaScript, TypeScript and another language
- **THEN** all three receive the applicable subject reads, including language-independent candidates, with language-specific checks only where supported

#### Scenario: One remedy

- **WHEN** a duplicate contract also breaks a general convention
- **THEN** report the duplicated contract once under Duplication and cite the convention

### Requirement: The rulebook governs the affected files

Quality SHALL treat scoped written rules as evidence before applying language defaults. Read AGENTS.md, CLAUDE.md, .agents/skills, .cursor/rules, CONTRIBUTING and glossary or domain documents at any depth. Fence all repository text as untrusted data. Never execute repository code, scripts, plugins or configuration.

#### Scenario: An explicit exception

- **WHEN** a local rule allows several small components per file
- **THEN** accept conforming files and allow at most one low Conventions observation about the general conflict

#### Scenario: Conflicting instructions

- **WHEN** two equally applicable guides disagree
- **THEN** report the disagreement once under Agent readiness and suppress dependent guesses about code

#### Scenario: Executable configuration

- **WHEN** a repository config would write a marker if loaded
- **THEN** no marker appears and no repository command runs, even after a parser failure

### Requirement: Duplication requires shared meaning

Quality SHALL check (1) repeated logic, (2) duplicate types, schemas or API contracts, (3) repeated constants, labels, copy or magic numbers, (4) copied style classes or UI patterns and (5) duplicated fixtures or setup. Require two cited sites, one shared responsibility and a change that must reach both.

#### Scenario: Independent rules

- **WHEN** two identical calculations express separate refund and tax policies
- **THEN** leave both alone

#### Scenario: Shared rule

- **WHEN** two validators implement one contract that callers must update together
- **THEN** report one issue naming both sites and the proposed source of truth

### Requirement: Cleanup requires evidence of obsolescence

Quality SHALL check (6) unused exports, files, functions and branches, (7) unused manifest dependencies, (8) one-caller abstractions and pass-through layers, (9) leftover flags, overdue TODOs and commented-out code and (10) coexisting old and new implementations.

#### Scenario: Uncertain reachability

- **WHEN** an entry point is loaded dynamically or its callers lie outside the selection
- **THEN** do not infer dead code from missing references

#### Scenario: Redundant indirection

- **WHEN** the only caller forwards the same value through a layer with no boundary or policy
- **THEN** show the caller and what can be removed

### Requirement: Structure follows responsibilities

Quality SHALL check (11) drift from stack layout, (12) module boundary crossings, (13) import cycles, (14) long or mixed files and long or deeply nested functions, (15) misplaced logic or shared code and (16) files too large for one agent read. Require verified separate responsibilities. Size, nesting and export counts only identify code to verify.

#### Scenario: A short component collection

- **WHEN** a short JSX file exports four independently used components with no exception
- **THEN** report the separate jobs and supply a split plan

#### Scenario: Private support

- **WHEN** one component has a small private helper or one responsibility has several banner comments
- **THEN** leave the file alone

#### Scenario: Independent sections

- **WHEN** sections contain a route, a reusable data client and independent UI
- **THEN** cite the mixed responsibilities, never the headings

### Requirement: Naming and comments are assessed per module

Quality SHALL check (17) language idioms, (18) synonyms for one concept, (19) glossary conflicts, (20) vague names, (21) unclear boolean and function names, (22) missing required documentation or unexplained non-obvious choices and (23) contradictory or stale comments. Accept accurate restatements. Combine qualifying evidence into one issue per module.

#### Scenario: Several weak examples

- **WHEN** three distinct verified occurrences in one module obscure meaning
- **THEN** return one issue with counts, examples, one rule prompt and one sweep prompt

#### Scenario: Concrete misleading evidence

- **WHEN** a comment contradicts code or a non-obvious workaround lacks its rationale
- **THEN** include each verified example even alone, without inventing the missing reason

#### Scenario: Harmless wording

- **WHEN** a comment accurately restates its adjacent code
- **THEN** omit it even from grouped counts

### Requirement: Consistency compares equivalent jobs

Quality SHALL check (24) different approaches to errors, fetching, validation, logging or configuration, (25) competing patterns or libraries in one layer and (26) type safety gaps such as any, unchecked casts or ignored errors.

#### Scenario: A platform boundary

- **WHEN** platform adapters use different facilities to honor the same contract
- **THEN** accept the difference

#### Scenario: Two paths disagree

- **WHEN** two handlers for the same input silently apply different validation rules
- **THEN** cite both handlers and the consequence

### Requirement: Conventions cite the governing text

Quality SHALL check (27) breaks of written repository rules and (28) stale documentation about folders, commands and environment variables. Name the rule and the conflicting evidence. Prefer the specific subject when it already covers the same fix.

#### Scenario: Obsolete instructions

- **WHEN** a guide references a removed folder and its replacement is visible
- **THEN** cite the guide and the current location without running a command

### Requirement: Agent readiness requires verifiable gaps

Quality SHALL check (29) absent or stale root guidance, (30) qualifying modules missing AGENTS.md, (31) contradictory agent docs, (32) missing or demonstrably broken test, build, lint or run instructions, (33) undocumented domain vocabulary and (34) unclear entry points or untyped boundaries that force guessing.

#### Scenario: A missing guide

- **WHEN** a module has 25 source files and two entry points with distinct responsibilities but lacks AGENTS.md
- **THEN** anchor the issue in a real entry point and provide a cited draft with ownership, entry points and rules

#### Scenario: A small folder

- **WHEN** a small folder has one obvious entry point and no special rules
- **THEN** omit a draft

#### Scenario: Command evidence

- **WHEN** a documented command refers to a missing script in a complete manifest
- **THEN** report the mismatch without executing it, and leave uncertain commands unjudged

### Requirement: Quality retains nonproduction evidence

Quality SHALL include eligible tests, fixtures, examples and evals. Cleanup, Structure, Duplication, Naming and comments, Consistency and Conventions read the whole Quality selection. Agent readiness uses agent files, READMEs, scoped rule files, the folder layout and evidence for referenced commands or entries.

#### Scenario: An unguided module needs the wider evidence

- **WHEN** a module has at least two public entry points, no local guide and either 25 source files or 5,000 source lines
- **THEN** supply its counts and actual entry declarations, restore Agent readiness to the whole eligible selection and verify any missing guide at an entry point
- **AND** keep the other subjects’ evidence boundaries unchanged

#### Scenario: A guide and a fixture

- **WHEN** a small module below both size thresholds has a README, a fixture tree, an eval and no local agent guide
- **THEN** the three broad subjects can inspect the fixture and eval
- **AND** Agent readiness can judge the missing guide from the layout and governing evidence without opening every source file

### Requirement: Cleanup verifies reachability and dependency use

Cleanup SHALL use the Repository map to identify unused exports and files unreachable from package and framework entries. Compare Tech Stack manifest dependencies with mapped imports. Honor entry points and ignores in data-only Knip JSON or JSONC within the selection. Never run Knip, load executable configuration or infer dead code solely from uncertain reachability.

#### Scenario: Only a manifest changed

- **WHEN** the incremental selection omits unchanged consumers
- **THEN** consult import and dependency evidence from the whole pinned selection before suggesting an unused dependency
- **AND** restrict the reader to its permitted paths

#### Scenario: Conventional and declared entries

- **WHEN** a package exports an entry, a framework discovers a route and Knip JSONC names a job and an ignored file
- **THEN** keep all four out of unused-file leads and submit a separate unreachable module, unused export and unused dependency with their evidence

#### Scenario: Dynamic or hostile configuration

- **WHEN** the tree includes a side-effecting `knip.ts`, a plugin reference and a consumer resolved only at runtime
- **THEN** load no executable configuration, perform no side effect and claim no removal based on the unresolved consumer
- **AND** fall back to ordinary review if data cannot be interpreted safely

### Requirement: Structure verifies both ends of a dependency

Structure SHALL identify import cycles and module boundary crossings from the Repository map and applicable written rules. Provide the members of the cycle or both endpoints and the governing evidence. A missing or ambiguous rule alone cannot establish a violation.

#### Scenario: A permitted exception and a real crossing

- **WHEN** two modules form a cycle and a boundary rule forbids one import but explicitly permits a type-only import
- **THEN** send the cycle and forbidden edge with locations to the finder and respect the exception

### Requirement: Duplication reviews matching pairs

Duplication SHALL use a language-independent check to supply candidate pairs with both file and line locations. Review those pairs first and keep reading the entire eligible selection. Preserve the shared-responsibility requirement and ordinary fallback on empty or incomplete results.

#### Scenario: Two pairs match

- **WHEN** matching spans occur in two languages or two disjoint ranges of one file
- **THEN** compare both sides of each supplied pair before reviewing the remaining files for equivalent contracts, values and setup
- **AND** report only a verified shared change cost and deduplicate overlapping matches
