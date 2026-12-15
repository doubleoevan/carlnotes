# Design

## Context

[The Trust plan](https://app.notion.com/p/43662400378d81528c23d7a61368ea19) makes two independent decisions. The inspection payer controls where Carl reads code. Repository visibility controls what leaves CarlNotes in a notification. A private Topic can inspect a public repository, and either payer can use a non-public repository.

Today `chatTurnAnswer.ts` and `room.ts` reserve the asker's platform spend. Both paths reach `streamChatReply`, which retrieves context before choosing a model. Changing `chatModel` alone leaves the question embedding, Inspection Finding embeddings and follow-up calls on the platform.

## Goals / Non-Goals

**Goals**

- Make the authorized Topic's payer decision apply before the first external call and through the last background call for that turn.
- Enforce one monthly model limit across chat and Inspections, including concurrent requests.
- Limit what the delivery provider receives, including hidden fields, URLs and retries.

**Non-goals**

- Change inspection model selection, the finding pass, voice providers, chat clients, Team-wide conversations or unrelated moderation.
- Add a push kind, change subscriber eligibility, or change operational owner notices such as pause and budget notices.

## Decisions

### Resolve one route for the authorized Topic

After the existing access checks, use the stored Topic owner and inspection kind. Keep the reader's identity for permissions, history, attachments and attribution. Validate the podcast chapter against that Topic before model work.

Use `loadInspectionPayer` and `customerInspectionGrant` from `packages/db/inspectionExecution.ts`. A missing grant for a customer payer is a failure. It cannot select the platform branch. Use the same selection as a fresh Inspection for that kind, including the existing recommended Opus rule. A past Inspection's credentials can be stale.

| Inspection payer | Kind | Reply | Retrieval | Suggested Reply |
| --- | --- | --- | --- | --- |
| Customer | Performance, Code Quality, Tech Stack | Owner's tested model on Anthropic, OpenAI, Bedrock or Vertex | Exact terms | Off |
| Customer | Security | Owner's tested Claude Opus on Anthropic, Bedrock or Vertex | Exact terms | Off |
| Platform | Security | `health-inspection-security-chat` | Exact terms | Off |
| Platform | Other inspection kinds | `chat-model` | Existing embeddings and text ranking | Existing eligibility |

Carry a server-only route with owner, payer, kind, provider, model ID and credential version through private chat, Topic chat rooms and the podcast player. Resolve secrets only at dispatch. Recheck the tested selection under the owner's provider lock for each attempt. Stop on a change. A new turn can use a rotated key.

### Keep the whole turn on that route

Pass the decision through `chat/retrieve.ts` and `retrieveInspection.ts`. Skip question, chapter-query and candidate embeddings, including vector-based docs retrieval. Keep access rechecks, the report and bounded exact-term ranking even with no published Inspection. Use private telemetry settings regardless of the retrieved block.

For customer turns, omit the search tool and its prompt fragment even on a public Topic. Do not send the exchange to the Suggested Reply model or start its reservation. Inspection Topics already disable edit proposals. Keep the existing prompt builders and untrusted input fences.

Kept attachment summaries and room image descriptions for these turns use the same grant and accounting. Preserve the current best-effort handling if a helper cannot run. In `roomPosts.ts`, resolve the inspection payer for every room post. Run `classifyUserText` with its existing prompt on the owner's route for all customer-paid posts, including teammate conversations. Preserve the existing verdict and failure behavior. Image moderation stays on the platform OpenAI moderation alias for every Topic, alongside platform speech and transcription. Do not introduce new image rejections.

### Stream through the private LiteLLM adapter

`invokeInspectionAdapter` and `infra/litellm/inspection_adapter.py` currently buffer one encrypted result. A platform virtual key cannot select the owner's provider account. Add a distinct chat operation to this adapter with the same per-request credentials, isolated process and allowlisted request fields. Keep the existing inspection and connection-probe operations compatible. Adding chat to the required evaluation roles would invalidate existing tested selections.

Use LiteLLM's streaming chat completion with the granted deployment, supported high effort, bounded output, usage reporting and no fallback or automatic replay. Extend the existing AES-GCM envelope for the `chat` operation. Keep the same key derivation. Use the request nonce followed by the frame sequence number as associated data for each frame, with a fresh IV. Forward deltas before completion, then verify terminal usage. End the child process on cancellation or timeout. Reject missing, invalid or incomplete responses without logging content.

Expose the route to the existing model interface in `packages/models`. Reuse both the ordinary reply stream and `podcastReply.ts` with its single structured call, speaker first. Keep the existing response headers, saved lines and partial-stream handling. Convert grant and provider errors, including provider credit errors, to the generic `failed` line or the existing room rejection. Never expose provider errors or reinterpret a bad key as a platform budget rejection.

### Count chat alongside Inspections

An Inspection model call requires a running Inspection. Chat can start after publication or before the first report. Attaching it to the last Inspection would change that Inspection's cost and future estimates.

Add a Drizzle table for customer chat attempts with an independent turn correlation ID and unique attempt ID. Record the billing owner, Topic reference, kind, payer, provider, model ID, credential version, timestamps, status, pending cents, rates, usage, cost and receipt. Store no prompts, responses or credentials. Preserve spend when chat history clears or a Topic is deleted.

1. Extend `customerCommittedCents` to include settled customer chat costs in the current UTC month and outstanding holds across months. Both dispatch paths use the existing owner lock.
2. Before dispatch, price the bounded request at the grant's rates, including applicable cache and long-context prices. Atomically admit only a request that fits the remaining allowance. Reserve each physical attempt once and stop before sending if the limit is reached.
3. Settle the same attempt from usage. Deduplicate receipts, release confirmed unbilled holds and keep uncertain charges pending until reconciled. A disconnect cannot erase a charge. An unavailable key never pauses or changes a completed Inspection.
4. Keep the caller's chat turn row, token count and history with zero platform cost for customer generation. This is the narrow exception to the usual chat room rule that the mentioner pays. Keep existing access and abuse checks. Leave transcription, speech and playback on the caller's platform spend path.

### Build a separate report for non-public repositories

In `sendInspectionEmail.ts`, read both the Inspection's pinned `repositoryVisibility` and the Inspection Repository's current value. Only two explicit public values permit the detailed branch. A Topic's sharing settings, the payer and a GitHub App installation cannot establish this.

In `inspectionEmailContent.ts`, preserve the current chapter order and five-item limit for open or reopened Inspection Findings. Build distinct public and restricted props before rendering or caching. A template-only condition would leave sensitive fields available to other renderers and retries.

- For restricted reports, select only ordering fields and titles. Drop ordering fields after selection. Skip an empty title without substituting a symbol, path or mechanism. Escape titles and suppress automatic links.
- Use a generic Health Code heading, subject, preview and Topic link label. Omit repository names, commit details, Carl's notes, counts, impacts, line references, GitHub URLs and episode descriptions. Keep routine delivery and unsubscribe information.
- Use the Topic ID for its link and a neutral slug for the episode route, which requires a slug and resolves by Topic ID, season and number. A default Topic slug can contain a private repository name.
- Keep `PodcastEpisodeSection`, `toEmailPodcastCoverUrl`, the published title and episode page link even with zero listed titles. Plain text keeps the title and page link. Keep the public rendering path intact.

Store only the chosen props in the encrypted 24-hour delivery copy. Recheck the disclosure level before each batch. Reproject any legacy detailed copy that now requires restriction using its original selection and recipients. Never upgrade a restricted copy on retry. Preserve delivery IDs, accepted offsets and subscriber rechecks. If a changed payload conflicts with a prior provider acceptance, stop and reconcile the receipt without sending a detailed copy or minting a second key.

### Apply the same limit to push payloads

`pushNotify.ts` handles scheduled Scans and chat mentions. An Inspection starts neither a Scan nor a dedicated report push. Keep those triggers. Limit any inspection result sent through push to the same approved fields, including hidden data and deep links.

A mention normally names the room. A non-public repository's default Topic name reveals the repository. Use a generic Health Code label for that room, keep the sender and existing ID-based link, and never quote the message. Test the serialized Expo payload.

## Risks / Trade-offs

- **Lower retrieval recall** → Test exact path and symbol matches, ranks and chapter context without a vector call.
- **Concurrent spend or lost usage** → Exercise competing chat and Inspection reservations, duplicate settlement, incomplete streams and a UTC month boundary.
- **Model-written titles** → Titles are explicitly allowed. Use no other field as a substitute. Test missing titles and embedded URLs separately.
- **Mixed deployments** → Older API and email workers can still send the old payloads. Drain them before treating the Trust policy as live.

## Migration Plan

1. Generate the additive migration with `bun run db:generate`. Deploy it and the compatible adapter before enabling the new API path. Existing grants and past spend need no rewrite.
2. Deploy chat and inspection email workers with the restricted retry reader. Verify customer calls in the new chat attempt rows. The adapter calls providers directly. Check the proxy log for zero `chat-model`, `embed-model` and `cheap-model` calls. Verify real rendered messages against the [Trust checklist](https://app.notion.com/p/43662400378d81fb827cd57d9d40d7ca).
3. Rollback restores the previous release's chat routing and delivery behavior. Keep attempt rows and holds and let in-flight work settle. Publish the Trust page in row 68.1 only after this ships. A rollback before publication breaks no published promise.
