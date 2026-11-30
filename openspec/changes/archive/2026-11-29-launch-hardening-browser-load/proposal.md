# Proposal

## Why

On November 13 a signed-in layout sent eight requests and 74 database queries before the page's own reads. This
change reduces the work between opening a page and seeing its content, and between pressing Play and hearing sound.

## What Changes

- **The layout's requests.** The feed loads only where a reader mounts and once the session is known, prefetched on
  intent. One badges read returns every count to one poll, with the existing badge routes left for shipped builds.
  Team statuses load only with a session. The layout budget is three requests for a user and one for a visitor.
  Suggested replies use the chat's existing data and add zero requests at startup.
- **The first paint.** The header and the home choose the signed-in face from the cookie flag and start their reads
  at mount. The Topic's first film card and an episode's player get sized artwork. The first three home cards load
  eagerly, and the visitor's hero gets two WebP widths. A Topic Post's body has the same HTML and image dimensions
  before and after hydration.
- **The bundle and the press.** Dialogs and panels a person may never open load on intent, analytics loads after
  hydration with the first page view still captured, the router preloads on intent, and a press sets its source
  inside the gesture, through the route that counts the play. The Journal loads on intent. The private chat panel
  carries its suggested-reply hook and button.

Nothing a person reads changes. The mobile app gets the badges read and the page reads in its next build, and every
shipped build keeps working.

## Capabilities

### New Capabilities

- `layout-requests`: what a layout fetches at load and on a timer, and its budget of three requests signed in.
- `page-load`: the first paint, image priority, lazy imports preloaded on intent, and a press that starts playback
  inside the gesture.

### Modified Capabilities

- `topic-feed-state`, `note-badges`, `comment-mention-badges`, `mobile-chat`, `activity-page`: the feed's enabled
  rule and the one badges poll.
- `topic-cards`, `topic-video-player`, `topic-video-rendering`, `user-avatars`,
  `home-page`: image priority, the film image's sizes and their backfill, lazy avatars, and the hero image.
- `topic-posts`, `topic-detail-page`: the body rendered the same on both sides, and the header and first film card image
  left out of the hydrate-in animation.
- `podcast-episode-player`, `monitoring-analytics`, `performance-telemetry`, `ui-routing`: the press, analytics
  after hydration, the layout's request budget, and preload on intent.

## Impact

- `packages/core`: `useTopicFeedState.ts`, `updateBadgePoll.ts`, `useNoteBadges.ts`, `TopicImage.tsx`,
  `topicPostBodyHtml.ts`, the play actions and stores.
- `apps/web`: `TopicFeedProvider.tsx`, `Header.tsx`, `HomePage.tsx`, `_layout.tsx`, `client.tsx`, `router.tsx`,
  `visitAnalytics.ts`, the lazy dialogs and panels, the Topic Post reader, `topic-image.tsx`, `Avatar.tsx`.
- `apps/api`: a badges route, the film image route's sizes, a storage origin read, the summary's two new fields.
- `packages/contracts`: the badges contract, `podcast.ts` (two optional fields), `topicImages.ts` (the film sizes).
- `packages/db`, `packages/pipeline`: film image keys, six sizes on every new image write, and a backfill that
  fills missing sizes from stored images.
- `apps/mobile`: the badges poll and image priority in its next build.
- The November 13 figures are historical. Before task 1.1, measure the current build with the shipped page reads
  and suggested replies. Repeat the same measurements after implementation and record both sets in design.md.
