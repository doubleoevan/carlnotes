# Show the selected chat room's details in the chat panel header

## Why

Readers can inspect other chat rooms in the picker. They need the same page link and member list for the selected chat room.

## What Changes

Hovering or focusing the chat room name in the chat panel header opens its tooltip. Readers outside the team see its publicly listed members and a count of members who keep their team membership private. The tooltip opens to the left of a docked panel and below a full-width panel. Clicking the chat room name opens the picker.

## Capabilities

### Modified Capabilities

- `team-chat` describes the selected chat room's tooltip and how a reader reaches its page link.

## Impact

The chat panel header and chat room picker share a tooltip. The panel reuses the team membership data it already reads for mentions.
