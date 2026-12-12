# Design

## Context

See proposal.md for why. A Topic Post today is a written Topic Post: a title and a rich text body of at least 300 words.
Every piece a link Topic Post needs exists already in another feature: the url fetch, the page cache, the safety
judgment, the image moderation, the upload path for a Topic Post's image, the viewer counter, and the shared card
components. This design wires them together and builds only what is missing.

## Already built

The change builds on these and makes no second fetch path, preview table, url guard, or moderation call.

| Need | Already built | Where |
| --- | --- | --- |
| Refuse a bad url before any request | `toFetchableUrl`, `fetchPublicUrl` | `packages/server/publicFetch.ts` |
| Fetch a page's text | `fetchContent` (Firecrawl, main content, Markdown) | `packages/pipeline/scrape.ts` |
| Fetch billed to a user | `runUserPaidCall` and the `spends` kinds | `packages/models/userPaidCalls.ts`, `packages/db/schema/spends.ts` |
| The url fetch with a 20 second wait | `ingestUrlAttachment` | `packages/pipeline/attach.ts` |
| The url Source screen | `screenSource` | `apps/worker/workflows/screenSourceActivities.ts` |
| A page's card: title, description, image, favicon | `loadOrFetchLinkPreview`, the `link_previews` table, the og tag reader | `apps/api/chat/linkPreviews.ts`, `packages/pipeline/linkPreview.ts`, `packages/db/schema/chat.ts` |
| A preview image served from this origin | `GET /api/link-previews/:id/image` | `apps/api/chat/linkPreviews.ts` |
| The link preview's rate limit | `linkPreviewRateLimiter` | `apps/api/rateLimit.ts` |
| A page stored once by canonical url | `resources`, `toCanonicalUrl`, the ingest's Resource insert and fetched body store | `packages/db/schema/scans.ts`, `packages/contracts/canonicalUrl.ts`, `packages/pipeline/ingest/storeResources.ts` |
| Reuse of a stored page | `loadStoredPage` | `packages/pipeline/ingest/url.ts` |
| The unsafe judgment and flag | `scoreResource`'s `isUnsafe`, `markResourceSafety`, `resources.is_unsafe` | `packages/pipeline/review/resourceScoring.ts` |
| No preview image for an unsafe page | `loadUnsafeLinkPreviewUrls` | `apps/api/chat/linkPreviews.ts` |
| A Topic's review context | `loadReviewContext`, `buildTopicScanContext` | `packages/pipeline/attach.ts` |
| Text classification at publish | `classifyUserText` through the Topic Post publish | `packages/models/moderation.ts`, `apps/api/topicPost/topicPostModeration.ts` |
| Image moderation that fails closed | `toStrictImageModeration`, `classifyImage` | `apps/api/moderation.ts`, `packages/models/moderation.ts` |
| A Topic Post's image from bytes | `toTopicImageOriginal`, `storeTopicPostImageFiles`, `replaceTopicPostImage` | `packages/pipeline/topicImages/topicImageFiles.ts`, `packages/pipeline/topicPosts/topicPostImageRenders.ts` |
| A Topic Post's image upload | `POST /topic-posts/:id/image` | `apps/api/topicPost/topicPostImagesRoute.ts` |
| Body images | `toTopicPostBodyImage`, `storeTopicPostBodyImage`, `topicPostBodyImageLimit` | `packages/pipeline/topicPosts/topicPostBodyImageFiles.ts`, `packages/contracts/plans.ts` |
| The body sanitizer | `sanitizeTopicPostHtml` | `apps/api/noteHtml.ts` |
| Summary | `summarizeTopicPost`, `summarize-topic-post.md`, `summarizeTopicPostWorkflow` | `packages/pipeline/topicPosts/summarizeTopicPost.ts`, `packages/models/prompts/`, `apps/worker/workflows/publishTopicPost.ts` |
| Coffee Break Discussion | the discussion script, its checks, the 15 minute wait, Regenerate, billing | `packages/pipeline/topicPosts/topicPostDiscussionScript.ts`, `topicPostDiscussions.ts`, `write-topic-post-discussion.md` |
| Viewer counts | `addViewer`, the sweep, `POST /topicPosts/:id/view` | `packages/db/viewerCounts.ts`, `apps/worker/syncViewerCounts.ts`, `apps/api/counts/countsRoute.ts` |
| Page head and sitemap | `topicPostPageHead`, the sitemap | `apps/api/topicPost/topicPostPageHead.ts`, `apps/api/seo.ts` |
| MCP reads | `read_topic_posts`, `read_topic_post`, `toFencedTopicPost` | `apps/api/mcp/topicPostTools.ts` |
| Topic Post chat | the Topic Post's context | `packages/pipeline/chat/retrieveTopicPost.ts` |
| Editor, page, card, info popup | `TopicPostEditor`, `TopicPostPage`, `TopicPostCard`, `TopicPostInfo` with web and mobile adapters | `packages/core/components/`, `apps/web/src/components/topicPost/`, `apps/mobile/src/components/topicPost/` |
| Labels and the details line | `TOPIC_POST_LABELS`, `toTopicPostDetails` | `packages/core/lib/topicPosts.ts` |
| Link card | `LinkPreviewCard` | `apps/web/src/components/common/LinkPreviewCard.tsx` |
| Favicon and domain | `HostFavicon` | `apps/web/src/components/common/HostFavicon.tsx`, `apps/mobile/src/components/topic/TopicFindingSummary.tsx` |
| Field with an × | the search bar's Clear search button | `apps/web/src/components/search/SearchBar.tsx`, `apps/mobile/src/components/search/SearchBar.tsx` |
| An out link button | the Open button with the `ExternalLink` icon, `openInNewTab`, `openExternalLink` | `apps/web/src/components/note/NoteToolbar.tsx`, `apps/web/src/lib/externalLinks.ts`, `apps/mobile/src/components/note/NoteToolbar.tsx` |
| Visitors line | `ViewerCountLine` | `packages/core/components/ViewerCountLine.tsx` |
| Plain text with a limit | the `Textarea` primitive and the Regenerate hint's length limit | `apps/web/src/components/primitives/textarea.tsx`, `packages/core/components/TopicPostDiscussionCard.tsx` |
| Evals | the summary and discussion evals | `evals/topic-post-summary/`, `evals/topic-post-discussion/` |

