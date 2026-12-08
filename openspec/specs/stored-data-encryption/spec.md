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

`bun run encryption:rotate` SHALL encrypt again under the ring's first key every encrypted row and object that another
key encrypted, and every inspection object stored before this change, in batches, so a retired key can leave the ring. A
run SHALL be safe to stop and start again, and a second run SHALL rewrite nothing.

#### Scenario: Nothing is left under the old key

- **GIVEN** rows and objects under key `1` and a ring of `2:<new key>,1:<old key>`
- **WHEN** the rotation finishes
- **THEN** no row or object names key `1` or reads `enc1:`, and a second run reports zero rewritten

#### Scenario: An old snapshot is encrypted

- **GIVEN** a snapshot stored before this change
- **WHEN** the rotation finishes
- **THEN** the object starts with the `enc2:` marker and the next Inspection reads it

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

The encryption registry SHALL cover repository maps and notes, repository memories, corrections, fix guidance, private repository metadata, protected media metadata and customer credentials. Enforce ciphertext at rest and include new object locations in rotation and deletion.

#### Scenario: Rotation

- **WHEN** records and objects exist under the previous key
- **THEN** rotate, verify authorized reads and confirm a second pass rewrites nothing without exposing raw content or secrets

#### Scenario: Storage inspection

- **WHEN** a private repository and account use distinctive canary text
- **THEN** find no plaintext in database projections, object names, indexes, metrics, traces, error responses or workflow payloads

#### Scenario: Cleanup

- **WHEN** a private Topic is deleted or an account closes
- **THEN** purge its scoped snapshots, checkpoints, derived data and credentials as applicable without deleting another owner’s data

### Requirement: No extra model transcripts are retained

The system SHALL keep operational usage separate from content and suppress provider payload logs. It SHALL disclose retained evidence and temporary encrypted recovery artifacts and their lifetimes.

#### Scenario: A call fails

- **WHEN** a provider response includes the input or an authorization value
- **THEN** retain only safe diagnostics and no additional request or response transcript
