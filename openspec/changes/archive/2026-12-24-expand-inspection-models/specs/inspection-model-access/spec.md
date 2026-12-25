# Spec Delta

## MODIFIED Requirements

### Requirement: Security calls resolve only to allowed models

Every Security model call that reads code, findings or their derivatives SHALL resolve to a Claude Opus model. This
covers the full and incremental finding passes, the architecture read, accuracy checks, rechecks, ranking, titles,
field notes, fix guidance and the podcast episode script. A call that resolves to any other model SHALL fail before
sending any request body.

#### Scenario: Speech and the film

- **WHEN** a Security podcast episode's finished script is voiced and its film rendered
- **THEN** use the platform speech route and the film render, which read no code or findings, with a script that holds
  no secret values or exploit detail

#### Scenario: Each role on the platform payer

- **WHEN** a platform-paid Security inspection runs every role, retry and fallback
- **THEN** each role starts on Claude Opus 5.6 and only the existing Opus recovery policy can retry on 5.5
- **AND** no role uses Fable, Haiku, OpenAI or any newly offered provider

#### Scenario: Each role on an own key

- **WHEN** a customer-paid Security inspection runs every role on an Anthropic, Bedrock or Vertex account
- **THEN** each call uses that account's Opus model with Security evidence for that provider, context and version

#### Scenario: A misrouted call

- **WHEN** a Security call would resolve to a model outside the allowlist
- **THEN** throw before dispatch, record no model call and fail the step without platform fallback

### Requirement: The platform offers Opus alone for Security

For Security, web and mobile SHALL show only models allowed for Security. Today the sole choice is Claude Opus 5.6. Retain the restriction text. Preview and create SHALL refuse every other choice with status 400 before writing anything or dispatching a call.

#### Scenario: An owner opens the Security select

- **WHEN** the owner picks Security on either client
- **THEN** only Claude Opus 5.6 appears and is selected
- **AND** no unavailable option is listed, even as disabled

#### Scenario: A client submits another model

- **WHEN** a Security preview or create names any model outside the Security allowlist
- **THEN** return 400 without substituting Opus, saving a Topic or making a model call

#### Scenario: A request names Fable

- **WHEN** a Security preview or create names `anthropicPremium`
- **THEN** refuse it and write nothing

#### Scenario: A request names an OpenAI model

- **WHEN** a Security preview or create names `openaiPremium` or `openaiStandard`
- **THEN** refuse it and write nothing

#### Scenario: Switching back

- **WHEN** the owner picks Security and then Performance, Quality or Tech Stack in the dialog
- **THEN** the earlier eligible choice and its estimate return even after a Security preview or refusal

### Requirement: OpenAI inspection calls are charged at OpenAI's long-context prices past 272K input tokens

Every `litellm-config.yaml` route on an OpenAI inspection model SHALL name OpenAI's long-context prices: $16, $0.80,
$20, and $60 a million input, cached, cache write, and output tokens for GPT-6.2 Astra, and $4, $0.20, $5, and $15 for
GPT-6.2 Sol. A platform call whose prompt, with its cache reads and writes, passes 272,000 tokens SHALL be charged
every token at those prices in its cost, its pass's spend, and its owner's monthly spend.

#### Scenario: A route without long-context prices charges one set

- **GIVEN** a route whose model info names no long-context price
- **WHEN** a call on it of any size is recorded
- **THEN** every token is at the route's one set of prices

#### Scenario: A long call is charged at the long-context prices

- **GIVEN** a released Astra finder call with 20,000 uncached input tokens, 280,000 cache read tokens, and 2,000 output
  tokens
- **WHEN** its cost is recorded
- **THEN** it is $0.664, every token at the long-context prices, where the short-context prices would charge $0.352

#### Scenario: A call at the threshold keeps the short-context prices

- **GIVEN** a GPT-6.2 Sol finder call whose uncached input, cache reads, and cache writes add up to 272,000 tokens
- **WHEN** its cost is recorded
- **THEN** every token is at the short-context prices

#### Scenario: A Claude call has no long-context price

- **GIVEN** a Claude Fable 5.2 finder call with a 300,000 token prompt
- **WHEN** its cost is recorded
- **THEN** every token is at the route's one set of prices

### Requirement: One evaluated default applies to Performance, Quality and Tech Stack

Performance, Quality and Tech Stack SHALL default to Claude Opus 5.6 (`anthropicStandard`) in both modes only if both
matched Opus 5.6 reads with Fable 5.2 guidance and rechecks independently retain 39/39 planted issues and 97/97 labels at finding prompt version 19 with all
integrity checks passing. Otherwise keep Claude Fable (`anthropicPremium`) for all three. A server whose
`DEFAULT_INSPECTION_MODEL` setting names an eligible inspection model SHALL use that model as the default of all three kinds
instead. Use only the released platform readers for discovery. Production leaves the setting unset, and development sets `anthropicStandard`. Preserve Fable in the picker,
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

- **WHEN** the schema migration runs once
- **THEN** change the default for future inserts without updating any existing Topic, recommendation or baseline

#### Scenario: Existing Topics keep their saved models

