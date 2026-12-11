# Spec Delta

## ADDED Requirements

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
- **THEN** each call resolves to Claude Opus 5.5, and no call names a Fable, Haiku or OpenAI route

#### Scenario: Each role on an own key

- **WHEN** a customer-paid Security inspection runs every role on an Anthropic, Bedrock or Vertex account
- **THEN** each call uses that account's Opus model with Security evidence for that provider, context and version

#### Scenario: A misrouted call

- **WHEN** a Security call would resolve to a model outside the allowlist
- **THEN** throw before dispatch, record no model call and fail the step without platform fallback

### Requirement: Chat on a Security Topic stays on Claude Opus

Carl's reply on a Security Topic SHALL run on `health-inspection-security-chat`, which `litellm-config.yaml` runs on
Claude Opus, in the private chat, from the podcast player and in a team room. The turn SHALL be reserved and charged at
that alias's prices. Retrieval on a Security Topic SHALL embed neither the question nor the issues, and a Security
Topic's turn SHALL get no suggested reply. Every other Topic SHALL keep its chat models.

#### Scenario: A question on a Security Topic

- **WHEN** a member asks Carl a question on a Security Topic
- **THEN** the reply names `health-inspection-security-chat`, its issues rank by exact terms with no embedding call,
  and the turn's cost uses Claude Opus prices

#### Scenario: No suggested reply

- **WHEN** Carl's reply on a Security Topic ends
- **THEN** write no suggested reply and make no call for one

#### Scenario: A spoken reply

- **WHEN** a member listens to Carl's reply on a Security Topic
- **THEN** voice its finished text on the platform speech route, as a Security podcast episode's script is voiced

#### Scenario: Another inspection kind

- **WHEN** a member asks Carl a question on a Performance Topic
- **THEN** the reply runs on `chat-model` and its question and issues are embedded as before

### Requirement: The platform offers Opus alone for Security

For Security, the model selector SHALL show Claude Opus 5.5 selected and the other models disabled with “Security models
are restricted.” Preview and create SHALL refuse any other model for Security with status 400 instead of substituting.

#### Scenario: A request names Fable

- **WHEN** a Security preview or create names `anthropicPremium`
- **THEN** refuse it and write nothing

#### Scenario: A request names an OpenAI model

- **WHEN** a Security preview or create names `openaiPremium` or `openaiStandard`
- **THEN** refuse it and write nothing

#### Scenario: Switching back

- **WHEN** the owner picks Security and then Performance in the dialog
- **THEN** the Performance selection returns to the model the owner chose before

### Requirement: Own keys serve Security on Anthropic, Bedrock and Vertex

A customer-paid Security inspection SHALL use the owner's selected model when it is an allowed Opus model, otherwise
the account's recommended reachable Opus model with passing Security evidence. The preview SHALL name the model. An
OpenAI connection, or an account with no such model, SHALL refuse Security with no platform fallback.

#### Scenario: An OpenAI connection

- **WHEN** an owner paying with an OpenAI key previews Security
- **THEN** refuse with “Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account.”

#### Scenario: A Fable selection on Bedrock

- **WHEN** the owner selected Fable on Bedrock and the account reaches Opus with passing Security evidence
- **THEN** the preview names Opus on that account and every Security call uses it

#### Scenario: Access lost mid-schedule

- **WHEN** a running Security inspection's own key no longer reaches its pinned Opus model
- **THEN** pause it with the existing provider pause and email the reason once, without a platform model

#### Scenario: A scheduled start without an allowed model

- **WHEN** a scheduled Security start finds no allowed model on the owner's account
- **THEN** no run starts and no platform model runs, and the next scheduled read tries again

### Requirement: The dialog turns Security off for an own key without Opus

The new inspection dialog SHALL show an own key's Security refusal as a toast, turn Security off in its kind picker
without “(soon)” until the dialog closes, and preview Performance in its place with the same repository and workspaces.

#### Scenario: Security picked on an OpenAI key

- **WHEN** an owner paying with an OpenAI key picks Security after a Performance estimate
- **THEN** the dialog toasts “Security inspections need Claude Opus on your Anthropic, Bedrock or Vertex account.”
- **AND** it lists Security as “Security” but turned off, and shows a new Performance estimate

### Requirement: Admins cannot widen the Security allowlist

The admin model inventory SHALL refuse to recommend or verify a Security execution model outside the allowlist, and no
setting, environment value or LiteLLM alias SHALL route a Security role to another model.

#### Scenario: An admin recommends a Fable evaluation

- **WHEN** an admin recommends a passing Fable execution model for Security
- **THEN** refuse the change and keep the previous recommendation

#### Scenario: An alias drift

- **WHEN** a Security LiteLLM alias names a model outside the allowlist
- **THEN** the configuration test fails, and a Security call whose alias the proxy reports as another model refuses to
  dispatch
