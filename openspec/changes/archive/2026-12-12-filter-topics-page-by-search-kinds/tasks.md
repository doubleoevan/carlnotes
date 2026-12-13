# Tasks

## 1. The topic feed request

- [x] 1.1 Add `TOPIC_FEED_KINDS`, `toTopicFeedKind`, and an optional `topicKind` to the topic feed query, and send it
  from the topic client
- [x] 1.2 Filter Your topics and Followed topics by `topicKind` in `apps/api/topic/feeds.ts` before they are paged and
  counted
- [x] 1.3 Add `toKeptTopicFeedKind` to `packages/core/lib/searchResultKindCards.ts` with a unit test, and send a
  request with `topicKind` from `useTopicFeedState`

## 2. The Topics page

- [x] 2.1 Pass the kept topic kind from the web topic feed provider on the Topics page only
- [x] 2.2 Filter every section's rows on the Topics page, and hide a section the filter leaves with no topic
- [x] 2.3 Verify in the browser that turning Topics and Inspections off and on filters each section and its count
  signed out, and that a section left with no topic hides. The signed-in sections are checked in production

## 3. Story names

- [x] 3.1 Rename both apps' `NewsList.stories.tsx` to `TopicUpdatesList.stories.tsx` with the `Social/TopicUpdatesList`
  title, and update the mobile focused Storybook, the web references, and the web AGENTS.md
- [x] 3.2 Remove the wrong `SearchRowTopicLink.tsx` entry from the structure audit's moved-file list, and add the
  story rename