- **WHEN** the default changes to Opus
- **THEN** use Opus only for new Topics that omit the reader choice
- **AND** preserve every saved selection, baseline, active Inspection, customer grant and historical receipt
- **AND** let scheduled and manual reads continue on the saved model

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
- **THEN** after both modes pass, Performance, Quality and Tech Stack use Claude Opus 5.6 for omitted choices and platform scripts
- **AND** the database default, preview, create, estimates, scheduled starts and both clients agree

#### Scenario: A setting that names no inspection model fails

- **WHEN** `DEFAULT_INSPECTION_MODEL` names something other than an inspection model
- **THEN** the api's preview and creation and the worker's activity throw an error that names the setting
- **AND** the same rule excludes a candidate withheld from release or requiring an explicit owner choice

## ADDED Requirements

### Requirement: The AI model select offers released readers in one order

Web and mobile SHALL use the existing AI model select for Performance, Quality and Tech Stack. Offer only released platform models in the order below. The API SHALL enforce the same availability. Preserve the existing customer credential options.

#### Scenario: An owner compares the released models

- **WHEN** an owner compares models on either client for each of the three kinds
- **THEN** show Claude Opus 5.6, Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol in that order
- **AND** apply the server default until the owner chooses a model and reprice the selection immediately

#### Scenario: A candidate has no passing result

- **WHEN** a new provider’s candidate fails, lacks a key, reaches the spending cap or has incomplete evidence
- **THEN** omit it from the choices, direct requests and fallbacks and keep the relative order of the remaining models
- **AND** keep GPT-6.2 Astra when a replacement misses a planted issue, makes a wrong finding or gives a broken fix

### Requirement: Each released reader completes all three kinds

Each candidate, including an upgrade to a released model, SHALL meet the findings eval’s own bar for Performance, Quality and Tech Stack. Every pass must finish without refusal. Each finding call must identify the chosen deployment. Keep evidence by model apart from the default result. The podcast episode’s OpenAI chapter schema SHALL require nullable optional fields and treat null as absent.

#### Scenario: The eval runs an eligible model

- **WHEN** the fixtures run for Astra 6.3, Gemini 4 Carbon, Grok 4.7, Grok 4.6 or GLM 5.3
- **THEN** check each candidate independently and reject fallback, another model, a missing identity or an incomplete pass as evidence for that reader
- **AND** keep Fable judgments separate from the chosen reader’s finding calls

#### Scenario: The podcast episode's script on an OpenAI route

- **WHEN** a chapter draft has an optional style on an OpenAI route
- **THEN** send a strict schema with all keys required and parse a null style as absent

#### Scenario: A refusal ends the pass by name

- **WHEN** a finding pass receives a refusal
- **THEN** record the refusal by name and store none of the refused text as an Inspection Finding

### Requirement: Fallback keeps the original provider

Retry and fallback SHALL preserve the provider of that role, its payer, and any customer grant. A missing alternate SHALL follow existing retry, pause, resume and gap reporting rules without a new provider. Keep Opus recovery and decision routing independent.

#### Scenario: An alternate exists

- **WHEN** a platform reader exhausts retries and a fallback is allowed
- **THEN** pair only Fable with Opus, Astra with Sol or Grok 4.7 with Grok 4.6, in either direction within an eligible pair
- **AND** name and charge the serving model and preserve completed steps

#### Scenario: No approved alternate exists

- **WHEN** the reader is Gemini, GLM or the only released Grok
- **THEN** make no alternate dispatch, including for titles or a resumed call

### Requirement: A model’s rate schedule applies to the entire request

Every released route SHALL supply four prices per applicable tier. Count uncached input, cache reads and cache writes exactly once toward the prompt threshold. Use one tier for the entire request and all spend records. Prices below are dollars per million tokens in input, cached input, cache write and output order.

#### Scenario: Both Grok fixtures cross the boundary

- **WHEN** either Grok receives 199,999 prompt tokens
- **THEN** apply $2, $0.50, $2 and $6
- **AND** at exactly 200,000 or more apply $4, $1, $4 and $12 to every token, including output

#### Scenario: A model has one price at every length

- **WHEN** Gemini or GLM accepts a request of any supported length
- **THEN** use $4, $0.20, $5 and $20 for Gemini from rollout and $1.40, $0.26, $1.40 and $4.40 for GLM

#### Scenario: A rate or boundary is missing

- **WHEN** any model route omits one component, uses the wrong boundary or has a mismatched rate
- **THEN** reject the configuration before release and never treat an absent price as zero

### Requirement: The estimate uses the reader’s observed token mix

Estimates SHALL price each projected session using measured uncached input, cache reads, writes and output. Match each model’s own boundary. Use the measured size projection when the plan lacks session sizes. Preserve separate script and fixed charges.

#### Scenario: Several short sessions

- **WHEN** two Astra sessions each have 800,000 bytes of input at four bytes per token
- **THEN** price both as short sessions, independently of the sum

#### Scenario: A large read includes cache hits

- **WHEN** a cached session reaches 200,000 prompt tokens
- **THEN** estimate Grok at its higher rates and Astra at its short rates
- **AND** for Astra and Sol use long rates only above 272,000 tokens

## REMOVED Requirements

### Requirement: An OpenAI model's default estimate prices the bytes past 272K tokens at its long-context ratio

**Reason**: Input price alone understates the cost of cached reads and cannot represent different boundaries.

**Migration**: Use “The estimate uses the reader’s observed token mix” with the model’s whole-request rate schedule.
