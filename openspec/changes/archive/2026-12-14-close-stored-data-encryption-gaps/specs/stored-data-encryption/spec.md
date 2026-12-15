# Spec Delta

## ADDED Requirements

### Requirement: Customer content is encrypted from its first release

Every new table, column or object holding customer content or its derivatives SHALL use the encrypted column types or authenticated bytes framing from its first release.
This includes Integrations, messages, Personal sources and code. Each store SHALL join key rotation, deletion and account close.
No summary, cache or search column SHALL keep a plaintext copy. IDs, enums, counts, hashes and times SHALL remain clear.

#### Scenario: A new Integration stores a response and a summary

- **WHEN** the first release stores a customer's Integration record, message and derived summary
- **THEN** all three are ciphertext, and database projections, object names, indexes and caches contain none of their plaintext
- **AND** rotation preserves authorized reads and closing the owning account removes the content

#### Scenario: A new store lacks a key

- **WHEN** the app cannot obtain the current encryption key for a protected write in any environment
- **THEN** it fails without persisting or logging plaintext

### Requirement: Chat room summaries and attachment text are encrypted

CarlNotes SHALL encrypt running team chat room summaries, every Topic's attachment context and other retained copies of attachment text as ciphertext.
During conversion, readers SHALL accept legacy plaintext and encrypted rows. Authorized reads SHALL preserve the same text, scope and ordering.
The migration job SHALL encrypt existing plaintext without adding ciphertext checks and leave authenticated ciphertext intact.

#### Scenario: A message rolls out of a chat room window

- **WHEN** Carl updates the running summary from older messages in a team's own chat room or its chat room on a Topic
- **THEN** both the messages and summary are encrypted, and the next turn receives the same summary through the same message ID
- **AND** clearing the chat room removes its summary and leaves the other teams' chat rooms alone

#### Scenario: Existing rows migrate once

- **GIVEN** plaintext summaries, empty pending contexts, edited contexts, kept chat attachment summaries and previously encrypted values
- **WHEN** the migration job runs twice
- **THEN** the first pass encrypts the plaintext, and the second rewrites nothing
- **AND** a legacy writer can still save text and rotation encrypts that late write

#### Scenario: A reader edits an attachment

- **WHEN** an authorized editor changes ready attachment context on a public, invite or private Topic
- **THEN** the next Scan, eligible chat and Personal sources match use the edited text under the same limits
- **AND** the owner's Topic and MCP reads keep their text while other readers gain no access
- **AND** existing vector storage and matching rules stay unchanged

#### Scenario: A Topic poll includes attachment context

- **WHEN** an owner or admin polls a Topic with extracted context
- **THEN** the authorized page returns the text, the poll cache stores no copy, and the initial page and poll responses use `private, no-store`
- **AND** a reader without that permission sees a null context

### Requirement: Topic attachment files are encrypted before upload

Every Topic attachment SHALL use the snapshot's authenticated bytes framing before reaching object storage.
Only the owner download and authorized processing SHALL recover its original bytes.
Removing the attachment, deleting its Topic or closing its owning account SHALL remove the stored file through the existing object deletion process.

#### Scenario: A public Topic receives a file

- **WHEN** an owner uploads a document or attaches a URL
- **THEN** storage receives ciphertext, extraction sees the original bytes and the owner downloads those bytes with the original filename and canonical type
- **AND** a different reader cannot download the file even if they can open the Topic

#### Scenario: Verification fails

- **WHEN** a protected file or caption fails authentication or needs a missing key
- **THEN** neither processing nor the response stream receives any of its bytes, and diagnostics disclose no content

### Requirement: Non-public repository captions are encrypted before upload

An inspection Podcast Episode whose Inspection Repository was non-public when read SHALL store its WebVTT captions under the application's authenticated bytes framing.
The API SHALL check current access before serving decrypted captions. Audio, video and images SHALL retain R2 encryption and their existing access checks.
Scan and public repository captions SHALL retain their existing storage and playback behavior.

#### Scenario: Repository visibility decides protection

- **WHEN** two invite Topics publish topic videos from a private and a public repository respectively
- **THEN** the private repository's captions are encrypted before upload and the public repository's captions retain their existing format
- **AND** a later change to the repository selection cannot downgrade protection of the earlier script

#### Scenario: Mobile captions remain available

- **WHEN** the API serves the MP4 to an authorized listener
- **THEN** the embedded subtitle track remains with the spoken audio under R2 encryption and seeking stays unchanged

#### Scenario: Playback honors a revoked grant

- **WHEN** a listener with access requests captions
- **THEN** the API serves the original WebVTT with its timing, text and content type, without caching or exposing a storage URL
- **AND** after revocation neither the session nor an earlier play token can recover the captions

