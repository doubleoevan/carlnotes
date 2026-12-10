# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Explain incomplete package checks

The Tech Stack inspection SHALL exclude synthetic eval fixture repositories and store each observed coverage gap with the affected package or file and a safe reason. The web and mobile report SHALL show these details alongside the grade.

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
- **THEN** show the general warning without inventing reasons

#### Scenario: A library or optional workspace file cannot be read
- **WHEN** a package lookup or an optional metadata request fails temporarily
- **THEN** finish the independent checks, keep verified findings and report the gap without suppressing cancellation or loss of repository access
