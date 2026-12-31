# model-routing Specification

## Purpose
Keep each CarlNotes workload on a verified model that meets its quality, safety and cost requirements as providers change.

## Requirements

### Requirement: Each workload has a verified route

A production workload SHALL use the simplest route that meets its measured quality, reliability, capability and payer requirements. A model change SHALL identify every affected workload, compare each with its incumbent and leave unrelated routes alone.

#### Scenario: A new model competes outside scoring

- **WHEN** comparing an alternative to the incumbent on three repeats
- **THEN** require all gates, no added critical failure, an original-case rate at least as high and an improvement in mean quality, cost or time

#### Scenario: A shared model improves only one task

- **WHEN** an alternative improves scoring but fails an unchanged writing or moderation gate
- **THEN** the failing workload retains its previous route and the measured change is confined to the eligible task
- **AND** the comparison identifies both deployments, serving modes, prices and reasons for each choice

#### Scenario: The provider ignores a requested control

- **WHEN** the requested model, tier, limit or reasoning setting cannot be verified through the deployed transport
- **THEN** the comparison marks that setting unverified and cannot use its purported effect to select a route

#### Scenario: A route changes near a protected workload

- **WHEN** a shared text or chat deployment changes
- **THEN** Inspection models including GLM 5.3, Inspection conversation behavior, Security chat, customer providers and media generation remain unchanged
- **AND** embeddings retain the same model, query convention, normalized 1,024 dimensions and vector identity

### Requirement: Prices follow the model that served the call

The system SHALL distinguish estimates from measured spend, use the correct payer and price each billed attempt once at its served deployment and tier. It SHALL distinguish uncached input, cached tokens and output, including billable reasoning exactly once. A missing receipt SHALL remain visible as unresolved. A route change SHALL preserve existing spending limits.

#### Scenario: A response fails validation after a retry

- **WHEN** a billed attempt fails and another produces a valid response
- **THEN** the cost includes both billed attempts once, even if the first produced no usable answer
- **AND** any outstanding charge remains identifiable without recording private request text

#### Scenario: A new price changes expected capacity

- **WHEN** the selected model would exhaust a Scan, daily allowance or monthly budget early
- **THEN** the report identifies the lost work and required headroom and leaves the limit unchanged without separate approval

### Requirement: Serving mode changes require measured benefit

A production route SHALL use Standard unless a matched comparison establishes a reliable latency or completion benefit from Priority within the workload's quality and cost criteria. One release SHALL cover all traffic with first-day checks and a tested rollback of models, prompts and prices.

#### Scenario: Overload subsides without a tier effect

- **WHEN** Standard and Priority share the same limits and measured differences remain inconclusive
- **THEN** the route stays on Standard and the report distinguishes capacity errors, rate limits and recovered calls

#### Scenario: A deployed route regresses

- **WHEN** the release violates safety, payer or established performance limits
- **THEN** the prior route, prices, application and prompt versions can be restored together without changing saved Findings

### Requirement: Development integrations remain usable after legacy routes retire

Unused planning, implementation and side-conversation routes SHALL be removed only after confirming that no active consumer depends on them. Unrelated development configuration and archival records SHALL survive the removal.

#### Scenario: All three aliases are unused

- **WHEN** the dependency audit finds no live use of plan-model, apply-model and aside-model
- **THEN** the proxy and OpenCode omit those models, their obsolete provider, default and overrides
- **AND** MCP integrations, schema, hooks, active app routes and archived history remain intact

#### Scenario: An active dependency is found

- **WHEN** a dependency still requires a legacy route
- **THEN** removal waits for a verified replacement and the dependency is recorded
