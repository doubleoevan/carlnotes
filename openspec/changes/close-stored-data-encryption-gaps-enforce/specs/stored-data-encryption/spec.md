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
