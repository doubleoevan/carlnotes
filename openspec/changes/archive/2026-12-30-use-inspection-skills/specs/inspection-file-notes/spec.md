# Spec Delta

## ADDED Requirements

### Requirement: Skill changes preserve the discovery read
The system SHALL keep entry data, package bindings added for Skills, review history and publication identity out of file discovery, local hints and the identity of a reusable note. Deliver matching entries only to analysis. A package name in note prose needs independent confirmation.

#### Scenario: A new entry for an unchanged file
- **WHEN** a new entry is published between two eligible Inspections with identical file inputs
- **THEN** preserve the discovery prompt, hints, digest and cached note, pay for no new discovery and schedule the new entry for analysis

#### Scenario: Partial discovery
- **WHEN** a package use has no usable note or the note names a different package
- **THEN** use the source reader's verified binding, preserve the existing fallback and create no synthetic note or lead
