# Spec Delta

## MODIFIED Requirements

### Requirement: A turn's retrieval context is assembled from the Topic's own material
On a Topic with Scans, each turn SHALL assemble its context from the Topic's prompt, the selected Findings with their relevance scores and relevance explanations, the stored Resource content behind those Findings, and the most recent Scan summaries. Resource text SHALL come from the Resource's stored content where a content key exists and SHALL fall back to its snippet otherwise.
An inspection Topic SHALL supply the authorized report and relevant Inspection Findings in place of Scan material.

#### Scenario: Context carries the Topic's prompt, Findings, Resource text, and Scan summaries
- **WHEN** a turn's retrieval context is assembled for a Topic with Findings and completed Scans
- **THEN** it contains the Topic's prompt, each selected Finding's relevance score and relevance explanation, that Finding's Resource text, and the recent Scan summaries

#### Scenario: A Resource with no stored content falls back to its snippet
- **WHEN** a selected Finding's Resource has no content key
- **THEN** the assembled context uses that Resource's snippet in place of full content

#### Scenario: A member asks about an Inspection

- **WHEN** a member asks about a file on an inspection Topic
- **THEN** the reply context includes the matching Inspection Findings and available report only while the member retains access

### Requirement: Retrieval ranks by vector similarity over the Topic's existing Resource embeddings
For Resource retrieval, the turn's question SHALL be embedded with the same embedding model that produced `resources.embedding`, and candidate
Resources SHALL be ranked by vector similarity against that question vector. For exact ranking the query SHALL
first collect the Topics' shown Findings with their Resources in a materialized common table expression and then order
that set by distance, so the planner never serves it from the global HNSW index, whose approximate walk returns the
nearest Resources of the whole table before the Topic filter and can leave a Topic's results short or empty. This covers
the single-Topic ranking that chat and the MCP search tool use and the multi-Topic ranking a Team's chat uses. The
global duplicate check keeps the HNSW index, which is the right use of it. The system SHALL NOT build a chat-specific
retrieval index. The Topic's Finding set is already trimmed to the Topic's max-results.

On a customer-paid inspection Topic or any Security Topic, retrieval SHALL rank Inspection Findings by exact terms.
It SHALL make no embedding call for the question, chapter context, documentation or Inspection Findings.

#### Scenario: Candidates are ranked against the question
- **WHEN** a turn's question is embedded and the Topic's Findings are ranked
- **THEN** the Findings whose Resources are most similar to the question vector are the ones selected for context

#### Scenario: No separate chat index is created
- **WHEN** the Resource retrieval path runs
- **THEN** it reads `resources.embedding` values written by the review pipeline, and no chat-specific embedding table
  or column exists

#### Scenario: A topic's findings all come back
- **WHEN** a Topic holds eight shown Findings and thousands of other Topics' Resources sit closer to the question
- **THEN** the ranking returns all eight, up to the limit, ordered by distance

#### Scenario: The ranking uses no HNSW scan
- **WHEN** `explain` runs on the Topic ranking query
- **THEN** the plan holds no index scan on `resources_embedding_hnsw`

#### Scenario: An exact match without embeddings

- **GIVEN** several Inspection Findings on a customer-paid Topic, including one matching a named symbol
- **WHEN** a member asks about the symbol by typing, speaking, using the podcast player or addressing Carl in the Topic's chat room
- **THEN** retrieval selects the matching evidence without sending a question or any candidate to an embedding provider

#### Scenario: No report yet

- **WHEN** the first Inspection has yet to publish any Inspection Findings on a customer-paid Topic
- **THEN** the turn still makes no embedding call and stays on the customer's route

#### Scenario: Platform retrieval is unchanged

- **WHEN** the platform pays for a Performance, Code Quality or Tech Stack Topic
- **THEN** retrieval keeps its question and candidate embeddings and its exact matches if embeddings fail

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

### Requirement: Each turn is metered against the account's monthly spend budget
A platform-paid turn's largest possible cost SHALL be reserved against the user's monthly spend budget before generation, as the
spend-reservations capability states, drawing from the same per-account pool manual-scan overage draws from. A turn
SHALL start while the recorded spend plus every open reservation is below the budget, even if its maximum would pass it,
and SHALL be rejected with an upgrade prompt and SHALL NOT be billed once they reach the budget. Every private chat
SHALL count that rejection as a `chat_budget_reached` event across Topic, Team and new-topic chats. A
completed turn's cost SHALL be recorded beside its token total, using the same best-effort token-cost tally a scan's
review uses, and its reservation SHALL settle at that cost.

