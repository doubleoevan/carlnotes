# Spec Delta

## MODIFIED Requirements

### Requirement: Chat on a Security Topic stays on Claude Opus

Carl's replies on Security Topics SHALL use Claude Opus in private chat, the podcast player and Topic chat rooms.
Platform-paid turns SHALL reserve and charge at the prices of `health-inspection-security-chat`. Customer-paid turns
SHALL use the owner's tested Opus grant and rates. Neither route SHALL embed the question or Inspection Findings
or request a Suggested Reply.

#### Scenario: A question on a Security Topic

- **WHEN** a member asks Carl a question on a platform-paid Security Topic
- **THEN** the reply names `health-inspection-security-chat`, its issues rank by exact terms with no embedding call,
  and the turn's cost uses Claude Opus prices

#### Scenario: No suggested reply

- **WHEN** Carl's reply on a Security Topic ends
- **THEN** write no suggested reply and make no call for one

#### Scenario: A spoken reply

- **WHEN** a member listens to Carl's reply on a Security Topic
- **THEN** voice its finished text on the platform speech route, as a Security podcast episode's script is voiced

#### Scenario: Another inspection kind

- **WHEN** a member asks Carl a question on a platform-paid Performance Topic
- **THEN** the reply runs on `chat-model` and its question and issues are embedded as before

#### Scenario: Security on an eligible customer account

- **WHEN** a member asks about a customer-paid Security Topic on Anthropic, Bedrock or Vertex
- **THEN** the turn uses the same reachable Opus model with passing Security evidence that an Inspection would use
- **AND** the platform Security alias receives no request

#### Scenario: Security has no eligible customer model

- **WHEN** the owner uses OpenAI or the connected account has no eligible Opus model
- **THEN** refuse the turn before sending any content, even if the platform offers Opus

## ADDED Requirements

### Requirement: The inspection payer determines every chat model call

For a customer-paid inspection Topic, Carl SHALL use LiteLLM with the billing owner's credentials per request and
the reachable model with current passing evidence selected for that kind. The turn SHALL keep its provider, model
and credential version across steps. This includes private, spoken, player and room turns. Room text moderation SHALL follow the Topic payer for every post. Speech, transcription and OpenAI image moderation SHALL remain on the platform.

#### Scenario: Four providers serve the owner's chosen model

- **GIVEN** a Performance, Code Quality or Tech Stack Topic on each of Anthropic, OpenAI, Bedrock and Vertex
- **WHEN** an authorized member asks by typing, speaking, using the podcast player or addressing Carl in the Topic's chat room
- **THEN** every model request for that turn except speech, transcription and image moderation goes only to that owner's tested deployment
- **AND** the member's own provider settings and the repository's visibility have no effect on routing

#### Scenario: Two owners use the same model

- **WHEN** two owners' Topics receive simultaneous questions for the same provider and model
- **THEN** each request uses its own owner's credentials and only that owner's allowance and results

#### Scenario: A grant becomes unusable

- **WHEN** the key is missing, stale or revoked, the model loses its evidence, or the payer or credential version changes during a turn
- **THEN** stop before the next dispatch without selecting another model, account or platform route
- **AND** a later turn resolves the owner's current access afresh

#### Scenario: A provider rejects the key

- **WHEN** the provider refuses a request due to a revoked key, exhausted credit, disabled access or a rate limit
- **THEN** end the turn with the existing chat failure response and make no fallback call
- **AND** no chat error starts an Inspection recovery workflow or emails an Inspection pause notice

### Requirement: Customer chat shares the owner's monthly model limit

Customer chat SHALL bill the owner's provider. Each attempt SHALL reserve its bounded cost against the same monthly
customer model limit as Inspections before dispatch. Committed spend and outstanding reservations SHALL count
together. Each attempt SHALL record its payer, provider, model, credential version, status, usage and cost when
known, without credentials, prompts or answers.

#### Scenario: An Inspection competes with chat

- **GIVEN** an owner has 80 cents available and a chat attempt and an Inspection each need 60 cents
- **WHEN** both reserve concurrently
- **THEN** only one proceeds and the other sends no model request
- **AND** the same rule applies to two concurrent chat attempts

#### Scenario: A member asks after publication

- **WHEN** the member's turn completes while no Inspection is running
- **THEN** charge the owner at the grant's rates once, preserving the past Inspection's cost and the member's chat history
- **AND** neither the member nor the owner pays a second platform generation charge

#### Scenario: A rejected or interrupted call

- **WHEN** a dispatched request fails or the stream ends early
- **THEN** retain the attempt, settle any reported usage and release the unused hold for a confirmed outcome
- **AND** an uncertain charge stays reserved until resolved, including across a UTC month boundary

#### Scenario: Usage arrives twice

- **WHEN** settlement repeats for the same provider receipt
- **THEN** the original attempt accounts for that charge exactly once
