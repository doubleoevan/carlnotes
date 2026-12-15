# Proposal

## Why

CarlNotes encrypts chat messages and scripts, yet a chat room summary or captions file can reveal the same words.
Topic attachments also remain readable in storage, and deleted Topics leave repository evidence in rows kept for billing.

## What Changes

- Encrypt running team chat room summaries, Topic attachment context on every Topic, and other stored copies of attachment text, including kept chat summaries.
- Encrypt Topic attachment files and WebVTT captions for non-public repositories before upload.
  Keep the embedded subtitle track with the MP4 under R2 encryption. Preserve downloads, processing, playback and seeking.
- Read both formats and encrypt existing text in release one. Defer checks and strict readers to `close-stored-data-encryption-gaps-enforce`. Extend key rotation to cover the new columns and both kinds of stored files, including older uploads.
- Clear repository content from every Inspection in the Topic delete transaction and from existing orphaned rows. Preserve accounting, status, counts and scores. Use the same deletion path on account close.
- Disable LiteLLM prompt, message and requester IP logging. Expire proxy spend logs after 90 days.
- Require encryption, rotation and deletion when a new store of customer content first ships. Test for plaintext copies across storage, telemetry and unintended responses.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stored-data-encryption` covers new and existing customer content, rotation, deletion, the storage canary and proxy retention.
- `topic-attachments` replaces the raw upload requirement for files and fetched pages while preserving the original bytes for readers.
- `domain-schema` specifies encrypted attachment defaults and chat room summaries. It limits how long an Inspection keeps the repository details it copied.

## Impact

This implements [CarlNotes Trust](https://app.notion.com/p/43662400378d81528c23d7a61368ea19), [item 68.09](https://app.notion.com/p/43662400378d8164be82ffd1491410d1).
It affects the Drizzle schema and migration job, R2, the API, attachment and topic video workers, Topic matching, model telemetry, key rotation and LiteLLM.
The deployment guide and server agent guide will document the cutover and verification.
Existing permissions, API shapes, vectors and provider encryption for audio, video and images stay in place.
Clearing orphaned content is irreversible.
