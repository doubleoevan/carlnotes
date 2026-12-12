# Tasks

## 1. Schema, contracts, and vocabulary

- [x] 1.1 Add the `topic_post_kind` enum and `kind` (not null, default `written`), `link_url`, and `link_click_count`
  (default 0) to `packages/db/schema/topicPosts.ts`, with check constraints that a `link` row has a `link_url` and a
  `written` row has none. Add `linkPreview` to the stored origin set `storedTopicImageOrigins` in
  `packages/contracts/enums.ts`, reported as `uploaded` by `toTopicImageOrigin`, and `topicPostPageFetch` to the spends
  kinds in `packages/db/schema/spends.ts`. Run `bun run db:generate` and verify one migration is generated,
  `bunx tsc -b` passes, and a database test rejects a `link` row with no link
- [x] 1.2 In `packages/contracts/topicPosts.ts` add `TOPIC_POST_NOTE_MAX_CHARS = 500`, `kind` (with an unknown case that
  reads as written), optional `linkUrl` on the card and the response, optional `linkPreview` and author-only
  `linkClickCount` on the response, and `kind` and `linkUrl` on the save payload, whose schema rejects a `link` kind
  without a url and a `written` kind with one, plus `toLinkTopicPostUrl`. Verify unit tests for both kinds, an unknown
  kind, a mismatched payload, and a Topic Post's link url
- [x] 1.3 Make `isTopicPostComplete` take the kind (a link Topic Post needs a title, a link, and a note within 500
  characters) and verify the existing written cases pass unchanged beside new link cases
- [x] 1.4 Add the strings in the design's Copy section, as approved, to `TOPIC_POST_LABELS` in
  `packages/core/lib/topicPosts.ts` and verify `bun test packages/core/lib` passes
- [x] 1.5 Add written Topic Post, link Topic Post, Topic Post kind, and Link Click rows to the domain-model skill
  (`.agents/skills/domain-model/SKILL.md`) and verify `bun test scripts/scheduleTerminology.test.ts` passes
- [x] 1.6 Add the approved strings in the design's Copy section to the Persona & Voice page in Notion and verify the
  page shows them
- [x] 1.7 Run `bun scripts/check-contract-freeze.ts` and `bun scripts/check-client-parity.ts` and verify both pass with
  the new optional fields

## 2. Saving a link and the draft's preview

- [x] 2.1 Give `sanitizeTopicPostHtml` in `apps/api/noteHtml.ts` a link mode that keeps paragraphs and text alone and
  verify tests drop a bold mark, a link, a heading, a list, a code block, and an image
- [x] 2.2 Make the save route take `kind` and `linkUrl`: `toFetchableUrl` refuses a bad link with "Carl can't open this
  link.", the url is stored canonical, a link Topic Post's body goes through the link mode and its 500 character limit,
  and the × saves `written` with no link. Verify route tests for a loopback link, a valid link, a long note, a cleared
  link, and a written save that is unchanged
- [x] 2.3 Add `GET /topic-posts/:id/link-preview` under `linkPreviewRateLimiter` through `loadOrFetchLinkPreview`,
  for the draft's author only and with the url from the saved draft, and verify tests for the author, another user,
  a draft with no link, and a preview that failed
- [x] 2.4 Make `apps/api/topicPost/topicPostResponse.ts` return a published link Topic Post's `linkPreview` through
  `loadLinkTopicPostPreview` in `linkTopicPosts.ts`, with the page's image only while the Topic Post's image origin is
  `linkPreview`, and `linkClickCount` for the author only, and verify tests for an author and a reader
- [x] 2.5 Document the new routes in `apps/api/AGENTS.md` and verify the file names each route's module

## 3. The publish screen

- [x] 3.1 Move the ingest's Resource insert and fetched body store to `packages/pipeline/ingest/storeResources.ts` and
  verify the ingest tests pass unchanged
- [x] 3.2 Add the link page screen in `packages/pipeline/topicPosts/`: the Resource's `is_unsafe`, `loadStoredPage` or
  `fetchContent` within 20 seconds through `runUserPaidCall` with `topicPostPageFetch`, the cheap tier's scoring call
  with the score discarded, and `markResourceSafety`. Verify tests for safe, unsafe, a marked Resource with no fetch,
  stored text with no fetch, a timeout, and a spent budget
- [x] 3.3 Give the publish route a link branch in `apps/api/topicPost/topicPostsRoute.ts`: the screen, "Carl can't share
  this page.", the preview's title and description in the text classification for an unread page, no 300 word
  minimum, and `isLinkTopicPost` on `social_topic_post_publish`. Verify route tests for each outcome and that the
  written publish tests pass unchanged
- [x] 3.4 Screen a published link Topic Post's changed link at the edit's publish, clear and rewrite its summary, and
  start no new discussion, and verify tests for a safe change, an unsafe change that keeps the old link, and a note
  edit that screens nothing
- [x] 3.5 Make the Scan context in `packages/pipeline/attach.ts` read a link Topic Post's title, summary, and note, and
  verify a test that holds them and no page text
