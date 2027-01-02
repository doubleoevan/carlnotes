# Spec Delta

## ADDED Requirements

### Requirement: A running read keeps its model

An Inspection SHALL end on the model that it started with, also after a save during the read, a restart or a resume, as
long as its key still works. A complete result SHALL become the baseline of the next read, whatever model was saved
meanwhile. The next read SHALL use the model that was saved last. Security SHALL stay on Opus.

#### Scenario: A save during a read

- **WHEN** an owner saves Fable while a full read runs on Opus
- **THEN** the read ends on Opus and stores the baseline
- **AND** the next read is incremental on Fable when an incremental read would come next

#### Scenario: A paused read resumes

- **WHEN** a read pauses, the owner saves another model and the read resumes
- **THEN** it goes on with the model that it started with, and the save changes only the read after it

#### Scenario: An own key's model changes during a read

- **WHEN** a customer selects another model on the same connection while a read runs
- **THEN** the read ends on the model that it started with, and the next read uses the new one

#### Scenario: The key itself is replaced during a read

- **WHEN** a customer connects another provider or key while a read runs, so that the old key is gone
- **THEN** the read ends as it does today when its key is lost, its baseline stays, and the next read is incremental on
  the new model when an incremental read would come next

#### Scenario: Security

- **WHEN** any client tries to save another model than Opus on a Security Topic
- **THEN** the save is refused as before

## MODIFIED Requirements

### Requirement: The AI model select offers released readers in one order

Web and mobile SHALL use the existing AI model select for Performance, Quality and Tech Stack in New inspection, Edit
inspection and the Inspect window. Offer only released platform models in the order below. The API SHALL enforce the
same availability. Preserve the existing customer credential options.

#### Scenario: An owner compares the released models

- **WHEN** an owner compares models on either client for each of the three kinds
- **THEN** show Claude Opus 5.6, Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol in that order
- **AND** start on the server default for a new Inspection and the saved value in Edit inspection and reprice the
  selection immediately

#### Scenario: A candidate has no passing result

- **WHEN** a new provider’s candidate fails, lacks a key, reaches the spending cap or has incomplete evidence
- **THEN** omit it from the choices, direct requests and fallbacks and keep the relative order of the remaining models
- **AND** keep GPT-6.2 Astra when a replacement misses a planted issue, makes a wrong finding or gives a broken fix

#### Scenario: An owner edits a platform reader
- **WHEN** the owner opens Edit inspection from either page on web or mobile
- **THEN** show the same select directly below the estimate with the same spacing, options and labels as New inspection,
  including a repository with no workspaces
- **AND** keep Security on Claude Opus alone and hide the select when a customer connection supplies the model

#### Scenario: A caller attempts a restricted save
- **WHEN** a non-owner, a customer using their own key, or a caller requesting an unavailable model submits a model
  change
- **THEN** refuse the write and preserve the saved model and paths
- **AND** a non-owner's choice in the Inspect window counts for the Inspection that they start and saves nothing

#### Scenario: An existing Inspection changes model
- **WHEN** the owner saves any allowed model and reloads the form
- **THEN** show that model and its estimate, keep findings, history, schedule and pause state and start no Inspection
- **AND** keep an active read on its pinned model through retries and completion
