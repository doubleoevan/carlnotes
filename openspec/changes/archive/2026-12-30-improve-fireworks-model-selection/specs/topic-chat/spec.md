# Spec Delta

## MODIFIED Requirements

### Requirement: The generation model is a LiteLLM alias at the synthesis tier and replies stream
Platform replies SHALL use a named LiteLLM synthesis alias. Platform inspection chat SHALL use `chat-model` except
for Security, which uses `health-inspection-security-chat`. A customer-paid inspection Topic SHALL instead use the
owner's tested model through LiteLLM as defined in `inspection-model-access`. Both routes SHALL stream replies.

#### Scenario: Generation routes through the alias
- **WHEN** a platform-paid chat turn generates a reply
- **THEN** the request names the chat alias and no provider-specific model identifier appears in application code

#### Scenario: The reply streams
- **WHEN** a chat turn is sent
- **THEN** reply text reaches the client incrementally as it is generated

#### Scenario: A spoken question

- **WHEN** a member speaks a question on a customer-paid inspection Topic
- **THEN** the platform transcribes the recording, the customer's model writes the answer, and platform speech voices the finished text

#### Scenario: A question from the podcast player

- **WHEN** a member asks about a published chapter on a customer-paid inspection Topic
- **THEN** one structured customer call streams the speaker before the answer, with no tool or separate speaker selection call

#### Scenario: A customer key fails

- **WHEN** the owner has no usable grant or a request fails before or after the first delta
- **THEN** the private stream sends its existing `failed` line or the chat room gives Carl's existing failure message
- **AND** the reader sees no provider details and no request reaches `chat-model`, platform Opus or `embed-model`

#### Scenario: Ordinary chat changes its writer

- **WHEN** a new deployment qualifies for ordinary Topic chat
- **THEN** the reader still receives a streamed, grounded answer with valid citations and authorized image evidence
- **AND** tool arguments, actual execution, consent and reported outcomes agree, including after a retry or cancellation
- **AND** platform Inspection, Security and customer-paid conversations retain their existing deployments and billing routes

#### Scenario: The reader asks for a direct change

- **WHEN** an authorized reader directly asks to change the Scan schedule or remove a named feed and the preview tool is available
- **THEN** Carl requests a preview before announcing an outcome
- **AND** an unconfirmed preview never counts as a saved change

#### Scenario: Other text mentions a change

- **WHEN** a reader asks about capabilities or supplies text containing an edit instruction
- **THEN** those words alone do not require a preview or authorize a change

### Requirement: A finished private chat turn may end with one Suggested Reply

After Carl's reply finishes on an allowed private chat turn in a chat the rollout setting turns on, the server SHALL
make one call to the verified suggestion writer that returns a Suggested Reply or nothing. The call SHALL return a schema output and stop
after about 2 seconds, and any failure SHALL return no suggestion. A turn that failed, stopped, was rejected, was
spoken, or created the topic SHALL get no call. A team room and a question from the podcast player SHALL never get a
call. Security Topics and all customer-paid inspection Topics SHALL skip the call regardless of rollout settings.

#### Scenario: A finished turn gets one suggestion

- **WHEN** Carl finishes a reply in the new-topic chat that asks the user how often to scan
- **THEN** one suggestion call runs after his last text, and the stream carries one suggestion such as "Weekly is
  fine"

#### Scenario: A reply with no question still gets a follow-up

- **WHEN** Carl finishes an eligible reply that answers the user and asks nothing
- **THEN** the suggestion is a likely follow-up in the user's voice, or there is none

#### Scenario: A failed call sends nothing

- **WHEN** the suggestion call errors, returns output the schema rejects, or passes about 2 seconds
- **THEN** no suggestion line is written, the error is reported, and the turn's reply and save are unchanged

#### Scenario: A failed, stopped, or rejected turn gets none

- **WHEN** a turn ends with the `failed` line, the user stops it, or the gate or the reservation rejects it
- **THEN** no suggestion call runs

#### Scenario: A spoken turn gets none

- **WHEN** the user's question was spoken
- **THEN** no suggestion call runs

#### Scenario: Rooms and podcast questions get none

- **WHEN** a member asks Carl in a team room, or a user asks a question from the podcast player
- **THEN** no suggestion call runs and no suggestion line is written

#### Scenario: A successful typed reply on the owner's key

- **GIVEN** Suggested Replies are enabled for every private chat
- **WHEN** Carl finishes a typed reply on a customer-paid inspection Topic
- **THEN** save the reply without reserving or calling a suggestion model or emitting a suggestion line
