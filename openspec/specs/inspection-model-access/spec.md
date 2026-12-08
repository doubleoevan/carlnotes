# inspection-model-access Specification

## Purpose
Let enterprise owners use a tested provider account with verifiable routing, explicit costs and recoverable failures.

## Requirements

### Requirement: Only an owner can manage provider access

The billing owner SHALL connect, change, rotate or remove Anthropic or OpenAI API keys, Bedrock roles or access keys, or Vertex service accounts. Connect SHALL test credentials with minimal synthetic calls per role before saving. Credentials SHALL never be returned, logged or passed to model text, clients, sandbox or workflow history.

#### Scenario: Provider verification matrix

- **WHEN** each of the four providers connects with valid and invalid credentials
- **THEN** show the verified account’s reachable models after one probe per role and persist no failed credential

#### Scenario: Member attempt

- **WHEN** a non-owner requests a credential or changes a model or spend limit
- **THEN** deny the operation without exposing values

#### Scenario: Audit

- **WHEN** the owner changes access or selection
- **THEN** record actor, time, action, provider and model references without secret material

### Requirement: Selection requires both access and evidence

Each built kind SHALL default to the recommended reachable model with a current passing evaluation for that provider and version. Present untested reachable models disabled as “Not tested yet”. Reject arbitrary IDs and unsupported high effort. Recheck capability and reachability after changes.

#### Scenario: No passing option

- **WHEN** OpenAI connects but no candidate passed
- **THEN** keep the connection inactive for execution and show disabled models

#### Scenario: A model disappears

- **WHEN** a provider removes an enabled version
- **THEN** flag it, block new calls and preserve its history without silent substitution

### Requirement: Every role respects the payer

Every inspection SHALL identify payer, provider, model and credential version. The system SHALL route customer calls through LiteLLM using that account’s credentials per request. Use high for full reads and scripts, xhigh for incremental, accuracy, rechecks and fix guidance. Only unsupported xhigh falls back to high. Owners cannot set effort.

#### Scenario: Provider matrix

- **WHEN** an inspection exercises each role, auxiliary call, batch and retry for each provider
- **THEN** use only that customer’s account and tested model, with the required effort

#### Scenario: Simultaneous accounts

- **WHEN** two tenants request the same model at once
- **THEN** isolate billing, credentials, caches and results

#### Scenario: Failed key

- **WHEN** a provider reports revocation, credit exhaustion, a rate limit or disabled access
- **THEN** checkpoint, email a safe reason once and resume unfinished items only when customer access works again, without platform fallback

### Requirement: Spend stays with the responsible payer

Owners SHALL see estimated and actual model cost and set a monthly customer model limit. The system SHALL pause dispatch before exceeding the limit and keep sandbox, speech and film spend on the platform budget.

#### Scenario: Competing starts

- **WHEN** two pending inspections together exceed the available model allowance
- **THEN** reserve atomically and pause the one that cannot fit

#### Scenario: Plan switch

- **WHEN** an owner changes payer with unfinished work
- **THEN** retain all content and require confirmation of the new estimate before changing the payer
