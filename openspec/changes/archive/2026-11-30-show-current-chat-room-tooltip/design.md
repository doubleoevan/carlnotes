# Design

## Context

The chat room picker receives a page link, team, and active members for each chat room the reader belongs to. The option to join a team includes its name and avatar. The chat panel already reads that team's page for mention suggestions.

## Goals

Show the same details and support the same keyboard actions in the chat panel header and the chat room picker. Follow the team page's membership visibility rules.

## Decisions

- Share one tooltip between the chat panel header and the picker rows. The header button still opens the picker.
- When a chat room option has no member list, use the visible active members and private membership count from the team page. Mention suggestions exclude the person typing.
- Place the tooltip below a full-width panel so its link and member names fit inside the viewport.

## Risks

The tooltip and picker share a button in the chat panel header. Browser stories check that Left Arrow focuses the page link, Escape returns focus to the button, and opening the picker dismisses the tooltip.
