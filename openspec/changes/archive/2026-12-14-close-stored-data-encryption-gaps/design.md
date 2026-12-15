# Design

## Context

The [proposal](proposal.md) closes gaps in the [CarlNotes Trust plan](https://app.notion.com/p/43662400378d8164be82ffd1491410d1).
A stored value needs protection at each place CarlNotes copies it.
The existing Drizzle types handle mapped reads. SQL expressions, R2 downloads, SDK telemetry and the proxy each have separate behavior.

The release pipeline runs `packages/db/migrate.ts` before deploying services.
The API, main worker, topic video worker and Inspection worker can therefore read different formats during a rollout.
LiteLLM deploys separately.

## Goals / Non-Goals

- Recover the same authorized text, file bytes, player behavior and Topic matches before and after rotation.
- Preserve the current key ring, authenticated framing, Temporal codec, permission checks and pending object deletion process.
- Keep existing vectors, public search behavior, public repository captions and Scan captions unchanged.
- Keep R2's encryption for audio, video and images. Preserve existing retention for snapshots, checkpoints, backups and Temporal history.
- Limit the historical Inspection cleanup to `inspections` rows. Existing Podcast Episode and chapter retention follows `domain-schema`.
- Leave prompt wording, model selection, notification routing and customer-facing Trust copy to their existing owners.

## Decisions

### 1. Encrypt on the mapped write and read complete values

Use a transitional variant of `encryptedText` for the five columns in `packages/db/schema/chat.ts` and `topics.ts`.
Register each column once in `ENCRYPTED_TYPE_COLUMNS`. Its inclusion in `ENCRYPTED_COLUMNS` supplies rotation.

| Column | Write and read contract |
| --- | --- |
| `room_summaries.summary` | Keep both insert and conflict update in `roomQuestion.ts` mapped. Preserve the Topic and Team key, null Topic, clipping, lock and message cursor. |
| `attachments.context` | Keep the SQL default for older replicas until enforcement. Supply an empty string through the mapped insert. Protect verbatim text, tables, summaries, image descriptions and edits. |
| `chat_attachments.context` | Apply the same rule to the additional plaintext summary in `apps/api/chat/attachments.ts`, including the empty case. Keep the private chat scope in `chat/retrieve.ts`. |

The physical chat message table is `room_messages`. Its content, `chat_attachments.raw_text` and `room_attachments.context` already use chat encryption and rotation.
Preserve the chat message codec. For attachment text, send all new writes through the mapped types.
Remove duplicate registry entries and manual encryption and decryption at those call sites. Keep null raw text for file-only rows.
Migrate legacy copies before enforcing checks. Preserve the existing chat room length estimate and verify a single decryption recovers the text.
Keep protected content out of stored error strings, keys, search fields and visitor caches.
An owner or admin can read extracted context in a Topic poll. Change the poll cache version and skip Redis writes
whenever the response includes attachment context. Send `private, no-store` on these pages and polls. A reader who receives only null contexts can still use the cache.

The existing pre-migration filter recognizes ciphertext by prefix. A pasted document can start with that same prefix.
For the affected columns, verify apparent ciphertext with the ring before skipping it.
Treat known original plaintext as text even when it resembles a marker. Stop on ambiguous rows and resolve provenance before retrying.
Never re-encrypt a failed authentication result as plaintext.

`personalSources/matchTopics.ts` currently slices and joins `attachments.context` in SQL.
That would truncate ciphertext and bypass the decoder. Select eligible Topics first.
Within the same consistent read, page through mapped ready attachments for those IDs in Topic, filename and ID order.
Join with newlines in memory. Preserve PostgreSQL character limits, including supplementary Unicode characters, both per attachment and across the joined string.
Apply this to scoring and the final permission and content recheck. Bound each page and stop collecting at `TOPIC_MATCH_TEXT_CHARS`.
Keep matching inputs transient. Test the owner page, chat, MCP, Scan context, edits and attachment processing alongside matching.

### 2. Protect objects at the call sites that know their contents

Use `encryptPrivateBytes` and `decryptPrivateBytes` in `packages/server/privateBytes.ts`.
The same `enc2:<keyId>:` frame protects snapshots. A blanket change to `attachmentStream` would also affect avatars, audio and unrelated objects.

- In `packages/pipeline/attach.ts`, validate the original file and Topic, then encrypt before `uploadAttachment`. URL ingestion already joins this path.
  Keep the canonical type and original byte count. Preserve the pending key before upload and its transactional adoption or cleanup on failure.
- In `processAttachmentActivities.ts`, authenticate before extraction or image conversion.
  In `apps/api/topic/attachments.ts`, resolve the owner before opening storage. Return a private, non-cacheable stream with the existing filename and file headers.
- In `topicVideoInputs.ts`, classify an inspection Podcast Episode by joining `episodes.inspection_id` to `inspections.repository_visibility`.
  Use the visibility at the time of that Inspection. Topic visibility, the current repository selection and the presence of visuals answer different questions.
  Require positive public provenance for a public exception. Treat missing inspection provenance as protected.
- Pass that decision to `renderTopicVideo.ts` and `topicVideoRows.ts` for initial renders and replacements.
  Encrypt the completed WebVTT before upload under the actual version and attempt key. Preserve cancellation and pending deletion.
  Rebuilds that reuse the same WebVTT keep its protection.
- In `apps/api/podcast/topicVideoRoutes.ts`, check the episode and ready file before opening the object.
  Serve verified text as `text/vtt; charset=utf-8`. Preserve private no-store, HEAD, JSON, play-token expiry, revocation and MCP origin handling.
  Protected media always resolves to an access-checked API URL. Reject a missing grant before reading R2. News uses Scan chapters only.

The snapshot format authenticates a whole object. Bound input before buffering. Use the 10 MiB attachment limit for a standalone WebVTT file too. Allow only the framing overhead above that limit on reads.
Release a response stream only after verification. A missing key, malformed frame or invalid tag fails without returning partial bytes.
Use explicit storage format metadata written with new and rotated objects. Limit raw compatibility to legacy objects during conversion.
An old upload can itself start with `enc2:`. Use original byte length and trusted legacy provenance to distinguish raw files from frames.
Never use a decryption error as permission to send raw bytes.

Keep the embedded `mov_text` track unchanged. It presents the same words as the MP4 audio and uses the same access check and R2 encryption.
Mobile uses this track for captions. Only the standalone WebVTT file needs application encryption and the R2 script canary.
Do not modify the media streams or their range handling.

### 3. Extend the existing rotation and deletion mechanisms

`packages/db/encryptedObjects.ts` currently lists snapshots and checkpoints.
Extend `scripts/rotate-encryption-keys.ts` with bounded pages of live pending and ready attachment keys and protected caption keys.
Use persisted keys, including older render versions and attempt suffixes. Exclude failed uploads whose objects were deleted and episodes detached by deletion.
Check replaced, abandoned and pending versions through the deletion queue. Never recreate an object awaiting deletion.

For small objects, take bytes and ETag from one read. Preserve content type and write format metadata on conditional replacement with `If-Match`.
Authenticate existing frames and skip current-key values. Encrypt legacy plaintext once. Retain the busy checkpoint rule.
Report only aggregate rewritten, current and skipped counts by kind. Missing versions, contention and changed ETags require another pass. Authentication failures stop rotation.

### 4. Retain only the accounting record

In `packages/pipeline/topicDeletion.ts`, lock the Topic before collecting keys and changing its Inspections in `deleteTopicWithDeferredCleanup`.
Clear content by Topic ID before deleting the Topic. The existing foreign key then clears `topic_id`.
Keep the same transaction for pending keys, featured orders and deletion. A later cleanup job would leave readable evidence if it failed.

| Treatment | Fields in `inspections` |
| --- | --- |
| Set to SQL null | `read_evidence`, `upgrade_rows` (`inspectionPackageChanges`, including fix guidance), `commit_subject`, `private_module_paths`, `module_paths`, `provider_model_id`, `read_alias`, `read_reasons`, `commit_sha`, `confirmed_commit_sha`, `base_commit_sha` |
| Replace identifying text | Use the existing neutral `selected` placeholder for required `github_owner`. Keep only validated operational codes for failure, pause, provider and visibility. |
| Retain | Row, owner and starter IDs, kind, trigger, status, stage, payer, operational enums and flags, timestamps, credential version, byte and line counts, estimates, holds and costs |
| Retain by shape | Finding counts, numeric usage, overall and subject scores, subject codes, grading status and counts. Exclude arbitrary JSON fields, prose and evidence. |

Keep `updated_at` unchanged during cleanup. Test every schema column against this list so a new field requires a retention decision.
A one-time migration applies the same projection to rows with null `topic_id` and runs again during rotation to catch older replicas.
Keep commit hashes clear on live rows. Clear all three on deletion since they link back to the repository and billing needs none of them.
Enforce the rule on subsequent writes. Guard content updates by the original Topic ID, including pinning, evidence and package changes.
Allow legitimate usage and status updates from settlement and the reaper. Test a concurrent start, a late write and a rolled-back delete.
`closeAccountActivities.ts` already calls this function. Deleting the billed user still cascades the retained rows.
A departing member's starter reference clears without erasing another owner's Inspection.

### 5. Limit logging at both ends of model calls

Set these values in the existing sections of `litellm-config.yaml`.

```yaml
general_settings:
  store_prompts_in_spend_logs: false
  disable_requester_ip_address_logging: true
  maximum_spend_logs_retention_period: "90d"
litellm_settings:
  turn_off_message_logging: true
```

Use the proxy scheduler. The pinned `litellm-database:v1.106.4` [registers cleanup in the open-source server](https://github.com/BerriAI/litellm/blob/v1.106.4/litellm/proxy/proxy_server.py#L10350-L10397).
Its [cleanup implementation](https://github.com/BerriAI/litellm/blob/v1.106.4/litellm/proxy/db/db_transaction_queue/spend_log_cleanup.py#L458-L468) deletes expired spend rows by `startTime` without an enterprise license check.
This avoids giving the CarlNotes sweep access to the separate LiteLLM database.
The [default interval](https://github.com/BerriAI/litellm/blob/v1.106.4/litellm/proxy/proxy_server.py#L10377-L10391) is daily with jitter. Check for a backlog after cleanup.
Check effective settings on each replica, including saved overrides and the [prompt storage environment fallback](https://github.com/BerriAI/litellm/blob/v1.106.4/litellm/proxy/spend_tracking/spend_tracking_utils.py#L1598-L1613).
These flags affect new records. Existing spend rows age out under the same cutoff.

Proxy controls cannot suppress application traces. Use the existing `PRIVATE_MODEL_OPTIONS` for calls containing chat room text, attachment extracts or protected scripts.
Follow the data through chat, attachment summarization, suggestions and Scan context consumers.
Keep content out of provider errors, failure strings, traces and analytics while preserving usage and costs.
Keep the same model inputs, prompt fences and budgets.

## Risks / Trade-offs

- **Old replicas cannot read new ciphertext.** Drain them promptly. Reconcile any late plaintext writes during rotation.
- **Backfills can race deletion.** Conditional writes, immutable replacement keys and pending deletes let the current owner of the row win.
- **A marker search alone can pass when a read is broken.** Pair each absence check with a successful authorized read and a denial. After deletion assert the fields themselves are empty.

## Migration Plan

1. **Release one** ships dual readers, encrypted writes, the migration job, deletion policy, rotation, telemetry and LiteLLM settings together.
   Keep SQL defaults and add no ciphertext checks. Test fresh and upgraded databases. Verify keys across all services before migration.
   Drain the previous build, check proxy settings, then repeat `bun run encryption:rotate:prd` until there are zero rewrites, zero orphan repairs and zero skipped objects.
   Check authorized reads, deletion and spend. Record both releases in `apps/docs/deployment.md`.
2. **Release two** is `close-stored-data-encryption-gaps-enforce`. Apply only after release one is deployed and rotation is clean.
   Remove plaintext defaults, add and validate ciphertext checks and retire transitional plaintext reads. Keep authenticated historical key support.

Roll back only to a build that reads all written formats and honors the active checks. Stop conversion on error, retain both keys and fix forward.
No rollback restores deleted content or writes plaintext. Keep prior keys until workflows, retained histories, archives and backups no longer need them.
