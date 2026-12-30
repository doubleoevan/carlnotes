## Why

Mobile loses the language and actions on chat examples. Its conversation picker hides the room details and skips
the first unread mention. Other differences make changes harder to spot and put an empty picker in front of Team leaders.

## What Changes

- Color chat examples and Fix Prompt sketches with the Topic Post highlighter. Offer Copy and Share in chat.
- Show room details and jump to the first unread mention from the conversation picker.
- Bring the web's count feedback and loading animation to phones with reduced motion support.
- Take Team leaders directly to New Topic when they have nothing to attach.
- Keep mobile actions separate and give list rows room for a finger.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `fix-prompts` covers code in chat replies and bare sketches.
- `mobile-chat` covers room details and reading from a mention.
- `viewer-counts` covers changes after the first value.
- `design-system` covers steam on narrow screens while loading.
- `teams` covers the Add Topic action.

## Impact

Web and Expo share presentation logic in core. Existing permissions, requests, analytics and stored text stay intact.
