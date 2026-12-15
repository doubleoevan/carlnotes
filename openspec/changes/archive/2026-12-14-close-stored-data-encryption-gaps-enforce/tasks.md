# Tasks

## 1. Verify release one

- [x] 1.1 Verify all services have deployed release one, older writers have drained and the production rotation reports zero rewrites, zero orphan repairs and zero skipped objects. Stop until this holds.
- [x] 1.2 Rehearse migration and rollback on an isolated database containing converted values, empty values and nullable raw text. Confirm a plaintext fixture blocks enforcement.

## 2. Enforce the contract

- [x] 2.1 Remove plaintext defaults and add and validate ciphertext checks on all five columns. Generate the migration and test direct SQL writes and existing rows.
- [x] 2.2 Use strict encrypted text readers and retire plaintext compatibility in the scoped object readers and rotation. Preserve public and Scan captions, unrelated media and historical key support.
- [x] 2.3 Run the storage canary with plaintext rejection, failed authentication and authorized round trips. Verify the deployment guide, run the repository checks and validate the change.
