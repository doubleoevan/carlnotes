## ADDED Requirements

### Requirement: Admins can reconcile every inspection call

Inspections SHALL show one record per actual model attempt, including failures, retries, auxiliary roles and batch items. Show identity, role, payer, duration, input, cache-read, cache-write and output tokens, cache lifetime, spend, tool names and result sizes. Never store payloads in these records.

#### Scenario: Complete fixture

- **WHEN** a fixture makes multiple tool calls, retries once and replays a checkpoint
- **THEN** match every provider receipt and tool result to the right attempt exactly once and reconcile totals

#### Scenario: Missing usage

- **WHEN** the provider times out without a final receipt
- **THEN** show unresolved cost separately and reconcile later without recording a false zero

### Requirement: Admin controls share provider discovery

Every model and reasoning effort select SHALL use the platform credential inventory and verified capabilities. Cache by provider, region and credential context. Refresh daily and via Refresh. Persist missing selections as flagged history. Preserve manual fix size independently.

#### Scenario: Inventory changes

- **WHEN** a refresh no longer lists a saved model
- **THEN** flag that row without deleting it or silently selecting another

#### Scenario: Provider omits effort

- **WHEN** model metadata lacks thinking settings
- **THEN** use only tested support and block conflicting or unverified settings

### Requirement: Recommendation rows carry tested identity

The existing recommendations editor SHALL support a provider-specific tested model, supported efforts, scope, evaluation result and version. Only passing current rows enable customer execution. Labels alone SHALL confer no execution rights. Platform aliases stay configuration-owned.

#### Scenario: New tested model

- **WHEN** an admin saves one verified recommendation with current passing evidence
- **THEN** offer it to reachable customer accounts for that kind without a deploy

#### Scenario: Label edit

- **WHEN** an admin changes only display text
- **THEN** preserve the execution identity, fixed platform aliases and free Fix Prompt reads

## MODIFIED Requirements

### Requirement: A Fix Prompt Model Recommendation is validated before it is saved

A new execution selection also requires an exact tested identity and supported effort. A save SHALL be checked against the rules of `domain-schema`: an inspection kind from `inspectionKinds`, a case the kind
defines, a fix effort from `inspectionFixEfforts`, a whole number position of 0 or more that no other row of its kind,
case, and fix effort holds, and a coding agent, a model name, and an effort name that are not empty, with an optional
note. A save that breaks a rule SHALL be rejected with a validation error, and the stored rows unchanged.

#### Scenario: A second row for the same position is rejected

- **WHEN** an admin adds a row with `performance`, `default`, `large`, position 0, and the coding agent Codex while a
  stored row holds that inspection kind, case, fix effort, and position
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: An invalid row is rejected

- **WHEN** an admin saves a row with an inspection kind outside `inspectionKinds`, a case other than `default` for
  `performance`, a fix effort outside `inspectionFixEfforts`, a position of -1 or 1.5, or an empty coding agent,
  model name, or effort name
- **THEN** the save is rejected with a validation error and the stored rows are unchanged

#### Scenario: One coding agent has two rows

- **WHEN** an admin saves a row at position 4 for Claude Code while positions 0 and 2 already name Claude Code
- **THEN** the row is saved, because a coding agent may be on more than one position

#### Scenario: A note is optional

- **WHEN** an admin saves a row with an empty note
- **THEN** the row is saved with no note

## REMOVED Requirements

### Requirement: A Fix Prompt Model Recommendation's labels are shown and never sent to a provider

**Reason**: Display labels remain separate, but verified identity fields now authorize customer routing.

**Migration**: Keep display-only recommendations and require passing evidence before enabling any execution identity.