- [x] 3.6 Make `packages/pipeline/chat/retrieveTopicPost.ts` read a link Topic Post's link, domain, summary, and note,
  and verify a test that holds them and no page text
- [x] 3.7 Document the screen in `packages/pipeline/AGENTS.md` and verify the file names its module

## 4. The link Topic Post's image

- [x] 4.1 After the screen, turn the link preview's stored image into the Topic Post's image: at least 600 pixels wide,
  `toStrictImageModeration`, `toTopicImageOriginal`, `storeTopicPostImageFiles`, and `replaceTopicPostImage` with
  origin `linkPreview`. Verify tests for a clean image, a flagged image, a small image, no image, and an unsafe
  Resource, each of the last four leaving the Topic Post with no image
- [x] 4.2 Make `publishTopicPostWorkflow` draw an image only if the Topic Post has none when it reaches that step, and
  make a changed link replace the image only while its origin is `linkPreview`. Verify a workflow test and a test that
  an uploaded image stays, and run `bun scripts/check-workflow-bundles.ts`

## 5. Carl's summary

- [x] 5.1 Write `packages/models/prompts/summarize-link-topic-post.md` under the prompt-authoring skill and add the link
  branch to `buildTopicPostSummaryPrompt` with the Topic's name and prompt, the domain, the page text, and the note,
  each fenced. Verify a builder test and that the written prompt's tests pass unchanged
- [x] 5.2 Add the 10 word run check with one rewrite, then no summary, and write an unread page's take from its
  preview's title and description, never storing the description itself. Verify tests for each path
- [x] 5.3 Add a full article case and a paywalled teaser case with rubrics for retelling, quoting, the preview line,
  and the Topic, run `bun run eval:topic-post-summary`, and commit the result

## 6. The Coffee Break Discussion

- [x] 6.1 Write `packages/models/prompts/write-link-topic-post-discussion.md` (comment on the article, name the site,
  never read a passage aloud) and add the link branch to the script builder with a fixed 300 words whatever the
  page's length, reading an unread page's preview. Verify builder tests for a long page, a short page, and an unread one
- [x] 6.2 Add the page text run check to `toCheckedDiscussionTurns` so a 10 word run outside the title is rejected and
  written again and a last draft that still has one fails the recording. Verify tests for a 14 word sentence, an 11
  word title, and a written Topic Post's 20 word quote that passes
- [x] 6.3 Add a full article case and a paywalled teaser case with rubrics for reading aloud and naming the site, run
  `bun run eval:topic-post-discussion`, and commit the result

## 7. The shared link card

- [x] 7.1 Move `LinkPreviewCard` to `packages/core/components/LinkPreviewCard.tsx` with `LinkPreviewCardElements` and
  optional `onOpen`, keeping the web adapter at `apps/web/src/components/common/LinkPreviewCard.tsx`. Verify the web
  card's existing stories and tests pass unchanged and a test asserts the same markup for a chat card
- [x] 7.2 Move the mobile `HostFavicon` to `apps/mobile/src/components/common/HostFavicon.tsx`, import it in
  `TopicFindingSummary.tsx`, and add its row to `apps/mobile/parity.md`. Verify `bun scripts/check-component-parity.ts`
  passes
- [x] 7.3 Add the mobile `LinkPreviewCard` adapter with stories for an article, text only, a domain-only card, and
  loading, and verify them at 375 pixels in light and dark beside the web stories

## 8. The editor

- [x] 8.1 Add link mode to the core `TopicPostEditor`: the `LinkInput`, `LinkCard`, and `NoteInput` slots, the layout's
  `linkInput` and `linkCard` props, the title prefill, the × that keeps the title and the note, the note's length
  label, and the published link Topic Post's editor without the ×. Verify tests for a paste, a typed partial url, the ×,
  a url pasted into a written body, and a published written Topic Post's editor that renders no link field
- [x] 8.2 Build the web adapters from the Nightshift `Input` with the search bar's ×, `LinkPreviewCard`, and the
  `Textarea` primitive, with the gaps of the title input beside them, and add stories LinkDraft, LinkDraftFailedPreview,
  and PublishedLinkTopicPost beside ShortDraft. Verify each at 375 pixels and desktop width in light and dark
- [x] 8.3 Build the mobile adapters from the same pieces, with the matching stories, and verify each at 375 pixels in
  light and dark against the web stories

## 9. The page and the cards

- [x] 9.1 Add the link branch to the core `TopicPostPage`: the header with no image, Posted by with no date, the
  `LinkCard` slot with the article's card, and the `Takes` slot of Carl's Take, its play button and Regenerate, and the
  author's take, which every Topic Post shows after the discussion. Verify tests for the order, the image showing
  once, a missing summary, a missing note, and a written page with Carl's Take before its body
- [x] 9.2 Add the web adapters, with the link card and takes card gaps matching the discussion card's, and add stories
  LinkTopicPost, ReaderLinkTopicPostNoTake, and AuthorLinkTopicPostNoTake beside Default. Verify each at 375 pixels
  and desktop width in light and dark, and that the header matches Default's
