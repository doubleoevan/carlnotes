# Spec Delta

## ADDED Requirements

### Requirement: A static candidate keeps its subject on the report card

A subject with a static candidate in the selection SHALL never be reported with the reason `noEvidence`, in any
language.

#### Scenario: A library under another name

- **WHEN** a Rust file calls a model provider's client under a renamed import and no word of the file names the
  provider
- **THEN** AI guardrails is graded or reported as `incomplete`, never as `noEvidence`
- **AND** a subject with neither a candidate nor a file stays `noEvidence`