## Goals / Non-Goals

**Goals:**

- A link Topic Post is a Topic Post: every read, card, permission, reaction, Comment thread, report, and delete works
  on it without a second code path.
- A written Topic Post's editor in published mode, its page, its card, and its existing tests and stories are
  unchanged.
- The page text reaches models only.

**Non-Goals:**

- Auto-import from a feed, writing Topic Posts through MCP, scoring a link Topic Post's url into the next Scan, and a
  card whose title links out, as the proposal states.
- Link Clicks in Specials (see D10).

## Approved decisions

Approved on 2026-12-10, with the stored kind (D1), the article's card under the header (D8), and the Copy
section added. The sections below give the reasons.

| Question | Decision |
| --- | --- |
| How a read tells the two kinds apart | A stored `kind` column, `written` or `link`, with check constraints that hold each kind's shape (D1) |
| Where a link Topic Post stores its page | Both existing tables, each for its own job: the `link_previews` row for the card, the page's Resource for the private text and the unsafe flag. `topic_posts.link_url` holds the canonical url and no foreign key (D2) |
| How the Resource meets Topics that hold it as a Finding | The link Topic Post writes only the page text if none is stored and the unsafe flag. It never writes or changes a Finding, and an existing Finding follows the unsafe Resource rules already in place (D2) |
| Screening | In the publish request. A page that cannot be fetched, such as a paywall, publishes on its preview, with the text classification and the image moderation, and the report button and admin delete cover the rest. A page Carl cannot judge, for a spent budget or a failed call, does not publish (D3) |
| The image | The page's preview image, from the bytes the link preview already stored, through the upload path's moderation and files, origin `linkPreview`, drawn image as the fallback (D7) |
| Whose budget | The author's, for the fetch, the safety judgment, the summary, and the Coffee Break Discussion. No daily spend cutoff applies to any of them. The discussion keeps its monthly Podcast Episodes cutoff (D4) |
| The note's limit | 500 characters, the Regenerate hint's limit (D5) |
| What the Scan context reads | The title, the summary, and the note, never the page text (D5) |
| How Link Clicks are counted and stored | Distinct people, all time, in the viewer counter as a new kind, synced into `topic_posts.link_click_count`, shown to the author only. Not in Specials (D10) |
| The page's header | The title, Posted by, and the details line, with no image. The article's card below it shows the page's image (D8) |
| Shared components that change | Six, each behind an optional prop or a link-only branch (D11) |
| New components | None (D11) |