- [x] 9.3 Add the mobile page adapters and stories, and verify them at 375 pixels in light and dark against the web
- [x] 9.4 Make `TopicPostCard` read the article's reading time, or `<domain> ↗` until Carl reads it, and Posted by for
  a link Topic Post, and `TopicPostInfo` read Posted by, and add LinkTopicPost stories beside Default on both apps.
  Verify the written card and info stories and tests pass unchanged
- [x] 9.5 Verify the Open Mic MCP view shows a link Topic Post's card with `bun run smoke:mcp-views`
- [x] 9.6 Describe link Topic Posts in `apps/docs/src/content/docs/feed/open-mic.md`, run `bun run build:docs`, and
  verify the page builds

## 10. Link Clicks

- [x] 10.1 Add the `topicPostLinkClick` viewer kind in `packages/db/viewerCounts.ts`, its saved counter column in
  `packages/db/schema/viewerCounts.ts`, `POST /topicPosts/:id/link-click` in `apps/api/counts/countsRoute.ts`, and its
  sync in `apps/worker/syncViewerCounts.ts`. Verify tests for two clicks by one person, a written Topic Post, a Topic
  Post the sender may not open, and the synced column
- [x] 10.2 Send the click from `packages/client/viewerCountsClient.ts` with `keepalive` beside `openInNewTab` and
  `openExternalLink` from the link card, and verify a test that a failed click still opens the article
- [x] 10.3 Add `extraCount` to `ViewerCountLine` and render "Link clicks" for the author on both apps, and verify a
  test and stories for the author's line and a reader's line

## 11. MCP reads

- [x] 11.1 Add the link and domain to `read_topic_posts` and `read_topic_post` in `apps/api/mcp/topicPostTools.ts`,
  fenced, with a link Topic Post's body as its note. Verify tests that the fields are fenced and no page text is in
  either result

## 12. Integration checks

- [x] 12.1 Add the privacy test in design D12 with a marker sentence and verify it is absent from every listed read and
  present only in the summary, discussion, and safety call inputs
- [x] 12.2 Compare every new web and mobile story at 375 pixels and desktop width in light and dark for sections,
  badges, counts, gates, empty and error states, type, spacing, and icons, and record the web references and any gap
  in `apps/mobile/parity.md`
- [x] 12.3 Run `bun run visual:select` and `bun run visual:web --on-host` on the Topic Post, link card, Visitors line,
  and loading frame stories, and verify each one renders with no accessibility violation
- [x] 12.4 Run `bun run check` and `bun run smoke:mcp-views` and verify both pass
- [x] 12.5 Run `bun run eval:topic-post-summary` and `bun run eval:topic-post-discussion` with `--repeat`, and verify
  each clears its 90% gate, with the retelling, quoting, and reading-aloud rubrics passing on the link cases

## 13. Held edits and the page's top row

- [x] 13.1 Add `pending_edit` to `topic_posts`: a published Topic Post's save writes the edit there, its author reads
  the Topic Post with it, and its Publish checks it, applies it, stamps `edited_at`, and settles the body's images
- [x] 13.2 Add the shared `TopicPostActionBar` with the Topic's Join Team, Team Up, or Follow at the left and Draft or
  Edited beside Publish, or Share, at the right, on the web and in the mobile app, with stories
- [x] 13.3 Take Publish out of the editor, Share out of the actions menu, and the info popup off the page's title
- [x] 13.4 Move the formatting toolbar under the title and show the link field with no visible label
- [x] 13.5 Draw the top row in the Topic Post page's skeleton, with a button's shape while the Topic loads, and open a
  draft that New post created in its editor without a loading state
- [x] 13.6 Give a written Topic Post and a link Topic Post their own skeletons, with Carl's Take, the body or the
  article card, and the Comment thread, from the kind of the Topic Post a card opened
- [x] 13.7 Render a Topic Post a visitor may not read as its missing line on the server, and name a link Topic Post's
  article as isBasedOn in its structured data
- [x] 13.8 Give a link Topic Post the details line under its reactions, with its date and its article's reading time
  from the word count Carl stores as he reads the article, and its domain until then
- [x] 13.9 Refuse a link publish whose page Carl cannot check, classify every link publish's preview texts, show the
  card's image only once it passed the image moderation, give the author the no-take line with Regenerate, and count
  a link-changing edit's publish against the day's writes. Verify route and component tests for each
- [x] 13.10 Write a link Topic Post's page image only while the Topic Post keeps the image and the link it was made
  for, return a Topic Post visitor's mobile sign-up to the Topic Post, count a web inline video play as a Link Click as
  mobile does, and keep the take avatars out of the take headings. Verify route, pipeline, and story checks for each

## Workflow follow-up

- Run `bun run prompts:sync:prd` after the deploy for the two new prompts and their fragments.
- Approve the first UI tests run's image captures of the Topic Post stories with `bun run visual:approve -- --run <id>`.
- Archive the change with `openspec archive topic-post-links --yes` through `/ship`.
