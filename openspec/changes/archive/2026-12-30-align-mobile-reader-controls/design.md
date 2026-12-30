## Context

Streamdown renders DOM controls. Native Markdown serializes links and tables safely but drops code languages.
Native sheets have no hover, and the mobile room list already supports scrolling to a quoted message.

## Goals / Non-Goals

Preserve web content, feedback, selection rules and actions on narrow screens. Keep native keyboards, sheets,
accessibility targets and existing authorization. The clients need no new endpoints or native dependencies.

## Decisions

- Use the Topic Post text runs for top-level chat fences with explicit languages. Keep nested lists and quotes in
  their native formatter to preserve structure. Share the raw text through the system sheet.
- Share room member presentation and mention lookup across both clients. Expand details beside a room choice
  and reuse the native quote jump. Capture the target before the room acknowledges unread mentions.
- Compose a shared count with native and DOM elements. Reuse the inspection estimate's fading highlight.
- Separate an empty list from a filter with no matches. Only a leader with a completed empty read skips the picker.
- Allow phone steam on loading mugs only, retaining the existing reduced motion guard.

## Risks / Trade-offs

Streaming can repeat parsing. Memoize code runs and load grammars only for supported fences. An unavailable
message must stop pagination, and changing conversations must discard the previous target. Use the server's
existing room membership data so the picker never infers hidden names.
