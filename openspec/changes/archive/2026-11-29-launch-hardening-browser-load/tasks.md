# Tasks

Part C of the launch hardening work. Groups 1 to 3 are the request's items Eighteen to Twenty, one group each.
Group 4 holds a finding from the closing read, marked with its id from the findings table in `launch-hardening`'s
design. Group 5 covers integration. The page reads and private-chat suggested replies are on `main`.

Before task 1.1, capture a fresh baseline on clean `main`. Record the commit, the layout's requests, the route
chunk tables and three built-web Lighthouse runs per page using A.19. Use the same pages, fixtures and settings
in tasks 3.10 and 5.2. The November 13 results are historical.

## 1. The layout's requests (item 18, with finding R18)

- [x] 1.1 Add an `isEnabled` option to the feed query in `packages/core/hooks/useTopicFeedState.ts`, true by default
      so the mobile app is unchanged, export the query's options for a prefetch, and memoize the returned state
      with one shared empty array for pending changes. Verify: `useTopicFeedState.test.tsx` shows a disabled query
      sends nothing and the value is stable across renders
- [x] 1.2 Count mounted readers in the web's `TopicFeedProvider` (the Topics page, the tags row, the Edit topic
      dialog register through one hook), enable the query while a reader is mounted and the session is known, and
      memoize the provider's value. With no reader mounted, a reload marks the feed stale and fetches nothing.
      Verify: a test that a page with no reader sends no feed request, and that a signed-in full page load sends
      one, never two
- [x] 1.3 Prefetch the feed on hover, focus, and touch start of the links to the Topics page and the New Topic
      buttons, with a few seconds of stale time on the prefetch and the query. Verify: a test that hover then
      click sends one request
- [x] 1.4 Add `GET /api/badges` with its contract, client, and registry entry: the chat mention count, the pending
      topic invites, the note badges, the unseen Comment Mentions, and for an admin the open report count, each in
      the shape its own route returns. Leave the six existing routes as they are. Verify: a contract test, the
      freeze check, and a budget for the route
- [x] 1.5 (finding R18) Cache note badges and pending invites per user. Each relevant write changes a durable version in its transaction.
      Verify one indexed version query and no other SQL on a warm poll, including after Redis reconnects.
- [x] 1.6 Read the badges with one poll on the web and on mobile: `startUpdateBadgePoll` takes the one read and feeds
      the five stores, `useNoteBadges` loses its interval and keeps its refresh after a read note, the Comment
      Mentions load skips its first run and keeps its read on a path change and after the person's own Comment,
      and the rooms stay their own read. Verify: `updateBadgePoll.test.ts`, and a test that a signed-in layout
      sends three requests at load (the session, the badges, the rooms) and one every 45 seconds
- [x] 1.7 Load a profile's team statuses only with a session. Verify: a visitor's profile sends no team statuses
      request
- [x] 1.8 Add the layout budget to the web route tests and the shared page-read request list. Expect three
      requests for a signed-in user and one for a visitor. Assert zero requests for suggested replies at cold load.
      The test fails on any extra layout request.
- [x] 1.9 Docs: `apps/api/AGENTS.md`, `apps/web/AGENTS.md`, `apps/mobile/AGENTS.md`, `apps/mobile/parity.md`. Verify:
      the badges route and the one poll are named

## 2. The first paint (item 19, with finding R15)

- [x] 2.1 Choose the header's links and menu and the home's first section from `useIsSignedInBeforeSession`, with an
      avatar-sized placeholder until the session names the user, and keep the home's view event waiting for the
      session. Verify: a route test that a load with a session cookie never renders the visitor's links or the
      "How it works" steps, and that a stale cookie falls back to the visitor's face with no error
- [x] 2.2 Start the home, news, and recap reads at mount if the cookie flag is set. Keep one stable user key through
      session resolution. Test that the reads start early and run once, and that switching accounts or signing out
      cannot expose another user's cached or late-arriving data.
- [x] 2.3 Give the layout route a pending component with no minimum time, built from the existing skeletons. Verify:
      the server's html for a signed-in load holds the shell
- [x] 2.4 Add a priority option to `TopicImage` and its file props, with both apps' adapters: priority loads eagerly
      at high priority, everything else is lazy and decoded off the main thread. Set it on the page header image
      and the home's first three cards (the card renderer gains the index). Verify: the primitive's test, both
      apps' stories, and the component parity check
- [x] 2.5 (finding R15) Give the Topic's first film card and the Podcast Episode page's player poster a sized
      source at high priority. Keep later card images, avatars and small film thumbnails lazy with async decode.
      Check the built HTML for the card grid and the embedded player separately.
- [x] 2.6 Derive page, list, and thumbnail sizes for the film image from a 16:9 table beside the topic image's
      (384 by 216, 120 by 68, 48 by 27, each also at twice that), with their keys in
      `topicVideoKeys.ts`, added to the film's key list so a removed film and a replaced image delete
      them. The image route serves each size, and falls back to the poster under a short cache for a film not yet
      backfilled. The url function derives each size's path from the poster path, so no contract field changes.
      Update `storeTopicVideoImage` to write all six sizes on a first draw, regeneration and upload. Test the
      shared writer, key and URL generation, visibility, fallback and cleanup.
- [x] 2.7 Add a root backfill command that fills missing sizes from each film's stored image. Keep its render
      version. Test a partial set with a fixture. In dev, preserve the 756 existing files for 126 films and verify
      that a second pass writes zero files for complete sets. Check the page-size film card and list-size thumbnail.
