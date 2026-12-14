# Proposal

## Why

Several reads grow with the data behind them instead of with the page a reader sees. A team chat turn read every topic's
prompt. The room list repeated a team's members once per room. A note's comments, the MCP notes, the admin role picker,
and a topic's followers came back whole. A podcast feed past 100 podcast episodes was never cached. Closing an account
deleted every owned topic inside the request. Each one is fine at today's sizes and fails at the next order of
magnitude, so this change bounds them now, while the fixes are small.

## What Changes

- A team chat turn reads at most the team's first 100 topics and 1,000 Sources, owned topics first, and logs a warning
  when a team has more of either than its limit.
- `GET /api/rooms` lists each team's members once, on its team room. The client copies them onto the team's topic
  rooms. The `sharedMembers` query flag stays accepted for the 0.1.0 app, and changes nothing.
- A note's comments come 50 at a time, newest page first, with a "Show earlier comments" button on web and mobile.
  `read_notes` returns 20 notes a page with a cursor, and `read_team` returns a team's first 20 notes with its whole
  note count. The note and team MCP views show "Load more notes", which reads the next page through `read_notes`.
- The admin role picker pages accounts by id, 100 at a time, and searches on the server. A topic's follower table keeps
  its nine sorts and offset paging, counts emails for the page's followers alone, and reads its totals once per open.
- Redis caches a podcast feed while its XML is at most 256 KiB, in place of at most 100 podcast episodes.
- Every topic, team, and profile page read holds one page of each long list, whether or not the request asks: six
  Topic Posts or topic cards, 50 topic table rows, and the newest 50 Scans, with the totals and featured counts from
  window counts over the whole list. Later pages come from `GET /api/profiles/:userId/topic-cards` and `/topics`, and
  `GET /api/teams/:id/topic-cards` and `/topics`. The topic tables page 50 rows on the server on web and mobile.
- A server-paged card section reads a page ahead once a reader points at or touches its page button, not every page
  on mount. A podcast episode's chapter list reads its chapters' Inspection Findings in one request.
- The Source screen sweep starts the least recently attempted Sources first, through a new `sources.screen_started_at`,
  so 100 starts a sweep reach every pending Source over time.
- **BREAKING (status only):** `DELETE /api/users/me` and `DELETE /api/admin/users/:id` respond 202 once a durable
  account close workflow has started. The request marks the new `users.closing_at`, signs the account out everywhere,
  and deletes its API keys, OAuth tokens, and podcast feed tokens. The worker deletes the owned topics four at a time,
  purges the edge, rebuilds the Dashboards, and deletes the row. A closing account cannot sign in, and its profile
  reads as missing. Every current client checks only `response.ok`.
- Every admin route turns a request away through one gate, `toAllowedUserId`: 401 for a visitor, 403 for a user
  without the capability. Position 0 always clears a podcast episode's, film's, or Topic Post's home order. A team's
  topic count counts a topic it both owns and shares once.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `account-closing`: the close runs as a workflow, responds 202, and rejects a closing account's sign-in, credentials,
  and profile.
- `admin-console`: one admin gate, the paged role picker, the follower table's totals and email counts, and the team
  counts.
- `home-page`: a server-paged section reads a page ahead on intent.
- `inspection-findings`: a chapter list's findings in one read.
- `mcp-server`: `read_notes` and `read_team` page their notes.
- `mcp-views`: the note and team MCP views load more notes.
- `page-reads`: the team page read's query budget, and what sits past a page read's first screen.
- `podcast-feeds`: the cache limit is the feed's size.
- `profile-featuring`: the rank dialogs read their choices without the cards.
- `public-profiles`: a profile reads its topics one page at a time.
- `scan-history`: every topic page read holds the newest fifty Scans.
- `source-screening`: the sweep's order and its record of each start.
- `tasting-note-comments`: the comment thread pages.
- `team-chat`: the team chat turn's topic and Source limits, and the room list's members.
- `teams`: the team page reads its topics one page at a time.
- `topic-detail-page`: every topic page read holds one page of each long list.
- `topic-featuring`: position 0 clears a featured item.
- `topic-posts`: every list read of Topic Posts holds one page.

## Impact

- One migration: `sources.screen_started_at`, `users.closing_at`, and two indexes, a follower page's
  `(topic_id, created_at desc, subscriber_user_id)` and a partial index on admins.
- A new worker queue, `account-closes`, with its workflow and activities, and an 18th main Worker.
- Topic deletion, a Topic Post's and a chat attachment's object keys, and `clearPages` move from the api into
  `@carlnotes/pipeline` and `@carlnotes/db` so the worker can run them.
- `GET /api/topics/:id/inspection-findings/by-id` and the profile and team `topic-cards` and `topics` page routes are
  new. The comment thread response gains `nextCursor`. The 0.1.0
  contract snapshot reads every changed route.
