# Tasks

## 1. Resolve access and account for customer chat

- [x] 1.1 Add a server-only inspection chat route using `loadInspectionPayer` and `customerInspectionGrant` for the authorized Topic owner and kind. Test a different asker, stale or missing evidence, rotation, and Security's Opus selection and refusals.
- [x] 1.2 Define customer chat attempt records in the Drizzle schema and run `bun run db:generate`. Test a chat before the first Inspection and after publication. Verify that history clearing and Topic deletion preserve spend without retaining content.
- [x] 1.3 Include pending and settled chat in `customerCommittedCents` under the existing owner lock. Race two chats and a chat against an Inspection in database tests. Check month rollover, limit refusal before dispatch and owner isolation.
- [x] 1.4 Reuse the Inspection rates and usage calculation for each attempted call. Test cached and long-context pricing, confirmed rejections, unknown usage, repeated receipts and late settlement. Verify past Inspection costs stay unchanged.
- [x] 1.5 Document the new table and shared limit in `packages/db/AGENTS.md`. Check the documented columns against the schema and run the database tests.

## 2. Stream customer replies through LiteLLM

- [x] 2.1 Add a chat operation to `infra/litellm/inspection_adapter.py` and `packages/server/inspectionProviderProbe.ts`. Reuse the existing AES-GCM key derivation with request nonce and frame sequence as associated data. Test request isolation, authenticated ordered stream frames, usage, cancellation and timeouts. Confirm existing probes, non-streaming roles and saved evidence still work.
- [x] 2.2 Connect the chat model interface in `packages/models` to the adapter. Validate and reserve each dispatch against the turn's tested selection. Test all four providers with stubbed responses, including concurrent owners, structured output and a rejected key. Assert no fallback, unrecorded retry or sensitive error text.
- [x] 2.3 Document customer streaming and its failure behavior in the server and models guides. Verify an interrupted stream leaves one attempt with its reported usage or an outstanding hold.

## 3. Carry the decision through every turn

- [x] 3.1 Resolve the route in private and Topic chat room entry points before platform key provisioning or model calls. Test existing authorization, invalid chapters, missing grants and a member asking on an owner's Topic in `apps/api/chat`.
- [x] 3.2 Pass the route through `retrieve.ts`, `retrieveInspection.ts`, `chatPrompts.ts` and `chat/index.ts`. Extend `retrieveInspection.test.ts` with several candidates, no published report, lost access and a public Topic. Assert exact matches, zero question, docs or candidate embeddings and no customer web search.
- [x] 3.3 Use the customer route in both reply streams and keep the existing chat failure line and room rejection. Exercise typed, spoken, podcast and room turns for Anthropic, OpenAI, Bedrock and Vertex. Check speaker-first streaming, early text, failures before and during streaming and zero platform generation calls.
- [x] 3.4 Route text moderation for every room post through the Topic payer with the existing `classifyUserText` prompt. Test teammate posts, unchanged OpenAI image moderation, kept attachment summaries, room image descriptions and rotated keys.
- [x] 3.5 Skip customer suggestions in `chatTurnStream.ts`. Verify no suggestion call or reservation even with rollout enabled. Test zero platform generation cost, caller attribution, saved history, platform transcription and speech, and existing budget rejection behavior.
- [x] 3.6 Keep platform controls in the API and pipeline tests. Assert the Opus alias and prices without embeddings for Security, ordinary chat and embeddings for other inspection kinds, and unchanged Scan and Team chat. Update `apps/api/reading-and-chat-routes.md` and the pipeline guide to match.

## 4. Restrict email and push content

- [x] 4.1 Load pinned and current repository visibility in `sendInspectionEmail.ts`. Build separate restricted props in `inspectionEmailContent.ts`. Test public, private, internal, unknown and conflicting values across both payers, including a private Topic inspecting a public repository.
- [x] 4.2 Render restricted reports in `packages/emails/inspection-email.tsx`. Test order, the five-item limit, missing titles, markup, zero results, generic subject and preview, and working Topic and episode links. Verify public fixtures retain descriptions, symbol fallback, counts, commit and GitHub details.
- [x] 4.3 Capture the complete provider message from a fixture with distinct paths, symbols, mechanisms, line numbers, commit metadata and episode description. Assert none survive in HTML, text, URLs, headers or preview. Assert the cover image, episode title and page link, finding titles, Topic link and unsubscribe information survive.
- [x] 4.4 Restrict encrypted retry copies and recheck visibility before each batch. Extend `sendInspectionEmail.test.ts` with a legacy detailed copy, changed visibility, a lost acknowledgement and a departed reader. Verify stable delivery IDs and no duplicate sends.
- [x] 4.5 Enforce the same field limits for inspection content in `pushNotify.ts` and `pushDelivery.ts`. Inspect serialized Expo payloads, including hidden data and URLs. Verify mentions omit message text and private repository names. Confirm ordinary Scan pushes stay unchanged and publication creates no new push.
- [x] 4.6 Update the pipeline and email guides with the visibility rules. Run `bun test packages/emails packages/pipeline/inspections/inspectionEmailContent.test.ts packages/pipeline/inspections/sendInspectionEmail.test.ts packages/pipeline/pushNotify.test.ts`.

## 5. Verify end to end

- [ ] 5.1 Run the Trust checklist on an Anthropic test Topic. Ask typed, spoken and podcast player questions. Confirm customer dispatch and usage in chat attempt rows. Verify the proxy log has no `chat-model`, `embed-model`, `cheap-model` or platform Security alias call for those turns.
- [ ] 5.2 Inspect a private test repository and verify the delivered report in both formats. Follow its Topic and episode links as a subscriber and verify access remains restricted for an unrelated account.
- [x] 5.3 Run `openspec validate protect-inspection-chat-and-notifications --strict` and `bun run check`. Confirm all checks pass before hand-off.