For a customer-paid inspection Topic, the owner's monthly customer model limit SHALL govern generation instead.
The asker's chat turn row SHALL retain its attribution and tokens with zero platform generation cost.
This exception applies to the mentioner's completion in the Topic's chat room as well.

A transcription and each spoken part of a reply SHALL be recorded as their own chat spend rows, with no text, so they
draw from the caller's platform budget. Each SHALL reserve its largest cost before its model is called. A
recording SHALL be rejected with the same upgrade prompt once the recorded spend and open reservations reach the budget,
and a spoken part only once the recorded spend reaches it, independently of who paid for generation.

#### Scenario: A turn within budget proceeds and records its cost
- **WHEN** a user with remaining monthly budget sends a platform-paid chat turn
- **THEN** the reply is generated, and the turn's estimated cost and its token total are recorded against that user

#### Scenario: A turn over budget is blocked, not billed
- **WHEN** a user starts a platform-paid turn with recorded spend and reservations at the monthly budget
- **THEN** the turn is rejected with an upgrade prompt, no generation runs, no cost is recorded, and one
  `chat_budget_reached` event is counted for that user

#### Scenario: Every private chat counts a budget rejection
- **WHEN** a user whose monthly budget is spent sends a turn in a Team's chat or in the new-topic chat
- **THEN** the turn is rejected as a Topic chat turn would be, and one `chat_budget_reached` event is counted for that
  user

#### Scenario: Chat spend and scan spend share one pool
- **WHEN** a user's platform chat spend and scan spend together reach their effective monthly budget
- **THEN** both further platform-paid chat turns and further manual Scans are blocked

#### Scenario: Voice spend counts as chat spend
- **WHEN** a user sends a spoken question and Carl's reply is spoken in two spoken parts
- **THEN** three chat spend rows are written beside the turn's own row, and the monthly spend sum includes them

#### Scenario: A teammate asks on the owner's key

- **WHEN** a teammate addresses Carl in the customer-paid Topic's chat room
- **THEN** the completion names the teammate and the message it answered, and the owner's provider bills generation once
- **AND** transcription and speech remain separate platform spend rows for the members who use them

### Requirement: A finished private chat turn may end with one Suggested Reply

After Carl's reply finishes on an allowed private chat turn in a chat the rollout setting turns on, the server SHALL
make one cheap-model call that returns a Suggested Reply or nothing. The call SHALL return a schema output and stop
after about 2 seconds, and any failure SHALL return no suggestion. A turn that failed, stopped, was rejected, was
spoken, or created the topic SHALL get no call. A team room and a question from the podcast player SHALL never get a
call. Security Topics and all customer-paid inspection Topics SHALL skip the call regardless of rollout settings.

#### Scenario: A finished turn gets one suggestion

- **WHEN** Carl finishes a reply in the new-topic chat that asks the user how often to scan
- **THEN** one cheap-model call runs after his last text, and the stream carries one suggestion such as "Weekly is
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

## ADDED Requirements

### Requirement: A customer turn keeps its context on the selected provider

A customer-paid inspection turn SHALL keep its question, history, attachments, chapter, Inspection Findings and
answer within the selected model route for all model processing except platform speech, transcription and image moderation. Every Topic SHALL keep OpenAI's moderation alias for images. A customer turn SHALL NOT
pass the exchange to a platform helper model, web search or content trace.

#### Scenario: A helper reads turn content

- **WHEN** a customer turn needs text moderation, a kept attachment summary, a room image description or another generation step
- **THEN** any such model call uses the same customer's grant and monthly limit
- **AND** images retain their existing checks and acceptance rules

#### Scenario: Teammates post without addressing Carl

- **WHEN** any member posts text in a customer-paid inspection Topic's chat room
- **THEN** text moderation uses the owner's tested route and the existing classification prompt, regardless of the addressee
- **AND** no text reaches `cheap-model` and an attached image still uses the OpenAI moderation alias

#### Scenario: A public repository uses the owner's key

- **WHEN** the Topic is public and a question includes repository details
- **THEN** no web search receives the question or derived search terms
