# Design

## Context

`packages/server/privateText.ts` encrypts with AES-256-GCM under `CHAT_TEXT_KEY` and stores `enc1:` followed by the
base64 nonce, tag, and ciphertext. Chat calls it through `apps/api/chat/encryption.ts`, which stores plaintext with no
key and reads an unmarked value as plaintext. Personal sources call it directly, and six check constraints in
`packages/db/schema/personalSources.ts` accept only `enc1:`. Nothing in a value says which key wrote it.

An inspection writes its text to plain `text` and `jsonb` columns, and its snapshot and checkpoint to R2 through
`uploadAttachment` as plain bytes. No query filters, orders, or matches on that text: the one filter is
`isNull(inspection_findings.title)`. The Temporal client and workers use the default data converter, so the context an
Inspection reads, which holds the README and release notes, and each written podcast chapter reach Temporal's history
as plaintext. Media reaches the browser through presigned R2 urls that the player reads with range requests. A
repository that is not public is refused today with `notPublic`, so this change prepares the storage and lets no private
repository in.

## Goals / Non-Goals

**Goals:**

- Every value an inspection or a podcast episode stores from a repository's code is ciphertext under a key the app
  holds, in Postgres, in R2, and in Temporal.
- One key ring and one format for every encrypted value, chat and Personal sources included, with a rotation.

**Non-Goals:**

- Allowing private repositories. The change that does decides a private repository's Topic visibility and whether its
  podcast episode's title and description leave the site search.
- Encrypting media in the app. Audio, captions, films, code stills, and images keep R2's encryption behind the access
  check that presigns their urls.
- Per-team keys, a key management service, and crypto-shredding.
- What a model provider keeps of a request, Resend's copy of a sent email, and a Temporal codec server for its UI.

## Decisions

### D1. One key ring and one format

Every encrypted value is `enc2:<keyId>:` followed by the nonce, tag, and ciphertext, base64 in a column and raw bytes in
an object or a Temporal payload. The marker is the AES-GCM additional data, so a changed key id fails the tag check.
`ENCRYPTION_KEYS` holds the ring as `<keyId>:<base64>` entries, and the first one encrypts. Rejected: a key for each
feature, which multiplies the secrets an owner must keep, and a key management service, which adds a network call to
every read for a rotation the ring already gives.

### D2. ENCRYPTION_KEYS replaces CHAT_TEXT_KEY, and enc1 is key 1

An `enc1:` value decrypts under key `1`, so the first deploy sets `ENCRYPTION_KEYS` to `1:<the CHAT_TEXT_KEY value>`
and nothing is rewritten. A process with `CHAT_TEXT_KEY` and no `ENCRYPTION_KEYS` fails, so a deploy that forgets the
move fails before it writes. Rejected: reading `CHAT_TEXT_KEY` as key `1` beside the ring, which keeps two variables for
one ring. Chat keeps its keyless self-host for its own text: with no ring it stores plaintext as it does today. Every
write this change adds fails with no ring.

### D3. Encrypted columns are column types

`packages/db/schema/columns.ts` gains `encryptedText` and `encryptedJson`, Drizzle custom types that encrypt on write
and decrypt on read and throw on a value that fails, so every mapped select, insert, update, and returning goes through
them and no call site changes. An encrypted `jsonb` column keeps its type and holds the ciphertext as a JSON string, so
no column changes type. Each column gets a check that accepts only the two markers. The length checks on the finding
title, the field note text, and the feedback note give way to it, and each length is checked where it is written.
Rejected: encrypting at each call site, as chat does, where a missed site stores plaintext. A raw `sql` select of one of
these columns, as inside `json_agg`, skips the decrypt, so task 2.4 moves every such read to a mapped one.

### D4. Chat and Personal sources take the new format through the helper

They keep their call sites. `decryptChatText` treats both markers as ciphertext, because an `enc2:` value read as
plaintext would show ciphertext to a reader, and `toDecryptedLengthSql` reads the `enc2:` marker's length from the
value, because the key id's length varies. The Personal sources checks accept both markers.

### D5. The migration job encrypts existing rows before it migrates

`packages/db/migrate.ts` encrypts the plaintext values in each column this change encrypts, for each table that exists,
in batches of one statement each, and skips a marked value, before `migrate()` applies the migrations that add the
checks. A ciphertext outgrows the three length checks that the migration drops, so the step drops them while it runs
and adds them back `not valid`, which keeps them for the migration's drop. Rejected: two deploys, one that writes
ciphertext and one that adds the checks after a backfill, and `not valid` ciphertext checks, which drizzle-kit does not
write.

