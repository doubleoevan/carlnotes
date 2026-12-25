# Spec Delta

## MODIFIED Requirements

### Requirement: The migration seeds three Fix Prompt Model Recommendations for large fixes

The complete migration sequence for `fix_prompt_model_recommendations` SHALL leave these three rows once, each of the inspection
kind `performance`, the case `default`, and the fix effort `large`, in this order. A later deploy SHALL never overwrite
an admin's edit.

| Position | Coding agent | Model name | Effort name | Note |
|---|---|---|---|---|
| 0 | Claude Code | Fable 5.2 | high | null |
| 1 | Codex | GPT-6.2 Astra | high | null |
| 2 | Claude Code | Opus 5.5 | high | without Fable access |

#### Scenario: The table holds the large rows after the migration

- **WHEN** the migration runs against a database without the table
- **THEN** the table's `large` rows are exactly those three, with Claude Code and Fable 5.2 at position 0

#### Scenario: A later deploy keeps an admin's edit

- **GIVEN** an admin who changed the Codex row's `model_name`
- **WHEN** the next release deploys
- **THEN** the row still holds the admin's value

#### Scenario: An installation already has recommendations

- **WHEN** a stored Codex recommendation still names GPT-6.2 Astra
- **THEN** retain its model name and leave all recommendations unchanged
- **AND** preserve ordering, notes, efforts, other names, Security restrictions and admin edits

#### Scenario: An admin has customized a recommendation

- **WHEN** the editor, note or model identifies a custom choice
- **THEN** preserve that row, its effort and its order

## ADDED Requirements

### Requirement: Only new Inspection Topics take the new default

The default for a new Inspection Repository SHALL be Claude Opus 5.6 once both modes qualify. A change of default SHALL leave every existing Topic’s selection and baseline intact.

#### Scenario: The upgrade sees mixed payers

- **WHEN** the migration runs
- **THEN** change only the column default and add a nullable field for the platform model saved at the start of an Inspection
- **AND** preserve existing platform and customer rows, Security, user settings and Fix Prompt recommendations

#### Scenario: The owner changes models after a preview

- **WHEN** a start sees a different model from the one used for the quote
- **THEN** require another preview and reserve no funds

#### Scenario: An Inspection is underway

- **WHEN** a Topic’s current choice differs from the model saved at the start of an Inspection
- **THEN** keep the original model for that Inspection and do not replace the next reader’s baseline with an incompatible one

#### Scenario: A later choice survives another deployment

- **WHEN** the owner explicitly chooses Fable and the deployment runs again
- **THEN** the saved Fable selection remains
