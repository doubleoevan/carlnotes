# Spec Delta

## MODIFIED Requirements

### Requirement: The LiteLLM service alone holds the code inspection key

The proxy alone SHALL hold platform inference credentials. Use INSPECTION_ANTHROPIC_API_KEY and INSPECTION_OPENAI_API_KEY for Claude and GPT. Reuse GEMINI_API_KEY and FIREWORKS_API_KEY for Gemini and GLM. Grok requires INSPECTION_XAI_API_KEY. List the settings in the environment example and document local, CI and production provisioning.

#### Scenario: The local proxy has the key

- **WHEN** local development or CI starts the proxy
- **THEN** the proxy receives the configured provider keys through Compose, including the dedicated xAI setting for Grok
- **AND** the deployment guide maps the same settings to the production LiteLLM service

#### Scenario: The worker runs without the key

- **WHEN** the app and worker start without platform provider keys
- **THEN** each can still call an eligible model through its proxy alias without reading the underlying provider secret

### Requirement: Every inspection alias bills the code inspection key with no fallback key

Every platform Inspection alias SHALL use its designated provider key. Keep the legacy Anthropic setting only as a startup compatibility mapping. Never retry a rejected credential with another account or a general provider key.

#### Scenario: The proxy has no key to fall back to

- **WHEN** the local or production proxy starts
- **THEN** clear general Anthropic credentials and the general OpenAI credential after isolating moderation
- **AND** no Inspection may use those general credentials

#### Scenario: A missing key fails the call by name

- **WHEN** an Inspection route has no configured key
- **THEN** the operator error names the required setting without its value, including INSPECTION_XAI_API_KEY for either Grok
- **AND** make no request to a different provider

#### Scenario: A rejected key fails the call by name

- **WHEN** a provider rejects a platform credential
- **THEN** identify its setting safely and bill no alternative account

## REMOVED Requirements

### Requirement: Each inspection alias sets its reasoning effort in the proxy's config

**Reason**: The existing rule assumes an Anthropic effort field for all providers and names a superseded script fallback.

**Migration**: Use “The proxy applies effort by role and provider” for all existing and new routes.

## ADDED Requirements

### Requirement: The proxy applies effort by role and provider

The proxy SHALL set each route’s reasoning effort. Use high for full reads and scripts, xhigh for incremental reads and verification, and high where xhigh is unsupported. Keep titles at low where supported. GLM uses high. Preserve the 64,000 output token request for inspection aliases. The caller SHALL leave effort to the alias.

#### Scenario: The full read runs at high with room to think

- **WHEN** an Inspection's finding pass calls `health-inspection-performance-full`
- **THEN** Anthropic receives `output_config.effort` of `high` and a `max_tokens` of 64,000

#### Scenario: The architecture read runs at xhigh

- **WHEN** an Inspection's architecture read calls `health-inspection-performance`
- **THEN** Anthropic receives `output_config.effort` of `xhigh` and a `max_tokens` of 64,000

#### Scenario: A call with an output format keeps the alias's effort

- **WHEN** a recheck calls `health-inspection-performance` with its output format
- **THEN** Anthropic receives an `output_config` that holds both the format and the effort `xhigh`

#### Scenario: The script runs at high and falls back to Claude Opus 5.6

- **GIVEN** an explicit Fable default and a script call to `code-inspection-model` that Claude Fable 5.2 fails after its retries
- **WHEN** the recording workflow requests the named alternate
- **THEN** `code-inspection-model-fallback` serves it on Claude Opus 5.6 at `high`

#### Scenario: No inspection call sends an effort

- **WHEN** an inspection or a script call is sent
- **THEN** it holds no reasoning effort and no provider option that sets one

#### Scenario: Effort matches the chosen deployment

- **WHEN** the proxy serves Astra, Gemini, Grok or GLM through its role aliases
- **THEN** preserve the requested schema and tools alongside the model’s supported effort
- **AND** use high for Gemini and GLM in roles that use xhigh on Astra and Grok
