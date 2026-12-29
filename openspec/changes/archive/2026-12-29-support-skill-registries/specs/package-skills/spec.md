## MODIFIED Requirements

### Requirement: Each fact needs package-bound evidence

Admit only public evidence tied to the exact registry and canonical package identity by verified registry metadata. The release list, named repository’s releases, changelog and advisories, and named documentation site SHALL be the only origins. Verify the affected package and version and every redirect. Keep all ordinary Finding uses independent.

#### Scenario: A similar name

- **WHEN** a source names a sibling package in the same project, a fork or a suffix lookalike domain
- **THEN** derive no advice from it, even if it links to the right guide

#### Scenario: A shared domain

- **WHEN** a redirect leaves the verified documentation subtree or reaches an arbitrary discussion
- **THEN** exclude its text before extraction

#### Scenario: An authoritative correction

- **WHEN** a verified changelog explains two independent code changes
- **THEN** produce a distinct candidate for each applicable fact with its own citation

## ADDED Requirements

### Requirement: Use registry identity throughout

Each Skill SHALL retain registry and canonical name in Topics, entries, queues, search, API and MCP output. Its version comparisons, release checks and source links SHALL use Inspection registry logic. Go major suffixes stay part of the name.

#### Scenario: Non-npm release
- **WHEN** an eligible scoped or non-three-part release follows the checked endpoint
- **THEN** order it with the matching registry rules and recheck without changing the package identity

#### Scenario: Manual or generated advice
- **WHEN** an example proposes a language-specific operation
- **THEN** parse its language, reject unrelated code or unsupported text and execute nothing in CarlNotes

### Requirement: Discover an official upgrade guide

The app SHALL use public Topic Sources, verified package metadata and existing Inspection release readers to find package-specific migration guidance.

#### Scenario: No supplied guide
- **WHEN** a public assignment supplies a package and no guide URL
- **THEN** read eligible sources and verified guide links without trusting arbitrary redirects or sibling packages
