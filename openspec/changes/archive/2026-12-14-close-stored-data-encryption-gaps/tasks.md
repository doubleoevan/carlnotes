# Tasks

## 1. Prepare readers and the storage canary

- [x] 1.1 Add a separate disposable fixture alongside `apps/api/inspection/inspectionEncryption.smoke.ts`. Prove it refuses shared databases and buckets, catches an intentionally exposed synthetic marker and prints only the failing location. Keep the existing owner smoke read-only.
- [x] 1.2 Add old and new format fixtures for chat room summaries, Topic and kept chat attachment context, files, private captions and Inspection evidence. Verify exact authorized values and existing denial responses before changing writes.
- [x] 1.3 Add transitional readers for the affected columns and scoped object reads. Test plaintext, empty text, marker-like uploads, valid old keys, malformed frames, missing keys and authentication failures. Prove no failed decryption sends bytes.
- [x] 1.4 Replace SQL slicing and aggregation in `personalSources/matchTopics.ts` with bounded mapped reads for eligible IDs. Test stable ordering, Unicode truncation, empty and non-ready contexts, permission changes, the final recheck and unchanged matching scores.
- [x] 1.5 Document the first-release rule in `packages/server/AGENTS.md` and the compatible reader deployment in `apps/docs/deployment.md`. Check the guide covers derived copies, key rotation, account close, cold starts and the oldest safe rollback build.

## 2. Protect chat room summaries and attachment text

- [x] 2.1 Use `encryptedText` in `schema/chat.ts` and `schema/topics.ts` for `room_summaries.summary`, `attachments.context` and `chat_attachments.context`. Keep SQL defaults for old replicas and write the empty value through the mapper. Test insert, conflict update, pending, ready, failed and edited rows.
- [x] 2.2 Exercise `roomQuestion.ts` with enough messages to advance the summary twice. Verify the original clipped text, cursor, null Topic, Team isolation and clearing. Verify the database sees ciphertext on both writes.
- [x] 2.3 Map `chat_attachments.raw_text` and `room_attachments.context` through the encrypted type and remove redundant codecs. Test legacy and empty values, single encryption, keyless failure and context lengths. Check owner-only Topic and MCP reads, private chat retrieval, Scan inputs and unchanged vectors.
- [x] 2.4 Register the columns exactly once in `encryptedColumns.ts` without adding ciphertext checks. Extend `encryptedColumns.test.ts` and type tests for mixed legacy rows, empty defaults, retries, missing tables and a second pass with zero rewrites.
- [x] 2.5 Document the updated column inventory and migration order in `packages/db/AGENTS.md`. Verify every mapped column has a registry entry and a legacy read test.

## 3. Protect Topic attachment objects

- [x] 3.1 Encrypt original bytes in `packages/pipeline/attach.ts` with the snapshot framing before R2 receives them. Test file and URL ingestion, original size and type, the upload limit, missing keys, failed inserts and pending object cleanup.
- [x] 3.2 Use the scoped authenticated reader in `processAttachmentActivities.ts` and `apps/api/topic/attachments.ts`. Verify document, table, image and chunk processing, retries, byte-exact owner downloads, headers and denial before storage access.
- [x] 3.3 Extend the attachment smoke and deletion tests for public, invite and private Topics. Confirm individual removal, Topic deletion and owner closure queue the right files and preserve unrelated objects. Document the upload and processing boundaries in the pipeline guide.

## 4. Protect private captions and preserve playback

- [x] 4.1 Share the episode-to-Inspection visibility decision across render, playback and rotation. Test private and public repositories on invite Topics, changed repository selection, missing provenance and Scan episodes.
- [x] 4.2 Encrypt private WebVTT in the render upload path. Test the original render, replacement, reused captions, attempt keys, cancellation and failed publication. Verify storage receives no plaintext and unrelated media follows its existing path.
- [x] 4.3 Authenticate captions after the play check in `topicVideoRoutes.ts`. Extend route tests for WebVTT text and timing, HEAD, JSON, no-store, MCP origins, revoked tokens, missing files and public controls.
- [x] 4.4 Document protected reads, rebuilds and cleanup in the API and pipeline guides.

## 5. Minimize retained Inspections