### Requirement: A deleted Topic leaves no content in its Inspections

The Topic delete transaction SHALL clear all customer content from its Inspections, including encrypted values.
Only identifiers, operational status and enums, times, counts, usage, costs and report card scores SHALL survive.
A migration SHALL apply the same rule to existing orphaned Inspections. Closing the owner's account SHALL use that same Topic delete before removing rows billed to the account.

#### Scenario: The Topic delete commits

- **WHEN** deletion commits
- **THEN** no retained Inspection contains repository evidence, package changes, fix guidance, commit text, module paths or customer configuration, even under an old key
- **AND** a late worker cannot put them back

#### Scenario: The Topic delete rolls back

- **WHEN** the transaction fails after clearing Inspection content
- **THEN** the original Topic and Inspections remain intact and no new object deletion becomes due

#### Scenario: An earlier deletion left evidence

- **WHEN** the migration encounters live and orphaned Inspections and runs again
- **THEN** only the orphaned rows lose content, and totals and scores stay the same on both passes

### Requirement: LiteLLM expires spend logs after 90 days

LiteLLM SHALL suppress prompt and response storage, requester IP logging in spend records and message logging on success and failure.
The proxy SHALL expire spend log rows older than 90 days at scheduled cleanup. CarlNotes usage records, customer budgets and virtual keys SHALL remain intact.

#### Scenario: A successful call and a rejected call

- **WHEN** the proxy handles requests containing distinctive text and a requester address
- **THEN** neither spend row records the address or message content, and proxy logs contain no message bodies
- **AND** the successful request still reports usage and cost

#### Scenario: The proxy cleans up its spend log

- **GIVEN** spend log rows aged 91 and 89 days
- **WHEN** scheduled cleanup completes
- **THEN** the older row is gone and the newer row remains

## MODIFIED Requirements

### Requirement: A rotation rewrites what another key encrypted

`bun run encryption:rotate` SHALL encrypt again under the ring's first key every encrypted row and object that another
key encrypted, in batches. It SHALL also encrypt legacy plaintext snapshots, checkpoints, Topic attachment files and non-public repository captions.
Rotation SHALL resume safely, report unresolved skips, preserve concurrent edits and deletes, and rewrite nothing on a second completed pass.

#### Scenario: Nothing is left under the old key

- **GIVEN** rows and objects under key `1` and a ring of `2:<new key>,1:<old key>`
- **WHEN** the rotation finishes
- **THEN** no row or object names key `1` or reads `enc1:`, and a second run reports zero rewritten

#### Scenario: An old snapshot is encrypted

- **GIVEN** a snapshot stored before this change
- **WHEN** the rotation finishes
- **THEN** the object starts with the `enc2:` marker and the next Inspection reads it

#### Scenario: Older uploads remain usable during rotation

- **GIVEN** legacy files, private captions and values protected by a previous key
- **WHEN** rotation stops and resumes
- **THEN** authorized reads work throughout, all eligible values end under the first key, and public captions and unrelated media remain untouched

#### Scenario: A file changes during rotation

- **WHEN** a render replaces a file or a deletion removes it after rotation reads it
- **THEN** rotation reports the conflict and neither overwrites the replacement nor recreates the deleted object

### Requirement: New inspection data participates in rotation

The encryption registry SHALL cover repository maps and notes, repository memories, corrections, fix guidance, private repository metadata, protected media metadata and customer credentials. Every covered store SHALL enforce ciphertext at rest and participate in rotation and deletion.

#### Scenario: Rotation

- **WHEN** records and objects exist under the previous key
- **THEN** rotate, verify authorized reads and confirm a second pass rewrites nothing without exposing raw content or secrets

#### Scenario: Storage inspection

- **WHEN** a private repository and account use distinctive canary text
- **THEN** find no plaintext in database projections, object names, indexes, metrics, traces, error responses or workflow payloads

#### Scenario: The storage canary covers summaries, attachments, private scripts and deleted Inspections

- **GIVEN** distinct markers in an older team chat message, a Topic attachment, a non-public repository's spoken script and another Topic's Inspection evidence
- **WHEN** the app writes, reads, rotates and deletes the test data
- **THEN** raw Postgres, R2 attachment and standalone caption bytes, inspection objects and object keys, Temporal histories and failures, logs, traces, metrics, caches and search projections disclose none of the markers
- **AND** only intended authorized API and MCP reads and internal consumers recover their respective markers before deletion
- **AND** unrelated, unauthorized, error and post-deletion responses contain neither markers nor ciphertext
- **AND** the retained Inspection has no recoverable content and still accounts for its cost

#### Scenario: Cleanup

- **WHEN** a private Topic is deleted or an account closes
- **THEN** purge its scoped snapshots, checkpoints, derived data and credentials as applicable without deleting another owner’s data
