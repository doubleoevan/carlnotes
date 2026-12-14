## REMOVED Requirements

### Requirement: The script is written from the verified Inspection Findings and the architecture read

**Reason**: The requirement said every kind's platform-funded script runs on `code-inspection-model`, which contradicts
Security's Claude Opus rule, while the code wrote each script on the model the Topic chose. A script reads only stored
data, so its model can stay fixed for each kind.

**Migration**: The requirement "A platform-paid script is written by the kind's default model" replaces it, with the
same inputs and prompts.

## ADDED Requirements

### Requirement: A platform-paid script is written by the kind's default model

An inspection podcast episode's outline and chapter calls SHALL read the verified Inspection Findings, the architecture
read, the field notes, and the Takeaways from the repository Journal that the reader may see through the
`inspection-podcast-episode-*` prompts. On an Inspection that CarlNotes pays for, they SHALL run on the kind's default
model, whatever model the Topic chose, and each call's spend row SHALL hold that model's prices.

#### Scenario: A Performance inspection's script is written on code-inspection-model

- **GIVEN** a Performance Inspection that CarlNotes pays for, whose Topic chose GPT-6.2 Astra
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

### Requirement: An own key writes the script on the customer's model

On an owner's own model key, an inspection podcast episode's script calls SHALL run on the customer's provider and
model, SHALL stay recorded against their Inspection at the grant's rates, and SHALL cost the platform nothing.

#### Scenario: An own key writes the script on the customer's model

- **GIVEN** a Quality Inspection on an owner's OpenAI key whose grant names GPT-6.2 Astra
- **WHEN** a chapter of its podcast episode is written
- **THEN** the call goes to the owner's OpenAI provider on GPT-6.2 Astra, never to the proxy's aliases
- **AND** its spend row holds the grant's rates, and the platform charges nothing for it

### Requirement: The default estimate prices the script at the model that writes it

An inspection kind's default estimate SHALL hold its podcast episode script's share at the price of the kind's
default model, against Claude Fable 5.2's price: 880 cents for Performance, Quality, and Security, and 30 cents for
Tech Stack. The model the Topic chose SHALL never scale the script's share.

#### Scenario: The chosen model does not scale the script

- **WHEN** an owner chooses GPT-6.2 Sol for a Performance Inspection of 1,000,000 bytes
- **THEN** the estimate is 1,200 cents: the 900 fixed cents with Claude Fable 5.2's script, and the megabyte at a
  quarter of Claude Fable 5.2's price

#### Scenario: Security's script is priced at Claude Opus

- **WHEN** a Security Inspection of 1,000,000 bytes is estimated
- **THEN** the estimate is 1,060 cents: 20 fixed cents, the 880 cent script at half, and the megabyte at half

#### Scenario: Tech Stack's script keeps Claude Fable 5.2's price

- **WHEN** an owner chooses GPT-6.2 Sol for a Tech Stack Inspection
- **THEN** the estimate is 623 cents: 500, a quarter of the 370 cent allowance, and the 30 cent script
