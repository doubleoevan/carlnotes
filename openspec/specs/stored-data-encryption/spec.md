# stored-data-encryption Specification

## Purpose
Keeps what the app stores from a repository, a podcast episode, a chat, or a Personal source unreadable to anyone who
holds a database URL, a backup, an object storage key, or Temporal's history, under keys that can rotate.

## Requirements

### Requirement: An encrypted value names its key

A value the app encrypts SHALL be AES-256-GCM ciphertext under a fresh nonce, stored after the marker
`enc2:<keyId>:`, where the key id names the key that encrypted it. The key id SHALL be authenticated with the
ciphertext, so a value whose key id was changed SHALL fail to decrypt. A value that fails to decrypt SHALL never return
any of its text.

#### Scenario: A new value names the current key

- **GIVEN** a key ring whose first key has the id `2`
- **WHEN** the app encrypts a finding's mechanism
- **THEN** the stored value starts with `enc2:2:` and holds none of the mechanism's text

#### Scenario: A relabeled value fails

- **WHEN** a stored `enc2:2:` value is changed to read `enc2:1:` with the same ciphertext
- **THEN** it fails to decrypt even if key `1` is in the ring

### Requirement: The key ring comes from ENCRYPTION_KEYS

`ENCRYPTION_KEYS` SHALL list the keys as comma-separated `<keyId>:<base64>` entries, each key 32 bytes. The first entry
SHALL encrypt every new value and every entry SHALL decrypt. A malformed entry, a repeated id, or a key of another size
SHALL fail the process the first time it reads the ring. A process that finds `CHAT_TEXT_KEY` set and `ENCRYPTION_KEYS`
unset SHALL fail and say to move that key into `ENCRYPTION_KEYS` as key `1`.

#### Scenario: A retired key still decrypts

- **GIVEN** `ENCRYPTION_KEYS` of `2:<new key>,1:<old key>`
- **WHEN** a value encrypted under key `1` is read
- **THEN** it decrypts, and a value written now names key `2`

#### Scenario: A short key fails loudly

- **WHEN** an entry's key decodes to 16 bytes
- **THEN** the process fails at its first encryption or decryption and stores nothing

#### Scenario: The old variable alone fails

- **WHEN** a process starts with `CHAT_TEXT_KEY` set and no `ENCRYPTION_KEYS`
- **THEN** it fails with a message that names `ENCRYPTION_KEYS` and key `1`

### Requirement: An enc1 value is key 1's

A value stored before this change, marked `enc1:`, SHALL decrypt under the key with the id `1`, and every check that
accepts ciphertext SHALL accept both markers, so chat text and Personal sources written before key ids still read.

#### Scenario: An old chat turn still reads

- **GIVEN** a chat turn stored as `enc1:` and `ENCRYPTION_KEYS` that lists key `1`
- **WHEN** its chat is replayed
- **THEN** the turn's text reads as it was written

### Requirement: A rotation rewrites what another key encrypted

`bun run encryption:rotate` SHALL re-encrypt all rows and objects from other keys under the first key in batches and encrypt legacy plaintext snapshots and checkpoints.
Release one SHALL convert plaintext Topic files and protected standalone captions. After enforcement, rotation SHALL stop on unframed or unauthenticated protected files without replacing them.
It SHALL resume safely, report skips, preserve concurrent edits and deletes, and rewrite nothing on a second pass.

#### Scenario: Nothing is left under the old key

- **GIVEN** rows and objects under key `1` and a ring of `2:<new key>,1:<old key>`
- **WHEN** the rotation finishes
- **THEN** no row or object names key `1` or reads `enc1:`, and a second run reports zero rewritten

#### Scenario: An old snapshot is encrypted

- **GIVEN** a snapshot stored before this change
- **WHEN** the rotation finishes
- **THEN** the object starts with the `enc2:` marker and the next Inspection reads it

#### Scenario: Older uploads remain usable during rotation

