# Spec Delta

## ADDED Requirements

### Requirement: Admins can diagnose and retire entries

Only admins SHALL see failed entries, waiting publication work with its reasons, and entries available for retirement in the admin console's existing tables and rows. Provide a pull request link when one exists. Show only safe diagnostics. Never offer a package assignment, replacement or clear control here. Only admins may retire an entry.

#### Scenario: A correction fails
- **WHEN** a check rejects a proposed revision
- **THEN** show the failed entry, version and expected and observed difference separately from the still-valid published entry

#### Scenario: A proposal is waiting
- **WHEN** GitHub refuses auto-merge, credentials or protections are missing, or a check could not run
- **THEN** show the reason and any existing pull request link without exposing private input, secrets or a spurious failed entry

#### Scenario: An admin retires an entry
- **WHEN** an admin uses the retirement action on the current entry
- **THEN** suppress it immediately, prevent later regeneration and propose removal if needed without changing the Topic's package

#### Scenario: A non-admin submits a direct request
- **WHEN** a signed-in non-admin requests these rows or attempts retirement
- **THEN** refuse access and leave entries unchanged
