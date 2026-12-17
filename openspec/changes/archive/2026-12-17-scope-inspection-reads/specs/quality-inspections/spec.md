# Spec Delta

## MODIFIED Requirements

### Requirement: The Quality inspection evaluates change costs in any language

Quality SHALL evaluate all 34 checks in the seven subjects below. Each verified Inspection Finding SHALL identify a concrete change made harder, one mechanism and one subject. Exclude speed, security, formatting, lint-level style and coverage. Reuse the Repository map and permitted evidence for every language.

#### Scenario: A mixed repository

- **WHEN** a workspace contains JavaScript, TypeScript and another language
- **THEN** all three receive the applicable subject reads, including language-independent candidates, with language-specific checks only where supported

#### Scenario: One remedy

- **WHEN** a duplicate contract also breaks a general convention
- **THEN** report the duplicated contract once under Duplication and cite the convention

## ADDED Requirements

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
