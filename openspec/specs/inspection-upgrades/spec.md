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
