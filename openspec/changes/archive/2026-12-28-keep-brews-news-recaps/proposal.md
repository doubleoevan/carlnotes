# Proposal

## Why

When an account runs out of AI budget, the recap above Brews News disappears on both Home and the reader’s Café. Readers can still use the last recap if they know when Carl wrote it and can still read what it describes.

## What Changes

- Keep the latest successful recap for up to 31 days. Show its date when the budget prevents another recap.
- Check the reader, page, audience, period and source access before returning an older recap.
- Keep the current spending limits. Retry fresh generation after the short budget check expires.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `updates` covers the signed-in Home recap and its daily cache.
- `news` covers the recap for the selected Café period.

## Impact

The API uses Redis and existing read permissions. The web and mobile apps can display the date in their existing recap text. No migration, new service or billing setting is required.
