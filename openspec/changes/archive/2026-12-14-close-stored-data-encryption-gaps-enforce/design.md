# Design

## Context

Release one writes ciphertext but accepts older rows and files while replicas drain. Enforce this contract only after every service runs release one and `bun run encryption:rotate:prd` reports zero rewrites, zero orphan repairs and zero skipped objects.

## Goals / Non-Goals

Reject plaintext at rest and refuse unframed content on protected read paths. Preserve historical keys, authorized responses, vectors, ordinary media and the public caption exception.

## Decisions

- Verify the gate again immediately before migration. Stop if any old writer, pending conversion or authentication failure remains.
- Remove plaintext defaults from all three attachment contexts. Apply the existing encrypted text constraint convention to `room_summaries.summary`, `attachments.context`, `chat_attachments.context`, nullable `chat_attachments.raw_text` and `room_attachments.context`. Validate all five constraints on existing rows. A prefix check only enforces the storage format. Readers authenticate the payload.
- Use strict mapped types and require authenticated frames for Topic uploads and protected standalone WebVTT. Retire the temporary plaintext paths in reads and rotation for these values. Keep earlier migrations replayable for fresh installs. Reject missing keys and malformed frames before sending response bytes.

## Risks / Trade-offs

Validate all five checks in the same transaction as the default removals. This keeps the rollout atomic for the small existing data set. Each ALTER holds an exclusive table lock until commit. The three-second lock timeout limits acquisition only. A slow scan or a wait on the next table can delay reads and writes.

The release-one count was 25 non-null protected values. In isolated PostgreSQL 16, twelve runs with 25 encrypted 32 KiB inputs took at most 15.38 ms per transaction through commit. At 125 and 2,500 values, the maxima were 18.48 ms and 35.91 ms. These local measurements exclude competing writers and cannot predict production latency. The short measured window supports one atomic migration at the observed scale.

Run during low traffic. If the data grows substantially before rollout, rehearse again and use separate post-commit validation if the measured pause becomes unacceptable. If validation fails, keep release one serving, diagnose the offending rows without logging content and repeat rotation. Roll back application services only to release one with the full key ring. Never restore plaintext writes.