- **GIVEN** Topic attachments, protected captions and values encrypted under a retained key
- **WHEN** rotation stops and resumes
- **THEN** authorized reads work throughout, all eligible values end under the first key, and public captions and unrelated media remain untouched

#### Scenario: A file changes during rotation

- **WHEN** a render replaces a file or a deletion removes it after rotation reads it
- **THEN** rotation reports the conflict and neither overwrites the replacement nor recreates the deleted object

### Requirement: An inspection's text is stored as ciphertext

A finding's file path, symbol, mechanism, fix, fix sketch, title, and note, a field note's text, a finding rating's
note, a field note feedback's note, a finding event's reason, and an inspection's commit subject SHALL be stored
encrypted, and the database SHALL reject a plaintext value in any of them. Every read SHALL return the same text it
returned before.

#### Scenario: A stored finding holds no code

- **WHEN** an Inspection stores a finding whose fix sketch holds code
- **THEN** a database console reads only `enc2:` values in its text columns, and the issues list shows the fix sketch

#### Scenario: A plaintext write is refused

- **WHEN** a statement writes a field note's text without encrypting it
- **THEN** the database rejects the row

### Requirement: Existing inspection and podcast rows are encrypted by the migration job

Before its migrations add the checks that reject plaintext, the migration job SHALL encrypt every plaintext value
already stored in the columns this change encrypts. A value already encrypted SHALL be left as it is.

#### Scenario: A database with old findings migrates

- **GIVEN** a database with plaintext findings and podcast episode scripts
- **WHEN** the migration job runs
- **THEN** every one of those values is ciphertext and the job's migrations apply

### Requirement: An inspection's objects are encrypted before upload

A repository snapshot and a finding pass's checkpoint SHALL be encrypted before they reach object storage and decrypted
after they are read. An object stored before this change SHALL still read until the rotation rewrites it.

#### Scenario: A snapshot is ciphertext in the bucket

- **WHEN** an Inspection stores a repository's snapshot
- **THEN** the object in the bucket starts with the `enc2:` marker and holds no file's text

#### Scenario: An old checkpoint still resumes

- **GIVEN** a finding pass's checkpoint stored before this change
- **WHEN** its Inspection resumes
- **THEN** the finding pass continues from the checkpoint and the next write stores it encrypted

### Requirement: A podcast episode's text is stored as ciphertext

Every podcast episode's script, inspection visuals, and image prompt, each chapter's title and source url, and each
film's image prompt SHALL be stored encrypted, and the database SHALL reject a plaintext value in any of them. For private repositories the episode title and description SHALL also be encrypted and excluded from search. Other searchable titles and descriptions stay plaintext.

#### Scenario: A script is ciphertext and the player reads it

- **WHEN** a podcast episode is published
- **THEN** its stored script is an `enc2:` value, and its page shows the same chapters and lines as before

#### Scenario: The site search still finds a title

- **WHEN** a reader searches for words in a published searchable public podcast episode's title
- **THEN** the site search returns that podcast episode as it did before

#### Scenario: A private episode title is protected

- **WHEN** an installed private repository publishes an episode
- **THEN** only authorized playback can recover the protected title and description, and search holds neither

### Requirement: Temporal payloads are encrypted

Every workflow's and activity's inputs and results, its memo, and its failure messages and stack traces SHALL be
encrypted before they reach Temporal and decrypted by the worker and the client. A payload stored before this change
SHALL still decode, so a workflow that was running at the deploy goes on.

#### Scenario: An inspection's context is ciphertext in its history

- **WHEN** an Inspection reads its repository's README into its context
- **THEN** the workflow's history in Temporal holds the context only as ciphertext

#### Scenario: A running workflow survives the deploy

- **GIVEN** a workflow started before the deploy with plaintext payloads
- **WHEN** a worker with the codec picks it up
- **THEN** it decodes the old payloads and finishes

### Requirement: Encryption without a key fails loudly

A write that this change encrypts SHALL fail if the key ring is empty, in every environment, so no inspection, podcast
episode, or Temporal payload is ever stored as plaintext for want of a key.

