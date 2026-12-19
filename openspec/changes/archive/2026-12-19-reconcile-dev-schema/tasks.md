## 1. Preserve dev
- [x] 1.1 Inventory worktrees and pause writers. Branch dev to the archive and isolate active features.
- [x] 1.2 Provide one worktree setup command and guard migration targets before writes.

## 2. Verify and switch
- [x] 2.1 Replay into an empty database and copy once, verifying counts, keys, values, references and sequences.
- [x] 2.2 Switch the dev connection and check sign-in, Topics, a stored Inspection and media safely.

## 3. Prevent recurrence
- [x] 3.1 Compare fresh replay, upgrade, model and immutable history in isolated CI and gate release.
- [x] 3.2 Compare the live dev prefix after dev migrations and nightly.
- [x] 3.3 Document the archive, test failures and verify the final change.
