## Why

A Skill's pull request holds all of its waiting changes and merges only if every check passes. One change that fails or
gives no result holds back all the others. On December 31, 2026, 56 changes of four Skills had passed and were not
public. Twelve changes held them back. Eight of them never gave a result, and four looked for the end of their range one
release at a time.

## What Changes

- A pull request holds the passed changes first, together with the public ones. The other changes follow in the next
  one.
- A public change stays public until main's check of the next folder ends.
- A failed check starts a search for the longest range that passes. Each step halves the releases that are left, so 60
  releases take about six checks.
- A check without a result runs once more. The change then gets its one repair, or it ends with a reason.

## Capabilities

### New Capabilities

### Modified Capabilities

- `skill-publication` publishes the passed changes first and gives every other change an end.

## Impact

Only the publishing job changes. The public verifier, its required check, the writer, its prompt and its writer version
stay the same, so no guide is read again. A repair costs about $0.04 and stays within the Skill's $10. A change ends
without its repair if the Skill cannot pay for one. The change needs no migration.

The first runs after the deploy publish the passed changes by themselves, also in the public repository. One search can
cause several pull requests, because GitHub merges each range that passes.
