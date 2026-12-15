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

Validation can scan large tables. Rehearse on a populated database and schedule around active writes. If validation fails, keep release one serving, diagnose the offending rows without logging content and repeat rotation. Roll back application services only to release one with the full key ring. Never restore plaintext writes.
