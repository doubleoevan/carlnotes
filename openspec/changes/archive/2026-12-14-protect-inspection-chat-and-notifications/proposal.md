# Proposal

## Why

Choosing a provider for an Inspection still leaves Carl’s chat on platform models. [CarlNotes Trust, item 68.095](https://app.notion.com/p/43662400378d81fb827cd57d9d40d7ca) extends that choice to chat and limits what email and push providers receive about private repositories.

## What Changes

- Route Carl’s typed, spoken, podcast player and Topic chat room answers through LiteLLM on the owner’s tested model for that inspection kind. Use exact matches without embeddings or Suggested Replies.
- Bill the owner’s provider account and count each attempt against the shared monthly customer model limit. Record provider, model, credential version and usage. A failed key ends the turn with the existing failure response and no platform fallback.
- Keep platform-paid chat routing, including Claude Opus for Security. Speech and transcription stay on the platform. Image moderation keeps the OpenAI moderation alias for every Topic.
- Moderate text on the owner’s route for every post in a customer-paid inspection Topic’s chat room, including messages between teammates. Reuse the current moderation prompt.
- For a non-public repository, list only the selected Inspection Finding titles and link to the inspection Topic. Keep the Podcast Episode cover, title and page link. Omit its description, GitHub links and commit details.
- Apply the same disclosure limit to push notifications about an Inspection. Keep public repository email and existing notification triggers unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-model-access` governs customer chat routing, Security eligibility, cost reservations and attempt records.
- `topic-chat` applies the payer decision before retrieval and throughout a streamed turn, including failure handling.
- `email-delivery` limits inspection reports and related push content by repository visibility, including retries.

## Impact

The API, chat pipeline and private LiteLLM adapter need a streaming `chat` operation extending the existing AES-GCM envelope. Verify direct provider usage from attempt rows and check proxy logs for unintended platform calls. Rollback restores prior routing while outstanding attempts settle. Postgres must count chat attempts alongside Inspections even when no Inspection is running. The email builder, encrypted retry copy and template must share the same content rules. The client stream format, subscriber permissions and provider list stay unchanged.
