# Spec Delta

## ADDED Requirements

### Requirement: A component use belongs to its npm workspace

Tech Stack SHALL use the existing npm manifest, lockfile, registry and release evidence rules for components.
It SHALL join a script or template use to a dependency only by verified metadata or an unambiguous binding in
the owning workspace. Each use SHALL identify the original component path and line. A similar name SHALL
never establish package identity.

#### Scenario: A renamed import in a template

- **WHEN** a Vue tag renders a renamed npm import and a Svelte event calls an imported method
- **THEN** each use identifies the owning direct dependency, the supported installed version evidence, the
  original import and the actual tag or event line
- **AND** a re-export through a selected local index preserves that identity

#### Scenario: Two workspaces and a local override

- **WHEN** two packages use different versions, a local component hides an import or an alias points to a
  workspace package
- **THEN** each verified use belongs only to its own package and version
- **AND** an ambiguous name, local implementation or unresolved component supplies no public package use

#### Scenario: Component package evidence reaches the report

- **WHEN** a release and a verified component use justify an adoption or replacement
- **THEN** the finding includes a Fix Prompt with the package, version evidence, relevant release, original
  source site, change and checks the owner can run
- **AND** package changes to review keep their existing presentation and available Fix Prompts
- **AND** the Inspection neither edits dependencies nor verifies a patch

### Requirement: Component dependency checks protect private projects and continue through outages

A private repository SHALL disclose a dependency name only after the existing npm public-package check passes.
Registry and release lookups SHALL never send repository credentials or private registry addresses.
A failed package lookup SHALL preserve every other result and state the reason for incomplete coverage.

#### Scenario: The public status is unknown

- **WHEN** only the repository's import, package name, default registry URL or asserted registry suggests a public package
- **THEN** make no revealing request, including probes, replacement searches, release requests and redirects
- **AND** keep a safe coverage reason without disclosing private configuration

#### Scenario: A verified public package

- **WHEN** independent evidence establishes the public identity and the call site is verified
- **THEN** use only the permitted public endpoints and safe release links under the existing npm rules

#### Scenario: One registry stays unavailable

- **WHEN** a permitted npm request exhausts retries and recovery
- **THEN** publish the report with its coverage gap, other verified packages, findings and Fix Prompts
- **AND** a missing release or use never becomes a guessed recommendation
