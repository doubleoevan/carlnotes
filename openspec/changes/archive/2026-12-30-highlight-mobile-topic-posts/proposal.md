# Proposal

## Why

Readers of “Read everything. Obey nothing.” see ten examples without language tags. Web detects languages from the text, but the mobile reader gives every example a single color.

## What Changes

- Share the web reader’s language detection and highlighting with the iOS and Android Topic Post reader.
- Use Nightshift syntax colors in both themes. Preserve indentation, blank lines, wrapping, and selectable code.
- Leave the native editor and saved HTML unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-posts` changes the mobile reader’s plain-code requirement while keeping the mobile edit guarantees.

## Impact

The change affects core, the web highlighter, and the mobile Topic Post reader. It reuses the existing highlighting library and requires no API, storage, or native module changes.
