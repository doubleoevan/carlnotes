## ADDED Requirements

### Requirement: Use the existing flow for every unqualified model

Carl SHALL preserve the existing selection and admission checks for new and saved Topics and run shared reads only on a model qualified for both roles. Preserve provider boundaries and the Opus requirement for Security.

#### Scenario: No shared reader has passed
- **WHEN** a supported model has no passing shared-read run
- **THEN** quote and run its ordinary Inspection without changing or blocking the saved choice
