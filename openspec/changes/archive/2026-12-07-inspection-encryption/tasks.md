# Tasks

## 1. The key ring and the format

- [x] 1.1 Read the key ring from `ENCRYPTION_KEYS` in a module beside `packages/server/privateText.ts`, failing on a
  malformed entry, a repeated id, a key that is not 32 bytes, and `CHAT_TEXT_KEY` without `ENCRYPTION_KEYS`, and verify
  each case in its unit test
- [x] 1.2 Write `enc2:<keyId>:` values from `encryptPrivateText` with the marker as the additional data, and read an
  `enc1:` value under key `1`, and verify in `privateText.test.ts` that a relabeled value fails and an `enc1:` value
  reads
- [x] 1.3 Add byte encryption with the same framing for objects and Temporal payloads, and verify a round trip, a
  relabeled marker, and a tampered byte in its unit test
- [x] 1.4 Treat both markers as ciphertext in `apps/api/chat/encryption.ts`, and read the `enc2:` marker's length in
  `toDecryptedLengthSql`, and verify both in `encryption.test.ts`
- [x] 1.5 Accept both markers in the six check constraints of `packages/db/schema/personalSources.ts` and in the
  Personal sources smokes that look for `enc1:`, and verify with `bun test packages/db`
- [x] 1.6 Move every test that sets `CHAT_TEXT_KEY` to `ENCRYPTION_KEYS`, and set a test ring in a `bun test` preload so
  the encrypted column types work in every test, and verify `bun test` passes without Doppler
- [x] 1.7 Name `ENCRYPTION_KEYS` in `.env.example`, `packages/server/AGENTS.md`,
  `apps/docs/personal-sources-rollout.md`, and the Recovery section of `apps/docs/deployment.md`, and verify no doc
  names `CHAT_TEXT_KEY` but the move to key `1`

## 2. Encrypted columns

- [x] 2.1 Add `encryptedText` and `encryptedJson` to `packages/db/schema/columns.ts`, throwing on a value that fails to
  decrypt, and verify a write and a read through a stubbed pool in their unit test
- [x] 2.2 Switch the finding, field note, rating, feedback, finding event, and commit subject columns of
  `packages/db/schema/inspections.ts`, add each column's check, and move the length checks of the title, the field note
  text, and the feedback note to their writes, and verify the inspection tests pass
- [x] 2.3 Switch the podcast episode script, inspection visuals, and image prompt, the chapter title and source url, and
  the film image prompt in `packages/db/schema/podcast.ts`, add each column's check, and verify the podcast tests pass
- [x] 2.4 Find every raw `sql` read of a switched column and map its result through the column's decoder, and verify by
  a search for the switched columns inside `sql` templates that each read maps its result
- [x] 2.5 Encrypt the existing plaintext values of the switched columns in `packages/db/migrate.ts` before `migrate()`,
  in batches, skipping marked values and missing tables, and verify in its test that a second run changes nothing
- [x] 2.6 Apply the schema change to the dev database by hand after the encryption step, leaving `bun run db:generate`
  to `/ship`, and verify a console read of `inspection_findings` and `episodes` shows only `enc2:` values

## 3. Encrypted objects

- [x] 3.1 Encrypt the snapshot and the checkpoint before upload and decrypt them after a read, returning an object
  without the marker as it is, and verify in `inspectionSnapshot.test.ts` and the checkpoint's test that the stored
  bytes start with the marker and an old object still reads
- [x] 3.2 Key a snapshot of a repository that is not public under its Topic in `packages/db/inspectionObjectKeys.ts`,
  and delete it with the Topic's checkpoints, and verify in their tests that two Topics read separate snapshots and
  the Topic's delete lists its snapshot

## 4. Encrypted Temporal payloads

- [x] 4.1 Add a payload codec and a failure converter with `encodeCommonAttributes`, and verify in their unit tests a
  round trip, a payload from before the codec decoding as it is, and a failure message stored encrypted
- [x] 4.2 Set both on the client in `packages/pipeline/temporalClient.ts`, on every worker in
  `apps/worker/temporalWorkers.ts`, and on the test workers, and verify the workflow tests and
  `bun scripts/check-workflow-bundles.ts` pass
- [x] 4.3 Check that no search attribute or workflow id holds a repository's text, and verify by reading each
  `upsertSearchAttributes` and workflow id builder

## 5. A private repository's embeddings

- [x] 5.1 Skip the podcast episode embedding for every inspection podcast episode, which covers one whose repository
  is not public, and verify in its test that no podcast episode vector is stored for one

## 6. The rotation

- [x] 6.1 List every encrypted column, chat's and Personal sources' among them, in one registry in `packages/db/`, and
  verify in its test that every column of the encrypted types appears in it
- [x] 6.2 Write `scripts/rotate-encryption-keys.ts` as the root script `encryption:rotate`, rewriting in batches every
  row and object under another key and every inspection object without the marker, and verify in its test that a second
  run rewrites nothing
- [x] 6.3 Describe `encryption:rotate` in the README's Development section and the rotation steps in
  `apps/docs/deployment.md`, and verify the documented command runs against the dev database

## 7. Integration

- [x] 7.1 Check that logs, error reports, and analytics events from inspection code carry no repository text, and verify
  by reading each `reportError`, `console`, and analytics call under `packages/pipeline/inspections/` and
  `apps/worker/workflows/` that an Inspection runs
- [x] 7.2 Add a smoke that reads an inspection Topic's page reads, its findings, its report card, its MCP results, and
  its podcast episode, and fails on any `enc2:` value, and verify it passes against the dev stack
- [x] 7.3 Run the full preflight with `bash scripts/preflight.sh`, and verify it reports green

## Workflow follow-up

- The owner adds `ENCRYPTION_KEYS=1:<the CHAT_TEXT_KEY value>` to every Doppler config before the deploy.
- After the deploy, the owner runs `bun run encryption:rotate:prd` once and removes `CHAT_TEXT_KEY`.
- Archive the change through `/ship`.