## Decisions

### D1. A link Topic Post is a Topic Post of kind link

`topic_posts` gains `kind` (a `topic_post_kind` enum of `written` and `link`, not null, default `written`), `link_url`
(nullable, canonical), `link_word_count` (nullable, the article's words once Carl reads its page), and `pending_edit`
(nullable jsonb, a published Topic Post's unpublished edit, loaded only on the author's paths). Check constraints hold
each kind's shape, as `chat_turns` does: a `link` row has a `link_url`, and a `written` row has none. Every read tells
the kinds apart by `kind`, never by which columns are null, which is the domain model's rule for a table with kinds.
Every existing row becomes `written` through the default.

The contracts add `kind`, `linkUrl`, and `linkWordCount`, the helper `toLinkTopicPostUrl`, and the
`LinkTopicPostRejection` codes a write is refused with. The domain comes from the existing `toHostWithoutWww` and is
never stored. The mobile app reads `kind` with an unknown case that renders as written, as the tolerant client reads do
for a display enum.

Names, cleared against the domain-model skill: **written Topic Post**, **link Topic Post**, **Topic Post kind**
(`written` | `link`), `linkUrl`, and **Link Click** (`linkClickCount`, viewer kind `topicPostLinkClick`). "Post"
stays out of identifiers alone. The skill gains these rows in the same change.

### D2. Storage: the link preview row for the card, the Resource for the page

The card already lives in `link_previews`, keyed by the normalized url, with an encrypted title and description and
a rehosted image. The editor and the page read it through `loadOrFetchLinkPreview`, so no second preview table exists.

The page text needs a private home that models can read and that holds the unsafe flag. That is a Resource:
unique by canonical url, Markdown content in object storage, `is_unsafe`, `fetched_at`. At publish the link Topic
Post inserts the Resource the way the ingest does (`onConflictDoUpdate` that keeps every field) and stores the fetched
body through the ingest's fetched body store, which the change exports. A Resource whose text was fetched within the
url ingester's content window is read through `loadStoredPage` and not fetched again.

The Topic Post finds its Resource by `toCanonicalUrl(link_url)`. A foreign key was rejected: Resources are never
deleted, and the lookup is on a unique index.

A Resource the link Topic Post creates is an orphan: no Finding points to it. That is already a normal state, and a
later Scan that finds the url reuses the stored text. The link Topic Post never inserts or updates a Finding. Its
safety judgment writes `is_unsafe` with `markResourceSafety`, which is what a Scan's judgment writes, so an existing
Finding of another Topic follows the rules in the resource-safety spec unchanged.

### D3. The publish screen runs in the publish request

Publishing a link Topic Post, and publishing an edit that changes a published one's link, runs these steps in the api,
in order. A link-changing edit's publish counts against the day's Topic Post writes first, as a publish does:

1. `toFetchableUrl` on the url. A refusal is "Carl can't open this link." This also runs on every draft save that
   sets a link, so a bad link never reaches the draft.
2. The Resource's `is_unsafe`. A marked Resource is "Carl can't share this page." with no fetch.
3. The stored text through `loadStoredPage`, or `fetchContent` bounded by a 20 second limit that no request outlives,
   billed to the author through `runUserPaidCall` under a new spends kind `topicPostPageFetch`.
4. The cheap tier's scoring call on the text against the Topic's review context, billed to the author's key. The score
   is discarded, `markResourceSafety` writes the judgment, and an unsafe judgment is "Carl can't share this page."
5. `classifyUserText` over the title, the note, and the preview's title and description, as a written Topic Post's
   publish classifies its text. The card shows the preview's texts on every link Topic Post, so every publish reads
   them.

A page that cannot be read (a dead host, a timeout, a Firecrawl failure, no text) fails step 3, skips step 4, and
publishes on its preview: the brief asks that publishing still works. A spent budget, for the fetch or the scoring call,
and a failed scoring call refuse the publish instead: the first with the response a spent budget gets, the second with
`unchecked-page`. Publishing on the preview there would let an author with a spent budget share any page, judged or not.
The scoring call reuses the existing unsafe judgment instead of a new classifier. `classifyUserText` was considered for
the page text and rejected: it judges user text, not reporting, so it would refuse news about a war, which the scorer is
told to allow.

A background screen after publish was rejected: an unsafe page would show on the home and in the news until the
screen finished.

### D4. Billing and spend cutoffs

| Call | Billed to | Spent monthly budget | Daily spend cutoff |
| --- | --- | --- | --- |
| Page fetch at publish or link change | author, `topicPostPageFetch` | the publish is refused | none |
| Safety scoring call | author's key | the publish is refused | none |
| Summary | author's key, as today | no take, and the author's Regenerate | none |
| Coffee Break Discussion | the person who starts it, as today | not recorded, as today | none, as today. The monthly `podcastEpisodes` cutoff still applies |
| Text classification | platform, `textModeration`, as today | not billed to the user | none |

The daily spend cutoffs pause scheduled Scans, repeat Podcast Episodes, and chat. A publish is none of those, and a
cutoff that silently blocks a publish would break the rule that nobody is told about a cutoff.

### D5. The note is plain text in the body column, and the Scan context reads it

A link Topic Post's note is stored in `html` as `<p>` paragraphs, with the sanitizer's link mode keeping only
paragraphs and text. Keeping it in `html` lets search, the text classification, the chat, and the MCP body read work
unchanged. Its limit is 500 characters, the Regenerate hint's, counted over its text. The save payload includes
`kind` and `linkUrl`, and the payload's schema rejects a `link` kind without a url and a `written` kind with one.
The server sanitizes the body by the kind.

The Scan context reads a link Topic Post's title, summary, and note. Reading the page text there was rejected: the
article is someone else's words and would steer the Topic's Scans with them, and the Scan context is not where the
brief places the page text's readers. Topic Memories, which copy calls Takeaways, read kept Findings only, so they
read no Topic Post today and the change adds none.

### D6. Summary and discussion prompts

`summarizeTopicPost` gains a link branch with its own prompt, `summarize-link-topic-post.md`. Its inputs are the
Topic's name and prompt, the domain, the page text cut at the existing 12,000 characters, and the note, each fenced.
The prompt asks why the article matters for the Topic, forbids retelling it section by section and quoting more than a
short phrase, and asks Carl to say it is a preview if the text reads as a teaser or a paywall notice. A code check
finds any run of 10 words of the page text (lowercased, punctuation stripped) outside the title, or a page sentence of
8 or more words repeated with at least three in four of its words in order, and rewrites once with the reason, then
stores no summary. The check reads only the part of the page the prompt read, with the page's index built once. Without
page text Carl writes the take from the preview's title and description in the page text's place, and `link_word_count`
stays unset. The page's own description is never stored as the summary: it would show under Carl's name in his voice.

The Coffee Break Discussion uses `write-link-topic-post-discussion.md` beside the written prompt, with the same hosts,
fences, Comment crediting, and seven minute limit. Its own share is a fixed two minutes, 300 words, whatever the
article's length, because a length that grows with the article asks the hosts to retell it. Each shared Comment still
adds its exchange. The call returns the one or two points it chose before its turns, so the hosts spend the conversation
on those points instead of walking through the article. `toCheckedDiscussionTurns` gains the same check against the page
text, so a script that reads a passage aloud, even with a word or two changed, is rejected and written again, and a last
draft that still does fails the recording. An unread page's discussion reads the preview's title and description, as the
summary does. The written and link prompts share their common rules through prompt fragments. Naming the site is a
prompt rule checked by the eval rubric. A code check for it was rejected: a site's spoken name often differs from its
domain, so it would reject good scripts.

Both prompts gain eval cases: a full article and a paywalled teaser, with rubrics for retelling, quoting, the preview
line, and naming the site.

### D7. The image comes from the stored link preview through the upload path

After the screen passes, the publish reads the link preview's stored image bytes, the copy the card already shows, so
no request goes to the page's host. An image at least 600 pixels wide goes through `toStrictImageModeration`,
`toTopicImageOriginal`, `storeTopicPostImageFiles`, and `replaceTopicPostImage` with origin `linkPreview`, which is
what an upload does. Any miss falls back to the drawn image: the worker's existing render runs if the Topic Post has no
image when the workflow reaches that step. The step runs after the publish responds, in the same background chain that
then starts the publish workflow, so the workflow still sees its result.

The page's link card shows the preview's image only while the Topic Post's image origin is `linkPreview`, which means
that image passed the strict moderation and the size check. Nothing else moderates the raw preview image, and a narrow
or flagged one leaves the card with its texts alone.

The stored origin set `storedTopicImageOrigins` gains `linkPreview`, and the response set `topicImageOrigins` keeps
`generated` and `uploaded`. `toTopicImageOrigin` reports `linkPreview` as `uploaded` in every response, because the
live 0.1.0 snapshot reads the origin as a strict enum. The Postgres enum is shared, so the Topic and Podcast Episode
origins accept the value too and never write it. A changed link replaces the image only while its origin is
`linkPreview`. The page's image is written only while the Topic Post keeps the image hash and the link it was made for,
so an upload or a second link change during its moderation wins, and the unused files go after the grace.

Resource Images were considered and rejected for this: they fetch up to 24 images to keep six for films, which is
more fetching than one card image needs.

### D8. The link Topic Post page

The core `TopicPostPage` gains a link branch:

- The header keeps the title, the byline row, and the details line, with no header image and no info popup: the
  article's card below shows the image.
- `Posted by` comes from `TOPIC_POST_LABELS.postedBy` through the Byline's existing label prop, with no date. The
  details line under the reactions holds the publish date, the article's reading time from `link_word_count`, or
  `<domain> ↗` until Carl reads the page, and the Comment count, as a written Topic Post's holds its own reading time.
- The `LinkCard` slot, the shared `LinkPreviewCard` with the page's image, follows the header, then the discussion card.
- The `Takes` slot follows the discussion on every Topic Post: Carl's Take with Carl's avatar, the summary, a play
  button that reads it aloud for a signed-in reader, and the author's Regenerate. A link Topic Post's note follows under
  "<username>'s Take". "Carl is reading…" shimmers in place of a summary for five minutes after the publish, or after an
  edit's publish that changed the link and cleared the take. With no summary after that, the author sees "Carl has no
  take on this post yet." with Regenerate, and anyone else sees no card. The MCP view shows no Regenerate, no no-take
  card, and no play button. A written Topic Post's body follows the card.
- While the page loads, it shows a link Topic Post's loading frame for a Topic Post the reader last opened or loaded as
  one, kept in `openedTopicPostStore` for the newest 200 and saved in the web's local storage, and a written Topic
  Post's otherwise.

### D9. The editor

The core `TopicPostEditor` gains three optional adapter slots: `LinkInput`, `LinkCard`, and `NoteInput`. Its
`Layout` gains optional `linkInput` and `linkCard` props, placed under the title. A published written Topic Post's
editor passes neither and renders as before.

- `LinkInput` is the Nightshift `Input` with the search bar's × button, on both apps.
- A value that parses as an http or https url switches to link mode: `toolbar` is null, `NoteInput` (the web
  `Textarea` primitive, the mobile multiline `TextInput` in the title input's style) replaces the rich text `Input`,
  and the footer's label is the note's length against 500.
- The draft saves the link through `useTopicPostSave`'s debounce, then reads `GET /topic-posts/:id/link-preview`. The
  title prefills from the preview only if the title is empty.
- The × saves `linkUrl: null` and returns to written mode with the title and the note's text kept as a paragraph.
- `isTopicPostComplete` gains the kind: a link Topic Post needs a title, a link, and a note within 500 characters.
- `LinkCard` in the editor is the full `LinkPreviewCard` with the preview's image, title, favicon, and domain, served
  from the link preview's own image route as a chat card's is.
- Errors show as the editor shows them today, in its error toast on the web and its error notice in the mobile app.

### D10. Link Clicks

`POST /topicPosts/:id/link-click` sits in the counts route beside the view route and runs the same origin, rate limit,
crawler, and access checks. It calls `addViewer` with a new kind `topicPostLinkClick`, a HyperLogLog of distinct
people, and the sweep copies it into `topic_posts.link_click_count`. Its counter is saved in its own
`viewer_counters.topic_post_link_click_id` column, as each kind's is, so a Redis restart merges it back. The shared
client in `packages/client/viewerCountsClient.ts` sends it with `keepalive`, as it sends a view, beside `openInNewTab`
on the web and `openExternalLink` in the mobile app, so a failed count never blocks the open.

The count reaches the author only: the counts endpoint is shared at the edge, so the author's page read includes
`linkClickCount`. `ViewerCountLine` gains an optional `extraCount` prop that the web and mobile adapters render with
their existing `Count` element after the Visitors, spaced as a Topic page's Followers are.

Specials were considered and left out: a Specials chart reads daily counts, and Link Clicks are all-time distinct
people. Joining them needs a daily count kind and a chart, which is a separate decision.

### D11. Components

| Component | Change | What keeps written Topic Posts unchanged |
| --- | --- | --- |
| `LinkPreviewCard` | moves to `packages/core/components/` with web and mobile adapters, gains optional `onOpen` | without the props the web adapter renders the same markup and classes, and its stories are unchanged |
| `TopicPostEditor` | optional `LinkInput`, `LinkCard`, `NoteInput` slots and `linkInput` and `linkCard` layout props | a published written Topic Post passes none |
| `TopicPostPage` | link branch, `LinkCard` and `Takes` slots | the written branch is the current code |
| `TopicPostCard` | details read the article's reading time for a link Topic Post, or `<domain> ↗` until Carl reads it | `toTopicPostDetailsText` keeps the written output |
| `TopicPostInfo` | the byline section's label reads Posted by for a link Topic Post | the label comes from the kind |
| `ViewerCountLine` | optional `extraCount` | absent renders as today |

Mobile's `HostFavicon` moves from `TopicFindingSummary.tsx` to `apps/mobile/src/components/common/HostFavicon.tsx`, so
the mobile card adapter and the Finding summary share it. Both apps keep a `HostFavicon`, so `apps/mobile/parity.md`
gains a row for it as a platform difference: the web renders an `img`, the mobile app an `Image`.

**New components:** none. Every slot above is an adapter of an existing Nightshift primitive or shared component.

### D12. Privacy checks

One test fixture holds a page text with a marker sentence found nowhere else. The test publishes a link Topic Post with
it and asserts the marker is absent from: the page html, the page read, the card and list reads, the search results,
`read_topic_post` and `read_topic_posts`, the Topic's feed, the sitemap, the llms files, and the page head. The
model-facing builders (summary, discussion, safety call) are the only code that calls `getResourceContent` for a link
Topic Post, and a test reads their inputs to confirm they hold it.

## Copy

Every new customer-facing string, on the web and in the mobile app unless the row says otherwise. Strings marked
brief come from the brief. The rest were approved on 2026-12-10, two of them reworded, and go into `TOPIC_POST_LABELS`,
the domain-model skill, and the Persona & Voice page in Notion.

| String | Where it appears | Source |
| --- | --- | --- |
| Share an article | The link field's accessible name, read by a screen reader, under the title in a draft's editor and a published link Topic Post's editor | brief |
| Draft | The author's status beside Publish at the top right of a draft's page | user |
| Edited | The author's status beside Publish at the top right of a published Topic Post with an unpublished edit | user |
| Paste a link | The link field's placeholder | approved |
| Clear link | The accessible name of the link field's ×, read by a screen reader, in a draft's editor | approved |
| Your take (optional) | The note's placeholder in link mode, under the title and the link field | brief |
| N of 500 characters | The editor footer's length in link mode, where a written draft shows "240 of 300 words" | approved |
| Carl can't open this link. | The editor's error after a link the url guard refuses | approved |
| Carl can't share this page. | The editor's error after a publish, or a changed link's publish, whose page is unsafe | approved |
| Carl couldn't check this page just now. Try again in a minute. | The editor's error after a publish whose page's safety judgment failed | ship review |
| Posted by | A link Topic Post's byline on its page and its card, and its info popup's section label, where a written Topic Post reads Written by | brief |
| `<domain> ↗` | A link Topic Post's details line on its page and its card until Carl reads the article, where a written Topic Post shows its reading time | brief |
| Share a post | The link card's heading in a new draft's editor | user |
| or | The divider between Share a post and Write your own in a new draft's editor | user |
| Write your own | The written card's heading in a new draft's editor | user |
| New post | An unpublished Topic Post's editor heading, and the Topic's actions menu option | user |
| Carl's Take | The takes card's first heading, over Carl's summary | user |
| Carl is reading… | The takes card's shimmering line while the summary is written | user |
| Carl has no take on this post yet. | The takes card's line for the author when no summary came | ship review |
| Regenerate | The author's button at the right of Carl's Take | user |
| `<username>'s Take` | The heading of the author's note in the takes card | user |
| Coffee Break Discussion | The discussion card's title and every place the recording is named, in place of Coffee Break Recap | user |
| Your take | The note's accessible name in the editor | brief |
| Link clicks: M | After "Visitors: N" on a link Topic Post's page, spaced as a Topic page's Followers, for its author alone | approved |

Existing strings in new places: Carl's Notes still heads the summary in a card's info popup.

## Risks / Trade-offs

- [A page that cannot be read publishes unscreened] → Its preview's title and description pass the text
  classification, its image shows only after the image moderation passes, the report button and admin delete work,
  and a later Scan that marks the Resource unsafe stops a link change.
- [An author whose budget is spent cannot publish a link Topic Post] → Carl could neither judge the page nor write a
  take. The spent-budget response says so, and a written Topic Post still publishes.
- [Publish takes up to about 25 seconds for an unfetched page] → The Publish button shows Publishing, as it does now.
  A page fetched within the content window skips the fetch.
- [Medium and Substack change their markup] → The cleanup lives in one file with the fixtures. A missed control shows
  as extra text the author can delete in the editor before publishing.
- [The page text check rejects a fair summary that names a long title or a quote the article itself quotes] → The
  title is excluded, one rewrite with the reason comes first, and the author may Regenerate a take that was dropped.
- [The shared image origin enum gains a value] → Topics and Podcast Episodes never write it. Responses report it as
  `uploaded`, and a save that names no kind keeps the stored kind, so the live 0.1.0 snapshot stays compatible.
- [The draft editor gains the link field] → The written draft's stories render the empty field. Their visual baselines
  are approved again in the UI tests. The published written editor's baselines do not change.

## Migration Plan

1. One generated migration: the `topic_post_kind` enum, `topic_posts.kind` (default `written`), `link_url`,
   `link_word_count`, `pending_edit`, `link_click_count` (default 0), the two check constraints,
   `viewer_counters.topic_post_link_click_id` with the counters' check widened to it, the `linkPreview` image origin
   value, and the `topicPostPageFetch` spends kind, one `ALTER TABLE` a table, `viewer_counters` first, under a 3 second
   lock timeout. It runs on deploy. Every existing Topic Post becomes a written Topic Post, which the constraints
   accept.
2. The api, worker, and web ship together. The mobile app reads the new fields as optional.
3. `bun run prompts:sync:prd` after deploy for the two new prompts.
4. After the push, record `0232_acoustic_plazm` in the shared dev database, which ran its SQL by hand: insert the
   sha256 of the pushed `.sql` file and its journal `when` into `drizzle.__drizzle_migrations`. Without that row the
   Smoke workflow's `db:migrate` runs the SQL again and fails on the enum that already exists.
5. On iPhone, before the push: the shared single-line field now ends an overlong value with an ellipsis. Check that
   the login fields, search, and an inspection's repository url field still look right with long values, and that
   mobile Finding rows look right with the round favicon chip.
6. Rollback: a revert leaves the columns unread. Link Topic Posts then read as written Topic Posts whose body is the
   note.
