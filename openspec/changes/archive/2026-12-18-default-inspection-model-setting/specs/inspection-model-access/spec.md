## MODIFIED Requirements

### Requirement: One evaluated default applies to Performance, Quality and Tech Stack

Performance, Quality and Tech Stack SHALL default to Claude Opus (`anthropicStandard`) in both modes only if both
matched Opus runs independently retain 39/39 planted issues and 97/97 labels at finding prompt version 19 with all
integrity checks passing. Otherwise keep Claude Fable (`anthropicPremium`) for all three. A server whose
`DEFAULT_INSPECTION_MODEL` setting names an inspection model SHALL use that model as the default of all three kinds
instead. Production leaves the setting unset, and development sets `anthropicStandard`. Preserve Fable in the picker,
later explicit choices, title routes, connected providers and Security’s Opus restriction.

#### Scenario: Opus retains all detections and labels

- **WHEN** both full and incremental comparisons pass the Opus gate
- **THEN** web and mobile preselect Opus for new Performance, Quality and Tech Stack Topics and the API resolves omitted
  choices to Opus
- **AND** preview, creation, automatic starts and actual model routing agree with the resolved choice

#### Scenario: Opus misses any label or issue

- **WHEN** either Opus mode scores 38 of 39 planted issues, 96 of 97 graded labels or has an invalid run
- **THEN** all three kinds continue to default to Fable in both modes even if Opus costs less or passes a lower
  historical threshold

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
- **THEN** move existing platform-funded Performance, Quality and Tech Stack Topics on Fable to Opus exactly once and
  require one new full baseline
- **AND** leave connected providers, other models and active execution pins alone

#### Scenario: Title routing survives a switch

- **WHEN** an eligible kind changes reader from Fable to Opus in either mode
- **THEN** the finding-title calls keep their existing route and price, and Security continues to use its restricted
  title route

#### Scenario: Tech Stack uses the evaluated default

- **WHEN** no model is specified for a full or incremental Tech Stack read
- **THEN** bind package ranking and architecture to the winning model and price their work independently of the script
- **AND** account for the minimum once without multiplying the local package scan by a source-file rate

#### Scenario: A server setting names the default

- **GIVEN** a server whose `DEFAULT_INSPECTION_MODEL` is `anthropicStandard`
- **WHEN** a Performance, Quality or Tech Stack Topic has no saved model
- **THEN** the preview, the creation, the estimates, the worker's model calls and the podcast episode script resolve to
  Claude Opus
- **AND** the preview, the workspace picker's read and a platform short refusal name the default, so web and mobile
  preselect it and estimate a pick as the server does

#### Scenario: An explicit Fable choice still reads on Fable

- **GIVEN** a server whose `DEFAULT_INSPECTION_MODEL` is `anthropicStandard`
- **WHEN** an owner saves Fable for a Topic, or an eval names Fable
- **THEN** its reads run on Fable, and its podcast episode script follows the server's default

#### Scenario: An unset setting keeps the evaluated default

- **WHEN** `DEFAULT_INSPECTION_MODEL` is unset or empty
- **THEN** Performance, Quality and Tech Stack default to the evaluated default model

#### Scenario: A setting that names no inspection model fails

- **WHEN** `DEFAULT_INSPECTION_MODEL` names something other than an inspection model
- **THEN** the api's preview and creation and the worker's activity throw an error that names the setting