#### Scenario: A worker with no keys

- **WHEN** a worker with no `ENCRYPTION_KEYS` starts a workflow
- **THEN** the start fails with an error that names `ENCRYPTION_KEYS`, and nothing reaches Temporal

### Requirement: A private repository's snapshot belongs to its Topic

The snapshot of a repository that is not public SHALL be stored under its Topic, so no other Topic reads it, and the
Topic's delete and its owner's account close SHALL delete it. A public repository's snapshot SHALL stay shared by the
Topics that inspect that repository.

#### Scenario: Two owners inspect one private repository

- **WHEN** two owners' Topics inspect the same private repository at the same commit
- **THEN** each Inspection reads its own snapshot

#### Scenario: The Topic's delete takes its snapshot

- **WHEN** the owner deletes a private repository's inspection Topic
- **THEN** its snapshots are deleted with its checkpoints

### Requirement: A private repository's podcast episodes are not embedded

A podcast episode of an inspection whose repository is not public SHALL store no embedding, so nothing derived from its
code is stored in a form that cannot be encrypted.

#### Scenario: A private repository's podcast episode is published

- **WHEN** a private repository's inspection podcast episode is published
- **THEN** no podcast episode vector is stored for it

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

### Requirement: No extra model transcripts are retained

The system SHALL keep operational usage separate from content and suppress provider payload logs. It SHALL disclose retained evidence and temporary encrypted recovery artifacts and their lifetimes.

#### Scenario: A call fails

- **WHEN** a provider response includes the input or an authorization value
- **THEN** retain only safe diagnostics and no additional request or response transcript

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

CarlNotes SHALL encrypt team chat room summaries, every Topic's attachment context and all other stored copies of attachment text.
Release one SHALL read both formats and migrate only plaintext without adding checks. Authorized reads SHALL preserve text, scope and order.
The release-two migration and later rotations SHALL authenticate every non-null value in all five columns and stop on plaintext or failed authentication.

#### Scenario: A message rolls out of a chat room window

- **WHEN** Carl updates the running summary from older messages in a team's own chat room or its chat room on a Topic
- **THEN** both the messages and summary are encrypted, and the next turn receives the same summary through the same message ID
- **AND** clearing the chat room removes its summary and leaves the other teams' chat rooms alone

#### Scenario: Existing rows migrate once

- **GIVEN** plaintext summaries, empty pending contexts, edited contexts, kept chat attachment summaries and previously encrypted values
- **WHEN** the release-one migration job runs twice
- **THEN** the first pass encrypts the plaintext, and the second rewrites nothing
- **AND** a legacy writer can still save text and release-one rotation encrypts that late write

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

### Requirement: Enforce storage formats after conversion

Once all writers encrypt and a complete production rotation records zero rewrites, zero orphan repairs and zero skipped objects, CarlNotes SHALL validate ciphertext checks on all five converted text columns and require authenticated encrypted values on their reads, Topic file reads and protected standalone caption reads.

#### Scenario: A writer sends plaintext after enforcement
- **WHEN** a writer supplies plaintext, including empty text, for a chat room summary, Topic attachment context, chat attachment context or raw text, or chat room attachment context
- **THEN** Postgres rejects the write, accepts null where previously nullable and supplies no plaintext default

#### Scenario: A stored file lacks a valid frame
- **WHEN** an authorized reader requests an unframed or unauthenticated Topic attachment or protected standalone WebVTT
- **THEN** the request fails before any file bytes are sent and processing does not consume the file

#### Scenario: An older key is still available
- **WHEN** a converted record or file authenticates under a retained key
- **THEN** authorized reads return the original value, and rotation can re-encrypt it under the current key

#### Scenario: A conversion is incomplete
- **WHEN** an older writer remains or rotation reports rewrites, orphan repairs, skipped objects or an error
- **THEN** deployment stays on release one and enforcement waits for a clean pass
