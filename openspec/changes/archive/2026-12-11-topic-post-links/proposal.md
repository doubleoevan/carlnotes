# Proposal

## Why

A Topic's editors can only share what they wrote themselves. The most common thing a Topic's people want to share is an
article from another site, and today they paste it into a Comment or a chat, where it gets no card, no summary, and no
Coffee Break Discussion.

## What Changes

- The Topic Post editor gains one always-visible optional field above the title on a draft: Share an article, paste a
  link. A link switches the editor to link mode: the toolbar hides, the link card shows, the title prefills from the
  page, and the body becomes a plain-text note of at most 500 characters. An × clears the link and keeps what was
  typed. A url pasted into a written body stays an ordinary link.
- A **link Topic Post** publishes with a title and a link and skips the 300 word minimum. Before it publishes, the page
  is fetched once through the url Source screen's fetch and judged by the scorer's safety call. A page judged unsafe
  cannot publish, and neither can a page Carl cannot judge for a spent budget or a failed call. A page that cannot be
  fetched still publishes on its free preview, whose texts pass the text classification.
- The fetched page text is stored on the page's Resource and read only by models: the summary, the Coffee Break
  Discussion, and the safety judgment. It never renders on any page, feed, MCP read, or search.
- Carl writes a link Topic Post's summary from the page text and the author's note: why the article matters for the
  Topic, a preview for a teaser, and a take written from the link preview's title and description for a page that
  could not be fetched. A code check rejects a summary that quotes a passage, and the page's own description is never
  shown as Carl's Take.
- A link Topic Post's Coffee Break Discussion reads the page text, the note, and the shared Comments. The hosts name the
  site and never read a passage aloud, and a script that does is rejected.
- The image of a link Topic Post is the page's link preview image, read from the copy the link preview already
  stored and checked by the image moderation, with the drawn image as the fallback. Its origin is recorded as
  `linkPreview`.
- The link Topic Post page reads: the title, Posted by <author> for <Topic>, the details line with the date and the
  article's reading time, the article's card with its image once moderated, the Coffee Break Discussion, and a card
  of Carl's Take with the author's take under it. Its card shows the article's reading time, or <domain> ↗ until Carl
  reads it, where a written Topic Post shows its own, everywhere a Topic Post card shows.
- Every Topic Post's page shows Carl's Take after the Coffee Break Discussion: Carl's first-person summary of at most
  900 characters, read aloud by its play button, with Regenerate for the author.
- Each person who opens the article from the Topic Post page's link card counts once as a **Link Click**,
  shown to the author beside Visitors.
- `read_topic_posts` and `read_topic_post` return a link Topic Post's link and domain, never the page text.
- `LinkPreviewCard` moves into `packages/core/components/` with web and mobile adapters. The web card renders as
  before.

## Capabilities

### New Capabilities

- `topic-post-links`: link Topic Posts, from the editor's link field through the publish screen, the summary, the
  image, the page, the card, and Link Clicks.

### Modified Capabilities

- `topic-posts`: the 300 word minimum, the rich text body, the page's order, the image, the summary, the info popup's
  byline, the Scan context, the details line, and editing each now distinguish a written Topic Post from a link Topic
  Post.
- `topic-post-discussions`: the recording is named the Coffee Break Discussion, a link Topic Post's discussion reads
  its page text at a fixed length, and a script that reads a passage of the page aloud is rejected.
- `topic-post-chat`: a link Topic Post's chat reads its link and summary and never its page text.
- `link-previews`: a link Topic Post's preview comes from the shared preview cache through its own route, and the
  shared card renders it on the web and in the mobile app.
- `resource-safety`: a link Topic Post's page gets the scorer's safety judgment before it publishes, an unsafe
  Resource cannot be linked, and a Topic Post whose page is marked unsafe later stays published.
- `viewer-counts`: Link Clicks are counted and shown to the author beside Visitors.
- `mcp-server`: the Topic Post reads return the link and the domain.
- `mcp-views`: the topic post MCP view shows Carl's Take and the Coffee Break Discussion, with no Regenerate.

## Impact

- **Schema:** `topic_posts` gains `kind` (`written` or `link`), `link_url`, `link_word_count`, `pending_edit`, and
  `link_click_count`, with check constraints that hold each kind's shape. The stored image origin enum gains
  `linkPreview`, which responses report as `uploaded`. The spends kinds gain `topicPostPageFetch`.
- **Contracts:** the save payload gains `kind` and `linkUrl`. The card gains `kind` and `linkUrl`. The page response
  gains `linkPreview` and the author's `linkClickCount`. New routes: the draft's link preview, Carl's Take's regenerate,
  and the Link Click. The live 0.1.0 snapshot stays compatible: the response's image origin keeps its two values, the
  save's `kind` and `linkUrl` are optional, and every new response field is optional for the mobile app's tolerant
  reads.
- **Pipeline:** there are two new prompts beside `summarize-topic-post.md` and `write-topic-post-discussion.md`, each
  with an eval case for a full article and a paywalled teaser.
- **Components:** core `TopicPostEditor`, `TopicPostPage`, `TopicPostCard` details, `TopicPostInfo` label, and
  `ViewerCountLine` each change behind an optional prop or a link-only branch. `LinkPreviewCard` moves to core with
  an optional `onOpen` prop. No new component.
- **Docs:** the domain-model skill, `apps/api`, `packages/pipeline`, and `apps/mobile` AGENTS.md,
  `apps/mobile/parity.md`, and the Persona & Voice page in Notion.
