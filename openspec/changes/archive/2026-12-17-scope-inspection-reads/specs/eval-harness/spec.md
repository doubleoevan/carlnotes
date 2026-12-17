# Spec Delta

## ADDED Requirements

### Requirement: Evaluation spend remains below $200

The combined cost of all evaluations, predecessor setup and calibration SHALL remain strictly below $200. Use one unmodified baseline, affected suites for narrowing, a single four-arm matrix and a single final default run. Use completed fixture results and existing complete history for calibration.

#### Scenario: A proposed call would exhaust funding

- **WHEN** its maximum charge together with outstanding and settled work reaches $200
- **THEN** withhold the call and retain actual results without accepting an incomplete gate

### Requirement: Scoped reads retain every planted issue and graded label

Scoped reads SHALL pass a release gate of 39/39 planted issues and 97/97 graded labels at Performance finding prompt version 19. Preserve the original suite checks, independent accuracy, effort, protected and excluded sites, duplicates, secret safety, completeness, incremental parity and settlement checks. The historical minimum for an individual suite cannot waive this gate.

#### Scenario: All scores reconcile

- **WHEN** the pinned evaluation completes
- **THEN** require 10 Performance core issues, 6 Model calls issues, 3 Worker deploys issues, 10 Quality issues and 10 Security issues
- **AND** require respectively 20, 12, 5, 20 and 20 passing labels plus the 20 Tech Stack labels

#### Scenario: One miss hidden by the earlier minimum

- **WHEN** the original Performance suite scores 19/20 with nine planted issues and other suites are perfect
- **THEN** fail the scoped release gate and identify the missing expected location, type and subject

### Requirement: Fable and Opus are compared on identical scoped evidence

The evaluation SHALL compare `anthropicPremium` and `anthropicStandard` on full and incremental Performance, Quality and Tech Stack reads. Pin the same target evidence, version, effort and graders. Record each suite’s scores, served model, effective mode, receipt cost and misses separately for all four runs. Keep Security on Opus in every run. Evaluate the resolved default independently.

#### Scenario: A model misses a label

- **WHEN** Opus misses one clean label even though every planted issue is found
- **THEN** retain Fable in both modes for Performance, Quality and Tech Stack and record the failed mode, suite, fixture and expected label

#### Scenario: All four runs meet every gate

- **WHEN** both models retain every expected fingerprint and label in each mode on the same policy
- **THEN** select Opus for all three eligible kinds and both modes, keep Fable selectable and verify the ordinary default result

#### Scenario: Incremental parity requires actual changed evidence

- **WHEN** the production planner selects an incremental read against a pinned compatible predecessor
- **THEN** verify fresh judgments on affected paths, retained issues and confirmed fixes against the same target labels as Full
- **AND** report baseline setup costs separately and reject a full escalation presented as incremental

#### Scenario: Package evidence changes

- **WHEN** a Tech Stack predecessor and target differ in package use and frozen upstream evidence
- **THEN** exercise the actual package refresh, ranking and architecture on the bound model and score ten planted actions and ten controls
- **AND** count those 20 labels once within 97 and keep the 39 source issues separate

#### Scenario: A comparison is invalid

- **WHEN** a pass refuses, uses an unexpected route, leaves an unresolved receipt or omits a suite
- **THEN** retain the diagnostic result and disallow it as evidence for a default switch or cost saving

### Requirement: Suite cost changes are visible by model

Evaluation results SHALL store disjoint per-suite costs under `evals/results` by model and read mode with a comparable, pinned reference. Sum actual receipt dollars once per fixture. Warn on an increase strictly above 20% using unrounded amounts. Never treat missing history as zero. A cost warning cannot change detection counts.

#### Scenario: A cost boundary

- **WHEN** a suite costing $1.00 now costs $1.20 at the same model prices
- **THEN** record the change without a warning
- **AND** warn for $1.200001 even if another suite became cheaper

#### Scenario: A reference is missing

- **WHEN** no comparable model and fixture reference exists
- **THEN** report the current cost and unavailable comparison separately from a zero-cost reference that becomes positive

#### Scenario: The aggregate is checked

- **WHEN** the results include Model calls and Worker deploys alongside the original Performance fixtures
- **THEN** their distinct costs sum to the Performance total once and bound-model results leave the default badge counts unchanged