- [x] 5.1 Implement the field policy in design section 4 for all Inspection kinds. Test every schema field, including both module path columns, nested fix guidance and unexpected JSON fields. Compare scores, counts, timestamps, usage and costs before and after cleanup.
- [x] 5.2 Lock the Topic and clear content before deleting it in `deleteTopicWithDeferredCleanup`. Test multiple Inspections, rollback, pending keys, a concurrent start and another owner. Confirm the owner's month and admin weekly spend still agree.
- [x] 5.3 Guard late writes in pinning, read evidence, package changes and completion. Test that a stale activity cannot restore content and the reaper and cost settlement can still update operational fields.
- [x] 5.4 Verify `closeAccountActivities.ts` reaches the same transaction. Extend account close tests for deletion of billed rows and preservation of another owner's Inspection with its starter cleared. Document the distinction in the pipeline guide.

## 6. Migrate and rotate safely

- [x] 6.1 Keep SQL defaults during the mixed rollout and defer ciphertext checks. Verify an old writer still works and new readers recover both formats.
- [x] 6.2 Run the migration job to encrypt plaintext and clear orphaned Inspections. Test fresh and upgraded disposable databases twice. Verify unchanged live Inspections and no timestamp churn.
- [x] 6.3 Extend `encryptedObjects.ts`, `store.ts` and `scripts/rotate-encryption-keys.ts` for persisted attachment and private caption keys. Test metadata, ETag conflicts, missing and busy objects, skipped counts, current keys, partial progress, concurrent deletes and untouched public objects.
- [x] 6.4 Rehearse `bun run encryption:rotate` on mixed files and rows under two keys. Confirm exact reads after rotation, zero rewrites and no unresolved skips on a second pass. Verify a corrupt object prevents declaring completion.
- [x] 6.5 Document both releases, recovery and key retirement in `apps/docs/deployment.md` and the rotation inventory in `packages/db/AGENTS.md`. Include `bun run encryption:rotate:prd`, retry conditions, cleanup checks and Temporal and backup retention. Verify the procedure in the isolated environment.

## 7. Limit model logging and spend retention

- [x] 7.1 Set the four LiteLLM options from design section 5. Add a YAML regression test that verifies exact nesting, boolean values, `"90d"` and continued spend accounting.
- [x] 7.2 Use private telemetry settings for calls containing protected text. Test successful calls and provider failures that echo input. Verify SDK traces, diagnostics, analytics and stored errors contain no content while usage is still recorded.
- [x] 7.3 Verify the pinned open-source proxy against disposable Postgres and a stub provider. Check new success and failure records for message bodies and requester IPs. Exercise scheduled cleanup with 91-day and 89-day rows and verify budgets and virtual keys survive.
- [x] 7.4 Update `apps/docs/deployment.md` with the proxy path rule, `bun run litellm:restart`, effective settings, override checks and cleanup frequency. Confirm the guide distinguishes the proxy's retention window from CarlNotes billing history.

## 8. Verify the complete change

- [x] 8.1 Run the isolated canary through actual writes, legacy conversion, rotation, a failed workflow, Topic deletion and account closure. Check raw Postgres and proxy rows, indexes, caches, R2 keys, attachment files, inspection objects and standalone WebVTT bytes, Temporal payloads and failures, logs, metrics and traces. Fail on a missing observation.
- [x] 8.2 Pair each marker with an exact authorized read and a denied read. Check unrelated API and MCP results, errors and post-deletion responses. Confirm no ciphertext leaks and no retained Inspection can recover deleted text. Clean fixtures on every outcome.
- [x] 8.3 Run `bun run check`, the read-only `bun run smoke:inspection-encryption` in development and `openspec validate close-stored-data-encryption-gaps --strict`. Record the results and aggregate migration and rotation counts without content or key material.

## Release one verification

- `bun run check` passed with 8,003 tests and 140 Chrome MCP checks. The suite skipped 43 tests. The separate development owner smoke passed all 16 reads.
- The isolated Postgres, Redis and S3-compatible canary encrypted five legacy values and cleared one orphan. Repeating the migration changed neither. A late plaintext write and the test key change yielded 61 database rewrites, one snapshot, one Topic attachment and one WebVTT file. The next pass rewrote zero rows or objects and skipped none. A damaged file blocked both download and rotation.
- The pinned open-source proxy removed the 91-day record and kept the 89-day record, budget and virtual key. Successful calls and a rejected call left the synthetic text and requester address out of the spend records.
- Both OpenSpec changes passed strict validation. Release two awaits deployment and a clean production rotation.
