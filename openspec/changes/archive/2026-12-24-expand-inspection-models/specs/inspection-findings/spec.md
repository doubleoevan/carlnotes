# Spec Delta

## MODIFIED Requirements

### Requirement: A Performance inspection's findings are found on the performance kind's aliases

Platform calls SHALL use the aliases for the kind, role and effective model. Preserve Fable’s Performance full-read and verification routes when selected. Resolve an Opus default or explicit selection through the standard routes. Each call bills the platform inspection key at the serving alias’s price. Deployment configuration chooses the model behind each alias.

#### Scenario: The pass calls the full read alias

- **WHEN** a full Performance inspection using Fable reaches its `finding` stage
- **THEN** every model call of the finding pass SHALL name `health-inspection-performance-full` at the LiteLLM proxy
- **AND** the proxy SHALL bill the call to the platform inspection key at the alias's configured prices

#### Scenario: The architecture read and the recheck call the kind's alias

- **WHEN** a Performance inspection using Fable makes its architecture read and a recheck call
- **THEN** each SHALL reach its model through `inspectModel` with the kind `performance` and the role `inspection`
- **AND** each SHALL name `health-inspection-performance`

#### Scenario: The config chooses the model

- **GIVEN** `litellm-config.yaml` maps `health-inspection-performance-full` to a model other than Claude Fable 5.2
- **WHEN** a Performance inspection's Fable finding pass sends a turn
- **THEN** the turn still names `health-inspection-performance-full`, and the proxy sends it to the configured model

#### Scenario: Opus is selected or becomes the default

- **WHEN** a Performance or Quality full read runs on Opus
- **THEN** its finding pass uses `health-inspection-standard-full` and its architecture read uses `health-inspection-standard`
- **AND** Fable 5.2 still handles platform guidance and rechecks
- **AND** choosing Fable still routes through the kind’s original aliases

#### Scenario: The selected model serves each applicable role

- **WHEN** Performance or Quality runs incrementally or Tech Stack ranks package changes in either mode
- **THEN** use the selected model for the applicable reader and package roles
- **AND** retain the existing finding-title route for existing models, including `health-inspection-finding-titles` for both Anthropic choices

## ADDED Requirements

### Requirement: Multi-step finding passes retain tools, evidence and usage

Each platform candidate SHALL support a multi-step finding pass through the pinned proxy. The pass must preserve tool definitions, call and result identities, reasoning continuity, the role’s effort, strict schemas, prompt caching and measured usage. Retain only safe public model identifiers and the source of each identity.

#### Scenario: A reader requests more evidence

- **WHEN** a fixture uses a tool, returns its fenced result and calls another tool before reporting an issue
- **THEN** accept the next valid call, validate its arguments and final structured result and reject malformed data
- **AND** carry required reasoning state without storing raw reasoning, prompt text, private paths or provider credentials in receipts or telemetry
- **AND** show a reused prefix with cache usage, distinct input and output counts and a settled charge for each attempt

#### Scenario: The gateway returns a model identity

- **WHEN** a call names a public deployment of Gemini, Grok, GLM or Astra
- **THEN** retain the exact public model and distinguish a returned ID from a proven proxy deployment or configuration
- **AND** reject unknown account paths, private deployment names, URLs and credential-shaped values

#### Scenario: Decisions stay independent of the discovery provider

- **WHEN** a platform Performance, Quality or Tech Stack Inspection uses a non-Anthropic reader
- **THEN** that reader handles discovery, applicable architecture and package ranking, while Anthropic receives the cited evidence for Fable guidance and rechecks
- **AND** customer calls remain on their tested grant and Security stays on Opus
