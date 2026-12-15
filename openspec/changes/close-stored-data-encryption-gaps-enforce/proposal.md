# Proposal

## Why

Release one accepts legacy plaintext during deployment. Once all writers encrypt and rotation reports a clean pass, the database and readers can reject plaintext.

## What Changes

- Replace transitional readers for the five text columns, Topic files and protected WebVTT.
- Remove empty plaintext defaults and validate database ciphertext checks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `stored-data-encryption` requires strict reads and writes after conversion.

## Impact

Depends on deployment of `close-stored-data-encryption-gaps` and a clean production rotation. Affects Drizzle, the migration job and protected object reads. The embedded MP4 track stays unchanged.
