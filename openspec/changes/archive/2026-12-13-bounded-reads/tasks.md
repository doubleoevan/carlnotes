# Tasks

## 1. Team chat

- [x] 1.1 Limit a team chat turn's read to the team's first 100 topics and 1,000 Sources, owned topics first, and log
  one warning at either limit in `packages/pipeline/chat/retrieveTeam.ts`, with tests for both limits
- [x] 1.2 List each team's members once in `loadChatRooms`, copy them onto the team's topic rooms in the api client,
  and keep `sharedMembers` accepted for the 0.1.0 app, with `apps/api/chat/rooms.test.ts`
- [x] 1.3 Share `ALLOWED_CHAT_TURN` and `stubAllowedChatTurn` across the chat turn tests in
  `chatTurnAuthorizationTestFixtures.ts`

## 2. Tasting note comments and the MCP notes

- [x] 2.1 Page a note's comment thread 50 at a time, newest page first, with `nextCursor` in the contract and a
  keyset read in `apps/api/note/noteComments.ts`
- [x] 2.2 Show "Show earlier comments" on web and mobile through the shared comment thread hook
- [x] 2.3 Page `read_notes` 20 notes at a time with a cursor, return a team's first 20 notes with its note count from
  `read_team`, and show "Load more notes" in the note and team MCP views through `McpViewNotesList.tsx`
- [x] 2.4 Verify the contract snapshot reads the paged comment thread and the paged MCP notes

## 3. The admin console

- [x] 3.1 Turn away every admin request through `toAllowedUserId` in `apps/api/authorization.ts`, 401 for a visitor
  and 403 for a user without the capability, including `DELETE /api/admin/users/:id`
- [x] 3.2 Page the role picker by id, 100 at a time, with a server-side search, and leave a closing account out of it
  and out of the users table
- [x] 3.3 Keep the follower table's nine sorts with offset paging, read its totals once on the default first page, and
  count emails for the page's followers alone, with the `(topic_id, created_at desc, subscriber_user_id)` index
- [x] 3.4 Count a topic a team both owns and shares once in the team counts and the spend by team
- [x] 3.5 Clear a podcast episode's, film's, or Topic Post's home order at position 0 through `writeHomeOrder`

## 4. Podcast feeds and the Source screen sweep

- [x] 4.1 Cache a podcast feed in Redis while its XML is at most 256 KiB, with tests and a smoke section
- [x] 4.2 Start the least recently attempted Sources first in the screen sweep, and save each start in
  `sources.screen_started_at`
- [x] 4.3 Sort a user's team invites in SQL in `apps/api/team/teamsPage.ts`, with `teamsPage.test.ts`

## 5. Page reads on intent

- [x] 5.1 Read a server-paged card section's next page once a reader points at or touches its page button, in
  `useServerPagedCards`
- [x] 5.2 Read a podcast episode's chapter list's Inspection Findings in one request through
  `GET /api/topics/:id/inspection-findings/by-id`, at most 50 ids, with `useChapterInspectionFindingsRead`

## 6. Account closing

- [x] 6.1 Add `users.closing_at`, mark it, sign the account out everywhere, and delete its API keys, OAuth tokens, and
  podcast feed tokens before `DELETE /api/users/me` and `DELETE /api/admin/users/:id` respond 202
- [x] 6.2 Run the close as `closeAccountWorkflow` on the `account-closes` queue: delete the owned topics four at a
  time, purge the edge, rebuild the Dashboards, and delete the row
- [x] 6.3 Move topic deletion, the Topic Post and chat attachment object keys, and `clearPages` into
  `@carlnotes/pipeline` and `@carlnotes/db` so the worker runs them
- [x] 6.4 Reject a closing account's sign-in, API key, MCP session, avatar, profile, Dashboards, and user search
- [x] 6.5 Verify a failed workflow start clears `closing_at`, a retried topic group keeps the cleanup of the deletes
  before it, and a failed close reports, clears the mark, and keeps the row

## 7. Topic, team, and profile pages

- [x] 7.1 Hold the newest 50 Scans in every topic page read, with the newest page for a read that names none, in
  `apps/api/topic/topicScanRows.ts` and `topicPageRead.ts`
- [x] 7.2 Hold one page of six Topic Posts in every topic, team, and profile read, with the featured and total counts
  from window counts
- [x] 7.3 Read a team's and a profile's topic cards six at a time and their topic tables 50 rows at a time through
  `apps/api/topicRowPages.ts`, with the `topic-cards` and `topics` page routes and the Filters menu's topic kind
- [x] 7.4 Page the topic tables on the server on web and mobile through `useServerTablePage` and `ServerPagedTable`, and
  a team's and a profile's topic cards through `useTopicCardPages`
- [x] 7.5 Set the team page read's budget to 12 queries with 9 at once, and verify every page read's budget test

## 8. The migration and the docs

- [x] 8.1 Generate one migration for both columns and both indexes, led by the lock timeout
- [x] 8.2 Update every touched workspace's AGENTS.md, the reading and chat routes guide, the runtime architecture, and
  the group chat docs page
