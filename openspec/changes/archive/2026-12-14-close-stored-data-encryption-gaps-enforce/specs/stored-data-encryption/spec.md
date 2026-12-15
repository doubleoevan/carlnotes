# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: A rotation rewrites what another key encrypted

`bun run encryption:rotate` SHALL encrypt again under the ring's first key every encrypted row and object that another
key encrypted, in batches. It SHALL also encrypt legacy plaintext snapshots and checkpoints.
Release one SHALL convert plaintext Topic attachments and protected standalone captions. Once enforcement starts, rotation SHALL stop on an unframed or unauthenticated protected file without replacing it.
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

- **GIVEN** Topic attachments, protected captions and values encrypted under a retained key
- **WHEN** rotation stops and resumes
- **THEN** authorized reads work throughout, all eligible values end under the first key, and public captions and unrelated media remain untouched

#### Scenario: A file changes during rotation

- **WHEN** a render replaces a file or a deletion removes it after rotation reads it
- **THEN** rotation reports the conflict and neither overwrites the replacement nor recreates the deleted object

### Requirement: Chat room summaries and attachment text are encrypted

CarlNotes SHALL encrypt running team chat room summaries, every Topic's attachment context and other retained copies of attachment text as ciphertext.
During conversion, readers SHALL accept legacy plaintext and encrypted rows. Authorized reads SHALL preserve the same text, scope and ordering.
The release-one migration SHALL encrypt existing plaintext without adding ciphertext checks and leave authenticated ciphertext intact.
The release-two migration and subsequent rotations SHALL authenticate every non-null value in these five columns and stop on plaintext or failed authentication.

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
