## MODIFIED Requirements

### Requirement: One report covers both ecosystems

A selection with any combination of npm, Go and Python packages SHALL produce one Tech Stack report. Each change SHALL identify its own ecosystem, workspace, declaration and registry. An older change with no ecosystem SHALL still read as npm.

#### Scenario: A mixed repository

- **WHEN** a selection holds a `package.json` workspace and a Go module
- **THEN** the report lists package changes for both
- **AND** a Go package change links `go.mod` and an npm package change links `package.json`

#### Scenario: An older stored package change

- **WHEN** a package change stored before Go support has no ecosystem
- **THEN** every read treats it as npm

#### Scenario: Three ecosystems with overlapping names

- **WHEN** npm, Go and Python dependencies have verified changes in the same selection
- **THEN** keep distinct identities, evidence, call sites and Fix Prompts even if two packages share a name
- **AND** Python rows link to their actual declarations and use PyPI for registry links

## ADDED Requirements

### Requirement: Python dependency evidence belongs to a workspace

Tech Stack SHALL read direct Python dependencies from standard and Poetry project metadata, requirements files and paired Pipfile declarations. It SHALL distinguish installed, latest stable and recommended versions using compatible pins, `uv.lock`, `poetry.lock` or `Pipfile.lock`. Evaluate each workspace and applicable Python version separately.

#### Scenario: Multiple formats

- **WHEN** one project declares a range in standard project metadata with a uv lock, a second uses Poetry and a third uses a Pipfile pair
- **THEN** resolve each direct requirement against its own lock and runtime constraints
- **AND** ignore packages present only as transitive resolutions

#### Scenario: Requirements and constraints

- **WHEN** a requirements file includes another selected requirements file and a constraints file
- **THEN** track each direct declaration at its original line, apply relevant constraints and avoid counting constraints as declarations
- **AND** stop cycles and record unsafe, missing or conflicting evidence without executing any directive

#### Scenario: Uncertain versions

- **WHEN** a range has no exact resolution or applicable locks disagree for the same environment
- **THEN** explain the affected coverage and withhold only claims that depend on the unknown version
- **AND** never use a guessed installation or an unrelated workspace’s lock

### Requirement: Python recommendations require verifiable releases and uses

Tech Stack SHALL check eligible public distributions on PyPI. Apply Python version and runtime rules, reject incompatible or withdrawn targets and require release evidence for the exact distribution and version. Every reported action SHALL have a Fix Prompt. The Inspection SHALL never edit dependencies or test patches.

#### Scenario: A usable release

- **WHEN** a newer compatible release documents a feature above the installed version and the pinned code calls the affected API through an alias
- **THEN** cite the release, declaration, exact call site and supported target in an adoption action
- **AND** distinguish the recommended target from a newer stable release that needs another Python version

#### Scenario: Replacement or review

- **WHEN** the author retires a direct dependency
- **THEN** propose replacement only with verified usage and a viable compatible alternative
- **AND** otherwise retain a supported review at the declaration, including for a tool with no imports

#### Scenario: Missing proof

- **WHEN** only a generic project description, a different package’s release or an ambiguous import name is available
- **THEN** withhold the unsupported action, identify the evidence gap and keep independently verified changes

#### Scenario: Private dependency names

- **WHEN** a private repository has no independent proof that a distribution is public
- **THEN** send no request revealing its name, including a request to establish public status
- **AND** report a safe coverage reason without exposing credentials or registry addresses

### Requirement: PyPI outages leave a report

Transient PyPI failures SHALL retry independently with backoff. After exhaustion the Inspection SHALL preserve verified work, record each affected check and finish the report, Fix Prompts, episode, film and single email through normal publication.

#### Scenario: Temporary failure or missing package

- **WHEN** a lookup recovers on retry
- **THEN** process the evidence once with no remaining outage gap
- **AND** a definitive missing distribution produces a gap without repeated requests

#### Scenario: PyPI stays down

- **WHEN** every PyPI request exhausts its retries and a Go or npm change has evidence
- **THEN** publish the supported action with its Fix Prompt, mark Python coverage incomplete and keep previous evidence for unchecked packages
- **AND** no successful step is charged twice

#### Scenario: No subject finishes

- **WHEN** a Python-only outage leaves no graded subject
- **THEN** publish a report card with counts, available findings, Fix Prompts and coverage
- **AND** omit numeric scores and trends everywhere, including the badge
