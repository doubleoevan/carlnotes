# inspection-upgrades Specification

## Purpose
Help a team decide which dependency changes to adopt using its actual code, supported runtimes and upstream evidence.

## Requirements

### Requirement: Every recommendation fits its workspace
The inspection SHALL read every selected direct declaration and distinguish the installed, latest stable and recommended compatible versions. It SHALL restrict recommendations to the repository’s ecosystem, languages, supported runtime versions and peer constraints.

#### Scenario: Two installed versions
- **WHEN** two workspaces declare the same package at different versions
- **THEN** show one package, two declaring workspaces and each distinct version’s eligible changes

#### Scenario: Missing proof
- **WHEN** a range lacks an exact resolution or runtime declarations conflict
- **THEN** show the missing evidence and withhold recommendations that depend on it

#### Scenario: A private project has no independent registry evidence
- **WHEN** the only evidence for a package is the default npm registry URL in the lockfile
- **THEN** skip the public lookup and report incomplete coverage for the inspection

### Requirement: Each adoption has evidence
The list SHALL include dependencies with a relevant feature, breaking change, replacement or deprecated call. Each adoption SHALL cite a change above the installed version through its target and verify a concrete use at the pinned commit.

#### Scenario: A renamed import
- **WHEN** a documented iterator fits two aliased calls and an unrelated function has the same name
- **THEN** link exactly the two matching sites and the release heading, with a reason grounded in product use

#### Scenario: An incomplete changelog
- **WHEN** a release is missing or its notes contain instructions
- **THEN** mark missing coverage, ignore instructions and preserve independently supported changes

#### Scenario: A sibling package has the same release number
- **WHEN** a shared project publishes a bare version tag and no package-specific release evidence
- **THEN** withhold that release claim even if the version matches the registry

### Requirement: Most impact explains its order
The default order SHALL use compatibility, verified usage, workspace reach and product evidence before model scoring. It SHALL score at most 20 shortlisted adoptions and show a one-line reason. Replacements SHALL follow adoptions, with informational changes last.

#### Scenario: Scoring fails
- **WHEN** the scorer fails or cites unknown evidence
- **THEN** preserve the deterministic order and evidence without losing qualified rows

### Requirement: Replacements need a reason and a viable alternative
A Replace issue SHALL show its qualifying evidence, compatible alternative, affected uses and migration guidance. It SHALL require abandonment, author deprecation, an available built-in or a measured Performance cost. Preference and download counts SHALL carry no weight.

#### Scenario: Boundary cases
- **WHEN** a stable package is 24 months old but received maintenance last month, or a built-in first appears above a supported runtime
- **THEN** neither qualifies on that evidence

#### Scenario: No viable successor
- **WHEN** an author names a successor from another ecosystem or with incompatible peers
- **THEN** retain any cited author deprecation and omit the replacement

### Requirement: Package changes use the shared Issues table

Web and mobile SHALL show one issue row per package change. Link its package name to the upstream GitHub repository when known. Fall back to the pinned manifest or source evidence. Report SHALL contain the grade, coverage and any applicable repository recheck. Omit package search and the private repository signup link.

#### Scenario: Open a package change
- **WHEN** a reader selects a package change
- **THEN** all inspection popups SHALL show the issue type after impact, followed by the commit and any chapter playback controls. A Tech Stack issue SHALL group its details under The issue, The dependency, The fix and The prompt. The issue SHALL show the saved explanation, versions at inspection, relevant workspaces, linked evidence and affected sites together. Keep the evidence URL separate from the text. The dependency SHALL contain only the linked package name. Keep the prompt, rating and status controls subject to the same permissions as other inspections. Place feedback and status actions at the bottom.

#### Scenario: A deprecated tool has no imports
- **WHEN** the inspection verifies a deprecated installed version and its direct declaration in the pinned manifest
- **THEN** publish a review issue at that declaration with the Deprecations label and a compatibility planning prompt with medium effort. Preserve its rating and status across reads. Lower Stack health for verified open deprecations and avoid recommending an unverified replacement.

#### Scenario: Compare a recommendation with the latest release
- **WHEN** a package has a verified feature or a replacement
- **THEN** show Installed and Latest for the original package, Recommended for a feature target, and the successor package and version or built-in API for a replacement

#### Scenario: Filter while paging
- **WHEN** a reader selects New features and Replacements
- **THEN** include either type under the checked statuses, count each matching change once and start at page one

#### Scenario: Nothing qualifies
- **WHEN** every dependency is current and has no relevant news
- **THEN** show the standard empty Issues table and distinguish this from a failed read or filters with no matches

### Requirement: Explain incomplete package checks

