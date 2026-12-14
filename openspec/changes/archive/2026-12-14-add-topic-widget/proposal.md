# Proposal

## Why

A public topic reaches only the people who come to CarlNotes. Founders, bloggers, and maintainers already have
audiences on their own sites, and today they can share a link and nothing more. A topic widget puts a live card for
any public topic on someone else's page, the way a YouTube embed works. Every visit to that page shows Carl's latest
findings and Coffee Break, and every click opens CarlNotes.

## What Changes

- A new **Topic Widget**: a card for one public topic, rendered by the web app at `/embed/topics/<topicId>` for a frame
  on another site. It shows the topic's image, name, and Carl's short line with a Follow button, the five newest
  findings in a card with Carl's relevance line and their film and podcast chapter pills, and the latest Coffee Break
  film and podcast episode as the topic popover shows them, each with Subscribe.
- The card is built from the MCP views' parts: `McpViewShell`, `McpViewTopicHeader`, `FindingsTable` with
  `McpViewFindingCells`, and `McpViewPodcastPlayer`. Each shared view gets an optional prop only where the widget
  needs it to behave differently, and every MCP view renders as it does today.
- Follow, each finding, the podcast episode rows' titles, and the brand mark open CarlNotes in a new tab, never inside
  the frame. Follow opens the topic's page, where a visitor signs in and follows, because browsers keep sign-in cookies
  out of a frame on another site. Every one of those links has `ref=topic-widget`, and the page it opens reports
  that ref with its visit.
- The podcast episode and its Coffee Break film both play inside the widget.
- The widget follows the visitor's light or dark setting. `?theme=light` or `?theme=dark` forces either.
- Public topics only. An invite, private, or deleted topic, and a topic whose owner is under an admin block, renders
  Carl's not-found line and nothing of the topic. The topic page read gains an optional `isTopicWidgetShown`.
- The embed route alone sends `frame-ancestors *` in place of the default `frame-ancestors 'none'`. It renders as a
  visitor from the topic page read, sets no cookie, is kept out of search results, and shares the page render rate
  limit and the edge cache lifetime of the public topic page, under the topic's tag.
- The root's session read skips the `/embed` routes alone, so a widget view sends no auth request. Every other route
  keeps today's session read, and a test proves it.
- A finished Scan or a published Podcast Episode reaches the widget when its copies expire, within about two and a
  half minutes. No purge runs after a brew.
- The snippet is an iframe and `https://carlnotes.com/topic-widget.js`, a small script that sizes each widget frame to
  the height the frame reports.
- The topic share menu gains an **Add topic widget** row on web and on mobile, wherever that menu opens. It is live for
  a public topic, disabled with the same call to action as the posting options otherwise, and absent from a Topic Post's
  share menu. It opens a copy dialog with an Auto, Light, or Dark choice and three formats: HTML, Embed URL, and Prompt,
  a prompt for a coding agent that includes the HTML snippet verbatim.
- The inspection README badge's copy dialog becomes a shared `CopyFormatsDialog` that the badge and the widget open,
  on web and on mobile, with no change to the badge.
- The widget's copy goes on the Persona & Voice page, and a docs page shows a site owner how to add the widget.

Out of scope: a pasted link that unfurls into the card (oEmbed), signing in or following inside the frame, and any
setting beyond the theme.

## Capabilities

### New Capabilities

- `topic-widgets`: the embeddable card for a public topic, its route, its reads and headers, its outbound links and
  their ref, its theme, its resize script, and the copy dialog and format builder that hand out its snippet.

### Modified Capabilities

- `social-sharing`: the topic share menu lists the Add topic widget option, live for a public topic and disabled
  otherwise, and a Topic Post's share menu leaves it out.
- `injection-defense`: every response keeps `frame-ancestors 'none'` except the topic widget's route.
- `static-serving`: every page outside `/nightshift` and the topic widget's route still blocks framing.
- `edge-caching`: a topic's widget has the topic's page tag, so a visibility change or a deletion purges it with
  the topic's other pages.

## Impact

- `apps/web`: the route `apps/web/src/routes/embed.topics.$topicId.tsx`, the widget page, optional props on
  `McpViewShell`, `McpViewTopicHeader`, `FindingsTable`, `McpViewFindingTitle`, and `McpViewPodcastPlayer`, a ref
  context in `AnchorLink`, the root's session read, the share menu option, the dialog's elements, and stories.
- `apps/mobile`: the share sheet option, the badge's dialog elements moved where the widget dialog shares them, and
  stories.
- `apps/api`: the widget route's headers and cookie-free render in `index.ts`, the shared policy directives in
  `contentSecurityPolicy.ts`, `/topic-widget.js`, the widget path's cache tag in `edgeCache.ts`, and
  `isTopicWidgetShown` in the topic page read.
- `packages/contracts`: the widget's paths, themes, ref, and resize message, and the optional page read field.
- `packages/core`: the format builder, the shared copy dialog, and the widget dialog.
- Docs: the domain model, the web and api AGENTS.md files, a docs page, and the Persona & Voice page in Notion. The
  zone's cache rule already covers every path off `/api`, so Cloudflare needs no change.
- No migration, no new dependency. The page read field is optional, so every frozen mobile contract still reads it.
