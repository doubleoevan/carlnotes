# Spec Delta

## MODIFIED Requirements

### Requirement: A script call is priced at the alias that served it

When Fable is the configured platform writer and a call to `code-inspection-model` fails after its retries, the recording workflow SHALL retry it on
`code-inspection-model-fallback`, on Claude Opus 5.6. A script call's cost SHALL be priced at the prices of
the alias that the proxy names as having served it, and both aliases' prices SHALL be read before the call.

#### Scenario: A call served on the fallback is priced at the fallback's prices

- **GIVEN** a chapter call that the proxy sends to `code-inspection-model-fallback`
- **WHEN** its cost is recorded
- **THEN** it is priced at `code-inspection-model-fallback`'s prices, not `code-inspection-model`'s

#### Scenario: A fallback without prices stops the call before it starts

- **GIVEN** a Fable-default proxy that lists no prices for `code-inspection-model-fallback`
- **WHEN** a script call is about to start
- **THEN** it does not start, and the error names the alias

### Requirement: A platform-paid script is written by the kind's default model

An inspection podcast episode's outline and chapter calls SHALL read the verified Inspection Findings, the architecture
read, the field notes, and the Takeaways from the repository Journal that the reader may see through the
`inspection-podcast-episode-*` prompts. On an Inspection that CarlNotes pays for, they SHALL run on the kind's default
model, whatever model the Topic chose. With the default gate met and no override, Claude Opus 5.6 writes the script at high effort, and each call's spend row SHALL hold that model's prices.

#### Scenario: A Performance inspection's script is written on code-inspection-model

- **GIVEN** a platform Performance Inspection with an explicit Fable default override and the released Astra selected for the Topic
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
- **THEN** every script call names `health-inspection-standard-full`, which the proxy runs on Claude Opus 5.6 with existing Opus recovery

#### Scenario: Opus becomes the default for all three eligible kinds

- **WHEN** the model comparison selects Opus and a platform-funded Performance, Quality or Tech Stack Topic explicitly uses Fable for its finding pass
- **THEN** `health-inspection-standard-full` serves the outline and chapters on Opus 5.6 and the script charges use the actual serving prices
- **AND** a connected provider continues using its own writer

### Requirement: An own key writes the script on the customer's model

On an owner's own model key, an inspection podcast episode's script calls SHALL run on the customer's provider and
model, SHALL stay recorded against their Inspection at the grant's rates, and SHALL cost the platform nothing.

#### Scenario: An own key writes the script on the customer's model

- **GIVEN** a Quality Inspection on an owner's OpenAI key with a verified Astra grant
- **WHEN** a chapter of its podcast episode is written
- **THEN** the call goes to the owner's OpenAI provider on the Astra version in the customer grant, never to the proxy's aliases
- **AND** its spend row holds the grant's rates, and the platform charges nothing for it
- **AND** the default change preserves each verified customer grant, including GPT-6.2 Astra

### Requirement: The default estimate prices the script at the model that writes it

An inspection kind’s default estimate SHALL price its script separately at the kind’s default platform model rate even when the owner chooses another reader. Apply the script ratio once. Preserve customer-provider routing and use the actual serving cost for settlement. Use measured script usage separately from discovery and decision usage. The examples use the reference charges in `inspectionKinds.ts` and the measured cache mix.

#### Scenario: The chosen model does not scale the script

- **WHEN** an owner chooses GPT-6.2 Sol for a first Performance Inspection of 1,000,000 bytes
- **THEN** the estimate is 2,006 cents with a Fable writer and 1,749 cents with an Opus writer
- **AND** the script portion falls from 515 to 257.5 cents before rounding the combined estimate

#### Scenario: Security's script is priced at Claude Opus

- **WHEN** a first Security Inspection of 1,000,000 bytes is estimated
- **THEN** the estimate rounds up to 608 cents, including 4.5 cents for the script, even with a Fable override

#### Scenario: Tech Stack's script keeps Claude Fable 5.2's price

- **WHEN** an owner chooses GPT-6.2 Sol for a first Tech Stack Inspection with a Fable writer
- **THEN** include the 2-cent script in the fixed estimate and apply the 500-cent minimum once

#### Scenario: The new default is used only where appropriate

- **WHEN** a comparable platform read has identifiable Fable outline or chapter charges and Opus is the new writer
- **THEN** reprice those charges at the Opus script ratio and preserve the reader, narration and video costs

#### Scenario: A Tech Stack script follows its new default

- **WHEN** a first Opus-default Tech Stack quote has a 500-cent floor
- **THEN** include one cent for the Opus script and quote 500 cents for either an Opus or a Fable reader
