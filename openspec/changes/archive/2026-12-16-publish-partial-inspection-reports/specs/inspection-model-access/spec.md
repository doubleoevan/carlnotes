# Spec Delta

## ADDED Requirements

### Requirement: Repeated model failures pause spending

Across all kinds, three consecutive logical steps exhausting transient model retries SHALL pause all new paid work for that Inspection. Include provider and LiteLLM outages and owner-key throttling. Save progress and wait using durable workflow timers with backoff for at most one hour. Release activity capacity during waits. Prefer free health checks. When unavailable, resume the next real step as the probe after each wait. A successful step resets the streak.

#### Scenario: No free check

- **WHEN** the route lacks a free health check
- **THEN** resume one pending step after each wait, with no charge on confirmed failure
- **AND** commit a success once, resume other work and issue no synthetic request

#### Scenario: A provider recovers after ten minutes

- **WHEN** a ten-minute outage spans multiple exhausted steps
- **THEN** make no paid calls while waiting, recover the checkpoint and stored reports and finish outstanding work once
- **AND** clear any resolved gaps and preserve the original payer and Budget

#### Scenario: An outage persists

- **WHEN** the provider remains down at the one-hour deadline
- **THEN** publish the available report as partial with the outage reason, including a paid read with zero verified issues
- **AND** skip further billable calls and retain any outstanding settlement obligation

#### Scenario: A worker restarts while paused

- **WHEN** the worker restarts after 40 minutes of an outage
- **THEN** the same deadline applies and no second wait or charge starts

#### Scenario: An owner stops the wait

- **WHEN** a stop arrives during an outage
- **THEN** finalize the work available without waiting for the next probe

#### Scenario: Budget exhaustion

- **WHEN** the pass reaches its Budget while handling a transient failure
- **THEN** end at Budget without starting or extending an outage wait

#### Scenario: Permanent rejection

- **WHEN** a request fails validation or authorization
- **THEN** do not apply transient retries or enter a provider outage timer for that rejection

## MODIFIED Requirements

### Requirement: Every role respects the payer

Every inspection SHALL identify payer, provider, model and credential version. The system SHALL route customer calls through LiteLLM using that account’s credentials per request. Use high for full reads and scripts, xhigh for incremental, accuracy, rechecks and fix guidance. Only unsupported xhigh falls back to high. Owners cannot set effort.

#### Scenario: Provider matrix

- **WHEN** an inspection exercises each role, auxiliary call, batch and retry for each provider
- **THEN** use only that customer’s account and tested model, with the required effort

#### Scenario: Simultaneous accounts

- **WHEN** two tenants request the same model at once
- **THEN** isolate billing, credentials, caches and results

#### Scenario: Failed key

- **WHEN** a provider reports revocation, credit exhaustion or disabled access
- **THEN** preserve progress, send the safe access notice once, publish available or paid work and allow further calls only with restored access on the authorized payer

#### Scenario: Transient rate limiting

- **WHEN** the owner’s key is temporarily rate limited
- **THEN** apply bounded retries and the timed outage policy without switching credentials or payer

### Requirement: Own keys serve Security on Anthropic, Bedrock and Vertex

A customer-paid Security inspection SHALL use the owner's selected model when it is an allowed Opus model, otherwise
the account's recommended reachable Opus model with passing Security evidence. The preview SHALL name the model. An
OpenAI connection, or an account with no such model, SHALL refuse Security with no platform fallback.

#### Scenario: An OpenAI connection

- **WHEN** an owner paying with an OpenAI key previews Security
- **THEN** refuse with “Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account.”

#### Scenario: A Fable selection on Bedrock

- **WHEN** the owner selected Fable on Bedrock and the account reaches Opus with passing Security evidence
- **THEN** the preview names Opus on that account and every Security call uses it

#### Scenario: Access lost mid-schedule

- **WHEN** a running Security inspection's own key no longer reaches its pinned Opus model
- **THEN** stop paid calls, email the reason once, retain any report due and never substitute a platform model

#### Scenario: A scheduled start without an allowed model

- **WHEN** a scheduled Security start finds no allowed model on the owner's account
- **THEN** no run starts and no platform model runs, and the next scheduled read tries again
