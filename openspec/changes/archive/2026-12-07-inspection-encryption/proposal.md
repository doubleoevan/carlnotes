# Proposal

## Why

Inspections will read private repositories, and today everything an inspection stores is plaintext to anyone holding a
database URL, a backup, or the R2 keys. Neon and R2 encrypt at rest with their own keys, but chat and Personal sources
are the only data the app encrypts itself, under one key that cannot rotate because no stored value says which key
encrypted it. This change encrypts what an inspection stores before private repositories arrive.

## What Changes

- **A key ring with key ids.** `ENCRYPTION_KEYS` replaces `CHAT_TEXT_KEY` with a list of keys, each with an id, the
  first encrypting new values. A new value reads `enc2:<keyId>:…`, an `enc1:` value is key `1`'s, and every reader
  takes both. **BREAKING** for a deploy: an environment sets `ENCRYPTION_KEYS` to `1:<its CHAT_TEXT_KEY>` first.
- **A key rotation.** `bun run encryption:rotate` rewrites every encrypted row and object that another key encrypted,
  so a retired key can be removed.
- **Encrypted inspection rows.** A finding's file path, symbol, mechanism, fix, fix sketch, title, and note, a field
  note's text, a rating's and a field note feedback's note, a finding event's reason, and an inspection's commit subject
  are stored as ciphertext, with a check constraint that rejects plaintext. Existing rows are encrypted by the migration
  job.
- **Encrypted inspection objects.** The repository snapshot and the finding pass's checkpoint in R2 are encrypted before
  upload. Existing objects are encrypted by the rotation script.
- **Encrypted podcast episode text.** A podcast episode's script, inspection visuals, and image prompt, a chapter's
  title and source url, and a film's image prompt are stored as ciphertext for every podcast episode.
- **Encrypted Temporal payloads.** A payload codec encrypts every workflow's inputs, results, and failure messages
  before they reach Temporal's history.
- **A private repository's own snapshot and no embeddings.** A snapshot of a repository that is not public belongs to
  its Topic, so no other owner's Topic reads it and the Topic's delete deletes it, and its podcast episodes are not
  embedded.
- **What stays in the clear, said once.** Ids, counts, enums, hashes, and times, the repository's owner, name, branch,
  module paths, and commits, a Topic's name, description, and tags, a podcast episode's title and description, which
  the site search matches in SQL, and the media in R2, which keeps R2's encryption behind the existing access checks.

## Capabilities

### New Capabilities

- `stored-data-encryption`: the key ring and the ciphertext format, the rotation, the encrypted inspection rows and
  objects, the encrypted podcast episode text, the Temporal payload codec, a private repository's snapshot and
  embeddings, and what stays in the clear.

### Modified Capabilities

- `project-docs`: the deployment guide's Recovery section names `ENCRYPTION_KEYS` where it named `CHAT_TEXT_KEY`.

## Impact

- `packages/server/privateText.ts` and a new key ring module and byte encryption beside it;
  `apps/api/chat/encryption.ts` for the `enc2:` prefix and its length estimate
- `packages/db/schema/columns.ts` for the encrypted column types, `inspections.ts`, `podcast.ts`, and
  `personalSources.ts` for the check constraints, `packages/db/migrate.ts` for the step that encrypts existing rows
- `packages/pipeline/inspections/inspectionSnapshot.ts`, `inspectionCheckpoint.ts`,
  `packages/db/inspectionObjectKeys.ts`
- `packages/pipeline/temporalClient.ts`, `apps/worker/temporalWorkers.ts`, and a payload codec and failure converter
- the podcast episode embedding for a private repository
- `scripts/` for the rotation, the root `package.json`, `.env.example`, `README.md`, `apps/docs/deployment.md`,
  `apps/docs/personal-sources-rollout.md`, `packages/server/AGENTS.md`, and the Doppler configs, which are the owner's
  to change
