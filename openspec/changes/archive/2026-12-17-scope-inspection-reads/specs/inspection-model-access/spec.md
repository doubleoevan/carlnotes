# Spec Delta

## MODIFIED Requirements

### Requirement: An OpenAI model's default estimate prices the bytes past 272K tokens at its long-context ratio

The system SHALL apply short-context input rates up to 1,088,000 bytes per estimated session and the long-context rate above that threshold, corresponding to 272,000 prompt tokens. Use a long-context ratio of 2 for GPT-6.2 Astra and 0.5 for GPT-6.2 Sol against Fable. Claude retains its short-context ratio. Preserve separate script and fixed costs.

#### Scenario: A large read's estimate prices its long context

- **GIVEN** a first Performance projection of 2,000,000 bytes with no individual session sizes available
- **WHEN** an owner chooses GPT-6.2 Astra
- **THEN** the estimate is 2,018 cents with 1,065 fixed cents, 1,088,000 bytes at 327 cents per MB and 912,000 bytes at twice that rate
- **AND** the same projection on Claude Fable 5.2 costs 1,719 cents

#### Scenario: The configuration and the estimate share the threshold

- **WHEN** a route on an `openai/` inspection model lacks a long-context price, or names a threshold other than 272K
- **THEN** the configuration test fails

#### Scenario: Several short sessions

- **WHEN** two separately priced Astra sessions each have 800,000 bytes of input
- **THEN** price both at the short-context ratio without charging long-context rates on their sum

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
- **THEN** end the finding pass promptly, finish independent report work and publish available evidence without another paid probe or waiting for the next timer

#### Scenario: Budget exhaustion

- **WHEN** the pass reaches its Budget while handling a transient failure
- **THEN** end at Budget without starting or extending an outage wait

#### Scenario: Permanent rejection

- **WHEN** a request fails validation or authorization
- **THEN** do not apply transient retries or enter a provider outage timer for that rejection

## ADDED Requirements

### Requirement: One evaluated default applies to Performance, Quality and Tech Stack

Performance, Quality and Tech Stack SHALL default to Claude Opus (`anthropicStandard`) in both modes only if both matched Opus runs independently retain 39/39 planted issues and 97/97 labels at finding prompt version 19 with all integrity checks passing. Otherwise keep Claude Fable (`anthropicPremium`) for all three. Preserve Fable in the picker, later explicit choices, title routes, connected providers and Security’s Opus restriction.

#### Scenario: Opus retains all detections and labels

- **WHEN** both full and incremental comparisons pass the Opus gate
- **THEN** web and mobile preselect Opus for new Performance, Quality and Tech Stack Topics and the API resolves omitted choices to Opus
- **AND** preview, creation, automatic starts and actual model routing agree with the resolved choice

#### Scenario: Opus misses any label or issue

- **WHEN** either Opus mode scores 38 of 39 planted issues, 96 of 97 graded labels or has an invalid run
- **THEN** all three kinds continue to default to Fable in both modes even if Opus costs less or passes a lower historical threshold

#### Scenario: Fable remains available

- **WHEN** the default is Opus and the owner selects Fable after migration
- **THEN** retain Fable in the picker, estimate and finding pass without converting the saved selection
- **AND** returning from Security preserves the owner’s explicit selection

#### Scenario: Changing the default affects pricing

- **WHEN** a source inspection has no saved model
- **THEN** price the variable work using the kind’s resolved default and the script using its own serving model
- **AND** preserve the platform minimum, non-model costs and protected finishing funds

#### Scenario: Existing platform Topics migrate once

- **WHEN** Opus wins both modes
- **THEN** move existing platform-funded Performance, Quality and Tech Stack Topics on Fable to Opus exactly once and require one new full baseline
- **AND** leave connected providers, other models and active execution pins alone

#### Scenario: Title routing survives a switch

- **WHEN** an eligible kind changes reader from Fable to Opus in either mode
- **THEN** the finding-title calls keep their existing route and price, and Security continues to use its restricted title route

#### Scenario: Tech Stack uses the evaluated default

- **WHEN** no model is specified for a full or incremental Tech Stack read
- **THEN** bind package ranking and architecture to the winning model and price their work independently of the script
- **AND** account for the minimum once without multiplying the local package scan by a source-file rate
