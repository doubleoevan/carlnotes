## MODIFIED Requirements

### Requirement: The AI model select offers released readers in one order

Web and mobile SHALL use the existing AI model select for Performance, Quality and Tech Stack. Offer only released platform models in the order below. The API SHALL enforce the same availability. Preserve the existing customer credential options.

#### Scenario: An owner compares the released models

- **WHEN** an owner compares models on either client for each of the three kinds
- **THEN** show Claude Opus 5.6, Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol in that order
- **AND** start on the server default for a new Inspection and the saved value in Edit inspection and reprice the selection immediately

#### Scenario: A candidate has no passing result

- **WHEN** a new provider’s candidate fails, lacks a key, reaches the spending cap or has incomplete evidence
- **THEN** omit it from the choices, direct requests and fallbacks and keep the relative order of the remaining models
- **AND** keep GPT-6.2 Astra when a replacement misses a planted issue, makes a wrong finding or gives a broken fix

#### Scenario: An owner edits a platform reader
- **WHEN** the owner opens Edit inspection from either page on web or mobile
- **THEN** show the same select directly below the estimate with the same spacing, options and labels as New inspection, including a repository with no workspaces
- **AND** keep Security on Claude Opus alone and hide the select when a customer connection supplies the model

#### Scenario: A caller attempts a restricted save
- **WHEN** a non-owner, a customer using their own key, or a caller requesting an unavailable model submits a model change
- **THEN** refuse the write and preserve the saved model and paths

#### Scenario: An existing Inspection changes model
- **WHEN** the owner saves any allowed model and reloads the form
- **THEN** show that model and its estimate, keep findings, history, schedule and pause state and start no Inspection
- **AND** keep an active read on its pinned model through retries and completion