- [x] 2.8 Write one string transform in `packages/core/lib/topicPostBodyHtml.ts` that turns a stored body into what
      the reader shows: each image at its stored width and height, lazy and decoded off the main thread except the
      first, list items and checkbox lists as the editor package shows them, and each ordered list's digit width.
      Verify: a test that compares its output with the editor package's reader for stored bodies
- [x] 2.9 Render the Topic Post's body from that transform on the server and in the browser, as a plain element
      with the reader's class, with the reader's rules in the page's own stylesheet, the stored html sanitized
      again on read, and link presses, the broken image class, and code coloring kept. The editor keeps its lazy
      package. Verify: the server's html holds the body's images and code blocks, the article's height is the same
      before and after hydration, and a reader loads no editor chunk
- [x] 2.10 Show the Topic header and first film card image at full opacity from the server-rendered first paint.
      Verify the animation classes on both in `useRevealClassName.test.tsx` and the built page.
- [x] 2.11 Serve the storage origin from one small public read, fetched on the first intent, and append one
      preconnect link with no `crossorigin` attribute on hover, focus, or touch start of a play control. Verify: a
      test that hover adds the link once and sends no request to a counted route
- [x] 2.12 Docs: `apps/web/AGENTS.md`, `apps/api/AGENTS.md`, `packages/db/AGENTS.md`, `packages/pipeline/AGENTS.md`,
      the README's script list. Verify: the film sizes and the backfill script are named

## 3. The bundle and the press (item 20)

- [x] 3.1 Make the Edit topic dialog lazy behind a named loader in `TopicEditorChoiceDialog.tsx`, used by every
      importer, preloaded from the New Topic buttons and the menu's option and again when the choice dialog opens.
      Verify: the layout's static closure holds no Edit topic chunk, and the dialog opens with no loading state
      after a hover
- [x] 3.2 Load the rank dialogs, the Topic Post's share, image and confirm dialogs, Add to AI, and Report issue when
      their action menu opens. Lazy-load `TopicMemoriesDialog` on Journal button hover, focus or touch start.
      Check each dialog is absent from its page's initial scripts.
- [x] 3.3 Share one Video dialog loader between the film button and `ReturnedTopicVideoDialog` for a film returning
      from picture-in-picture. Preload it on button intent. Check that a film card's chunk contains no player.
- [x] 3.4 Make both chat panels lazy with the loading panel as the fallback, preloaded from the chat pill's intent
      handlers. The messages' Markdown loads when a chat opens. Check the built layout imports neither panel,
      `useSuggestedReply` nor the suggestion's button. Hover, then open an eligible empty new-topic chat and check
      its local example appears with no extra request beyond the existing conversation load.
- [x] 3.5 Check the dynamic edges of the built client: the chart and map libraries load only from a Specials page,
      the code highlighter only from a Topic Post with a colored block, and neither through the lazy chat panels.
      Verify: the chunk graph script's output is recorded in design.md
- [x] 3.6 Import `posthog-js` after hydration, queue page views and events until it starts, and keep the MCP build's
      alias exporting the same names. In `visitAnalytics.test.ts`, queue a page view, a suggested reply shown
      and the same reply accepted before analytics starts. Verify all three arrive once in order without the
      suggestion text, and the entry chunk contains no analytics library.
- [x] 3.7 Set the router's default preload to intent. Verify: a test that hovering a public link runs no api
      request, and that the signed-in gate and the team Specials route still behave under a preload
- [x] 3.8 Add optional `audioUrl` and `video` to the podcast episode summary contract, filled with the counted route
      paths, never a stored file's url. Verify: the contract test, the freeze check, and a test that a summary's
      play url still counts its play
- [x] 3.9 Set the loading state and the media element's source inside the press, read the full podcast episode
      beside it, and never assign a source that is already set. An MCP view keeps its tokenized urls and its
      read-first path. Verify: a test that a press sends one request to the counted route, that a later full read
      does not send a second, and that no page load fetches a counted audio or film route before a press
- [x] 3.10 Compare each route's chunk sizes with the pre-1.1 build of `main` that includes suggested replies.
      Use the same chunk graph and route closure scripts on both builds and record both tables in design.md.
- [x] 3.11 Docs: `apps/web/AGENTS.md`. Verify: the lazy loader pattern and the press are named

## 4. Findings

- [x] 4.1 (finding R17) Serve the home's hero image as a webp at two widths. Verify the declared slot width against the rendered hero across breakpoints, and the selected WebP on a cold phone and desktop at multiple pixel densities

## 5. Integration checks

- [x] 5.1 `bun run check` is green
- [x] 5.2 Lighthouse on the home, a topic page, and a Topic Post, with the command in A.19 unchanged, three runs a
      page, on the built ui. Verify: the after reports are kept beside the before ones in
      `logs/launch-hardening/research/lighthouse/`, and design.md records
      both medians
- [x] 5.3 Check the built web app at phone width and the native app in a simulator. On cold load verify the
      signed-in home, film and podcast card playback, chat pill and New Topic button. Accept a suggested reply with
      Right Arrow on the web. On the simulator test both the accept button and a right swipe. Confirm accepting it
      leaves the message in the composer. Record the tested environments.

## Workflow follow-up

- Before archiving through `/ship`, recheck the full modified requirements against current `main`, especially
  those shared with page reads in `ui-routing`, `monitoring-analytics` and `performance-telemetry`.
- After the push: run the film image backfill.

- [x] Verify that revoking membership with Redis paused hides the private badge on the first poll after Redis reconnects. Assert one indexed version read and no other SQL on a warm poll.
