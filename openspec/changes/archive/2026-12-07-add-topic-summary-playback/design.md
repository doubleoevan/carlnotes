# Design

## Context

The Topic roast popup and card share `TopicInfo` and `NumberedTopicFindingList`. Web renders the Topic Finding popup through `TopicFindingDetails`. Native uses `TopicResourceInfo`. The embedded MCP view reuses the web details without a speech player.

Chat already splits text into spoken parts, caches audio for the session and plays through one shared queue. Stop clears the queue and releases the active audio. Both platform players support a pause that keeps their position.

## Goals / Non-Goals

**Goals**

Keep a single selection per session with one control per passage. Reuse the current player's position across React renders and between views of the same text. Keep existing limits on cached audio.

**Non-goals**

Leave podcast question controls, microphone capture cancellation, system interruptions, scan history and embedded views unchanged. Do not save positions across sessions or add Stop, Restart, a playlist or automatic narration of results.

## Decisions

### Identify the passage independently of the view

Use distinct playback keys for chat replies, Topic scan notes and Topic finding notes. Include the Topic ID and scan version for the opening summary. Use the Topic Finding ID for an explanation. Compare the selected text with its current version so changed words cannot resume stale audio. A row index would change when the list reorders.

Place the opening control beside the roast section label, outside the clipped text. Keep a result's control on its source line, outside the title link. Place the popup control beside the “Carl’s notes” heading. Give each control a short tooltip and an accessible name that identifies the passage. Keep hidden controls out of keyboard and screen reader navigation.

### Reuse the queue and pause in place

Add a paused state to the shared queue. Keep the current part, its offset in the platform player and the remaining parts. The web player retains its blob URL. The native player retains its active cache file. Rebuilding audio on resume would lose the listener's place and risk another paid request.

Show Play initially, Pause and Replay side by side during playback, and Resume while paused. Replay returns the same queue to its first part and retains the voice, pending prefetch and incoming stream. A pause during loading holds the pending part until Resume. A paused stream can collect text. It cannot play, fetch another part or signal a completed answer. Guard async callbacks against replacement and sign-out. Resume uses the existing part or the next unplayed part at a boundary. Preserve normal microphone and podcast interruption behavior.

### Fetch only the selected text

Reuse the existing speech route with the Topic page identity, host voice and text cleanup. Use the opening `scanSummary` or one `relevanceExplanation`. Never send the combined clipboard Markdown. Leave the chat replay event specific to chat.

Expose the server’s voice availability flag through one lightweight read for visitors and signed-in users. Cache the flag across open views. Loading an entire chat conversation for a capability check would fetch unrelated private messages. Signed-in playback uses the existing permissions, account budget and rate limits.

### Serve public speech without opening chat

Visitors use a separate POST route. It accepts a Topic ID, an optional Topic Finding ID and a complete spoken part. The server checks the current public Topic and matches the part against the stored opening summary or visible explanation, including on cache hits. It reads the model input from that match. Private notes, prompts, arbitrary text and voice changes are excluded.

The platform pays for public Topic speech. Redis shares successful audio for an hour, coalesces overlapping requests and limits new speech requests across replicas. The address limit also applies to cache hits. The 24-hour allowance reserves the estimated maximum cost of a full part for each new speech request. Chat remains signed in.

## Risks / Trade-offs

- A late native status could treat a deliberate pause as an interruption. Track user intent separately and test delayed events, calls and rapid taps.
- A long roast could generate unnecessary work. Use one player and one configuration read across results. Request speech only after a tap and prefetch only within the selected passage.
- A collapsed card can hide a focusable control. Test keyboard navigation and native accessibility before and after expansion.
- One active selection keeps audio use bounded. Starting a different item discards the previous position. Reopening the same paused passage retains it.

## Migration Plan

Deploy the public speech route and configuration read before the clients. Clients without that flag keep summaries text-only. Rolling back the clients restores the previous controls. No stored data changes.
