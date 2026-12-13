# Proposal

## Why

The Filters menu's Topics and Inspections kinds pick the topic cards on the home, profile, and team pages, but not on
the Topics page. A reader there can't hide inspection Topics to see only the topics that run Scans, or the reverse.

## What Changes

- On the Topics page, the Filters menu's Topics and Inspections kinds pick the topics every section lists: an inspection
  Topic shows while Inspections is kept, and any other topic while Topics is kept.
- Your topics and Followed topics are paged on the server. The topic feed request takes an optional `topicKind`, and the
  api filters those two sections by it before it pages and counts them, beside the tag filter. So their pages and counts
  match the topics shown.
- Staff pick topics and Popular topics are paged in the browser, so the page filters their rows and their counts follow.
- A section the filter leaves with no topic hides, so the call to start a topic shows only for an empty section with
  both kinds kept. Every section hides while both kinds are left out.
- Only the Topics page sends `topicKind`. The mobile app and the MCP views send none and read every topic.
- The Social/NewsList stories in both apps become Social/TopicUpdatesList, matching the component they show. A wrong
  entry in the structure audit's moved-file list is removed.
- No new ui.

## Impact

- `packages/contracts/topics.ts` has `TOPIC_FEED_KINDS`, `toTopicFeedKind`, and `TopicFeedQuery.topicKind`, and
  `packages/contracts/routeShapes.ts` validates `topicKind`.
- `apps/api/api.ts` and `apps/api/topic/feeds.ts` filter the paged sections by it.
- `packages/client/topicClient.ts` and `packages/core/hooks/useTopicFeedState.ts` send it.
- `packages/core/lib/searchResultKindCards.ts` has `toKeptTopicFeedKind`.
- `apps/web/src/providers/TopicFeedProvider.tsx` and `apps/web/src/pages/TopicsPage.tsx` read the kinds from the
  search bar store.