### D6. Objects are encrypted whole in memory

The snapshot and the checkpoint are already whole in memory where they are written and read, so each is encrypted in one
pass with the bytes framing of D1. A read of an object without the marker returns its bytes, so an Inspection that was
running at the deploy resumes, and the rotation encrypts what is left. Rejected: R2's customer-provided keys, which the
media's presigned urls cannot use because a browser cannot send the key with its range requests, so they would cover the
same two objects with a second mechanism.

### D7. A payload codec and a failure converter for every workflow

A payload codec encrypts each payload and marks its encoding, and its decode returns a payload without that encoding as
it is, so histories from before the deploy still read. A failure converter with `encodeCommonAttributes` moves failure
messages and stack traces into the encoded payload. Both live in `packages/pipeline/temporalDataConverter.ts` and are
set on the client in `packages/pipeline/temporalClient.ts`, on every worker in `apps/worker/temporalWorkers.ts`, and on
the test environment's client and workers. The codec serializes each whole payload as its protobuf message before it
encrypts it, and runs outside the workflow sandbox. Temporal loads the failure converter by path and bundles it into
each workflow, so `temporalFailureConverter.ts` imports only `@temporalio/common`, and the bundle check bundles it the
way the worker does. Search attributes stay plaintext, because Temporal indexes them.

### D8. A private repository's snapshot and embeddings

A snapshot of a repository that is not public is keyed
`inspections/snapshots/<githubRepositoryId>/topics/<topicId>/<commitSha>/<modulePathsHash>.tar.gz`, under the
repository's prefix that an unavailable pause deletes and under a Topic prefix that the Topic's delete lists beside its
checkpoints. The key reads the `repository_visibility` that the Inspection already stores, and stays unreached until a
private repository is let in. An inspection podcast episode's chapters name no Resource, so the mean of their Resource
embeddings never gave it a vector, and its publish now skips the vector save outright, so no later Resource on an
inspection chapter embeds a private repository's code either.

### D9. What stays in the clear

| Kept in the clear | Because |
|---|---|
| Ids, enums, counts, hashes, and times | Queries, indexes, and the report card read them |
| A repository's owner, name, branch, module paths, and commits | GitHub calls, links, and unique indexes use them, and a leaked name says a repository exists, not what is in it |
| A Topic's name, description, and tags | Its owner writes them, and the site search matches them in SQL |
| A podcast episode's title and description | The site search matches them in SQL, and the feeds and page heads show them |
| Media in R2 | The player reads it from presigned urls with range requests |
| Redis's visitor page reads | Only a public Topic has them |

## Risks / Trade-offs

- [A raw `sql` read of an encrypted column returns ciphertext] → task 2.4 moves each such read to a mapped select, and a
  smoke fails if a page read, an MCP result, or an api response holds `enc2:`.
- [Old code writes plaintext between the migration job's encryption and its migrations] → the migration fails and the
  job runs again, which encrypts the new rows first.
- [A revert past the deploy reads `enc2:` chat values as plaintext] → no revert past the migration job. A fix ships
  forward.
- [A lost `ENCRYPTION_KEYS` loses every encrypted row, object, and running workflow] → the Recovery section names it
  beside `BETTER_AUTH_SECRET`, and a retired key stays in the ring until no backup needs it.
- [Temporal's UI and CLI show ciphertext] → workflow ids, types, and search attributes stay readable, and a worker's
  logs name what failed.
- [Every podcast episode now needs a key] → Personal sources already require one in every environment.

## Migration Plan

1. The owner adds `ENCRYPTION_KEYS=1:<the CHAT_TEXT_KEY value>` to every Doppler config.
2. The deploy's migration job encrypts the existing inspection and podcast rows, then applies the migrations.
3. The owner runs `bun run encryption:rotate:prd` once, which encrypts the snapshots and checkpoints stored before the
   deploy, then removes `CHAT_TEXT_KEY`. A running Inspection's checkpoints are skipped, because each step writes them
   again, so a run that reports skipped checkpoints is run again once those Inspections finish.
4. A later rotation puts a new key first, runs `bun run encryption:rotate:prd`, and removes the old key once no backup
   in Neon's restore window needs it.

## Open Questions

- How long a retired key stays in the ring is Neon's restore window, which is the owner's to fill from the dashboard.