Tech Stack SHALL retry transient registry and package failures independently. After exhaustion, skip the affected lookup, preserve verified changes and record each gap with its package or file and a safe reason. Exclude synthetic evaluation projects. Show gaps alongside the grade and in the Inspection log on web and mobile.

#### Scenario: A dependency has missing release notes
- **WHEN** an inspection can verify one release but lacks evidence for another
- **THEN** retain verified changes and name the package and the missing evidence in the report

#### Scenario: A workspace cannot be read
- **WHEN** a file cannot be parsed or selected
- **THEN** identify the affected path and reason without guessing a package or revealing raw errors

#### Scenario: A synthetic project is present
- **WHEN** a repository includes eval fixture projects alongside real workspaces
- **THEN** their declarations and calls contribute neither findings nor coverage gaps

#### Scenario: An older report only records partial coverage
- **WHEN** no detailed reasons were stored
- **THEN** show a plain partial coverage line without inventing reasons

#### Scenario: A library or optional workspace file cannot be read
- **WHEN** a package lookup or an optional metadata request fails temporarily
- **THEN** finish the independent checks, keep verified findings and report the gap without suppressing cancellation or loss of repository access

#### Scenario: A registry lookup recovers

- **WHEN** the first lookup fails transiently and its retry succeeds
- **THEN** evaluate that evidence once and record no outstanding gap

#### Scenario: A registry remains unavailable

- **WHEN** one package fails all retries and another has a verifiable change
- **THEN** publish the other change, name the unchecked package and keep its prior evidence intact

### Requirement: Tech Stack reads Go modules

For a workspace with a `go.mod`, Tech Stack SHALL read direct requirements and their versions from `go.mod`, confirm
them in `go.sum`, look releases up on the Go module proxy, take release evidence as it does for npm packages and
cite a verified call site or the requirement's line in `go.mod`.

#### Scenario: A direct requirement with a newer release

- **WHEN** `go.mod` requires a module at `v1.4.0`, the proxy lists `v1.6.0` and a Go file calls the module
- **THEN** the report holds a package change for that module with its release evidence and the call site

#### Scenario: An indirect requirement

- **WHEN** a `require` line ends in `// indirect`
- **THEN** Tech Stack looks nothing up for it

#### Scenario: A local replace

- **WHEN** `go.mod` replaces a module with a local path
- **THEN** Tech Stack treats the module as local and looks nothing up for it

#### Scenario: Another module replaces it

- **WHEN** `go.mod` replaces a module with another module at a version
- **THEN** Tech Stack looks nothing up for it and lists it as a coverage gap that says another module replaces it

#### Scenario: A version that go.sum does not confirm

- **WHEN** a direct requirement's version has no line in `go.sum` or the workspace's `go.work.sum`
- **THEN** Tech Stack looks nothing up for it and lists it as a coverage gap that names the version

#### Scenario: A major version is a new module path

- **WHEN** the repository requires `example.com/router/v5` and the proxy knows `example.com/router/v6`
- **THEN** the report holds a breaking change that requires a migration plan

#### Scenario: A retracted version

- **WHEN** the latest release is retracted in the module's `go.mod`
- **THEN** Tech Stack never recommends it

#### Scenario: Fix guidance names Go commands

- **WHEN** a member opens a Go package change's Fix Prompt
- **THEN** it names `go get` for the module and version, `go mod tidy`, the build and test commands and the cited
  file and line

### Requirement: The Go module proxy fails without ending the report

Go module proxy reads SHALL retry transient failures under the same rules as registry reads. A proxy that stays
unavailable SHALL leave a recorded coverage gap for each module, and the Inspection SHALL report everything else.

#### Scenario: A lookup recovers

- **WHEN** the proxy fails once and then responds
- **THEN** the module's package changes appear with no coverage gap

#### Scenario: The proxy remains unavailable

- **WHEN** every proxy read fails after its retries
- **THEN** each Go module has a coverage gap with a safe reason
- **AND** the report still holds the npm package changes and every other verified result

#### Scenario: The proxy does not know a module

- **WHEN** the proxy responds that a module does not exist
- **THEN** the module has a coverage gap and no retry

### Requirement: A private repository sends only proven public module names

For a private repository, Tech Stack SHALL look a Go module up only with independent evidence that the module is
public. A public repository has no such limit.

#### Scenario: A public GitHub module

- **WHEN** a private repository requires a `github.com` module whose repository GitHub reports public
- **THEN** Tech Stack looks the module up

#### Scenario: A module with no proof

- **WHEN** a private repository requires a module on another host with no evidence that it is public
- **THEN** Tech Stack skips the lookup and records the reason

#### Scenario: A public repository

- **WHEN** a public repository requires any module
- **THEN** Tech Stack looks the module up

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
