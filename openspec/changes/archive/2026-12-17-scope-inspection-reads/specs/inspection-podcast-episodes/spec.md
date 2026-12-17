# Spec Delta

## MODIFIED Requirements

### Requirement: A platform-paid script is written by the kind's default model

An inspection podcast episode's outline and chapter calls SHALL read the verified Inspection Findings, the architecture
read, the field notes, and the Takeaways from the repository Journal that the reader may see through the
`inspection-podcast-episode-*` prompts. On an Inspection that CarlNotes pays for, they SHALL run on the kind's default
model, whatever model the Topic chose, and each call's spend row SHALL hold that model's prices.

#### Scenario: A Performance inspection's script is written on code-inspection-model

- **GIVEN** a Performance Inspection that CarlNotes pays for, with Fable as the kind’s default and GPT-6.2 Astra chosen for the Topic
- **WHEN** the outline or a chapter of its podcast episode is written
- **THEN** the call goes through LiteLLM to `code-inspection-model`, and no script call names `score-model` or an
  OpenAI route
- **AND** its spend row holds `code-inspection-model`'s prices and the cost at them

#### Scenario: The script reads the repository Journal's Takeaways

- **GIVEN** a Topic whose repository Journal holds a Takeaway that the reader may see
- **WHEN** its Inspection's podcast episode outline is written, on the kind's default model or on an owner's own key
- **THEN** the call's prompt holds the Takeaway beside the field notes

#### Scenario: A Security inspection's script is written on Claude Opus

- **WHEN** a platform-paid Security Inspection's podcast episode is written
- **THEN** every script call names `health-inspection-standard-full`, which the proxy runs on Claude Opus

#### Scenario: Opus becomes the default for all three eligible kinds

- **WHEN** the model comparison selects Opus and a platform-funded Performance, Quality or Tech Stack Topic explicitly uses Fable for its finding pass
- **THEN** Opus writes the episode script and the script charges use the actual serving prices
- **AND** a connected provider continues using its own writer

### Requirement: The default estimate prices the script at the model that writes it

An inspection kind’s default estimate SHALL price its script separately at the kind’s default platform model rate even when the owner chooses another reader. Apply the script ratio once. Preserve customer-provider routing and use the actual serving cost for settlement. The measured size projections use a Fable reference of 880 script cents for Performance, Quality and Security and 30 cents for Tech Stack.

#### Scenario: The chosen model does not scale the script

- **WHEN** an owner chooses GPT-6.2 Sol for a first Fable-default Performance Inspection of 1,000,000 bytes
- **THEN** the estimate is 1,023 cents including 20 fixed cents, 880 script cents and a quarter of the 165 fixed and 327 variable reader cents

#### Scenario: Security's script is priced at Claude Opus

- **WHEN** a first Security Inspection of 1,000,000 bytes is estimated
- **THEN** the estimate rounds up to 876 cents including 20 fixed cents, 440 script cents and half of the 317 fixed and 514 variable reader cents

#### Scenario: Tech Stack's script keeps Claude Fable 5.2's price

- **WHEN** an owner chooses GPT-6.2 Sol for a first Tech Stack Inspection
- **THEN** the estimate rounds up to 536 cents including the 500-cent floor, one quarter of 21 reader cents and the 30-cent script

#### Scenario: The new default is used only where appropriate

- **WHEN** a calibrated script component of 880 reference cents runs on Opus at a ratio of 0.5 with a Fable reader
- **THEN** include 440 cents for the script and the full Fable rate for the scoped read

#### Scenario: A Tech Stack script follows its new default

- **WHEN** a hypothetical Opus-default Tech Stack quote has a 500-cent floor, a 21-cent reference model allowance and 30 reference script cents at half price
- **THEN** an Opus read costs an estimated 526 cents and an explicit Fable read 536 cents under these example rates
