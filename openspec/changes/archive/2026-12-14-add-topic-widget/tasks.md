# Tasks

## 1. Shared names, the format builder, and the share option rule

- [x] 1.1 Add `packages/contracts/topicWidgets.ts` with `TOPIC_WIDGET_THEMES`, `TOPIC_WIDGET_REF`,
  `toTopicWidgetPath`, `TOPIC_WIDGET_SCRIPT_PATH`, `TOPIC_WIDGET_HEIGHT_MESSAGE`, and `isEmbedPath`, with a test that
  each theme writes its path, Auto writes none, and `isEmbedPath` is true for `/embed` and every path after it and
  false for `/`, `/embedded`, and a topic page
- [x] 1.2 Add `packages/core/lib/topicWidget.ts` with `TOPIC_WIDGET_FORMATS` and `toTopicWidgetFormats(topic, theme)`
  per design 8, and `topicWidget.test.ts` covering every theme in every format, the escaped frame title, and the Prompt
  holding the HTML verbatim; verify with `bun test packages/core/lib/topicWidget.test.ts`
- [x] 1.3 Add `toTopicWidgetShareOptionState({ visibility, isTopicPost })` to the same module per design 9, with tests
  that it returns `null` for a Topic Post, `"live"` for a public topic, and `"disabled"` for an invite and a private
  topic; both apps' share menus call it
- [x] 1.4 Add the Topic Widget row to the domain-model skill (`.agents/skills/domain-model/SKILL.md`) with its
  identifiers, its copy noun, "embed" kept to the path and the frame, and brew in its copy for a Scan

## 2. The api: page read, headers, render, script, edge tags

- [x] 2.1 Add the optional `isTopicWidgetShown` to `topicPageRead` in `packages/contracts/pageReads.ts` and set it in
  `buildTopicPageRead` from the visibility and the owner's `adminBlockedAt`; test public, invite, private, and an
  admin-blocked owner, and verify `bun scripts/check-contract-freeze.ts` passes
- [x] 2.2 Share the default policy's directives with the widget policy, which sends `frame-ancestors *`, per design 2;
      verify the default header is byte-identical in the existing index test
- [x] 2.3 Add the `/embed/topics/:topicId` GET and HEAD handler in `apps/api/index.ts` per design 2: page guards, a
  cookie-free request to `renderUiPage`, the widget policy, `X-Robots-Tag: noindex`, and no `Set-Cookie`; test with
  `indexTestFixtures.ts` that the widget sends `frame-ancestors *` and no cookie, and that a topic page and `/` still
  send `frame-ancestors 'none'`
- [x] 2.4 Add `apps/api/topicWidget/topicWidgetScript.ts` with the script text and its `/topic-widget.js` route per
  design 7, mounted in `index.ts`; test against a stub window that a widget frame resizes, two frames size apart, and a
  foreign origin, a wrong type, another window, and a malformed or out-of-range height change nothing, and that the
  response is JavaScript with `Cache-Control: public, max-age=3600` and the public file edge headers
- [x] 2.5 Teach `edgeCache.ts`'s topic path pattern the widget path, so a shared widget response names `rendered` and
  the topic's page tag; test that its `Cache-Control` and `CDN-Cache-Control` equal the rendered topic page's
- [x] 2.6 Update `apps/api/AGENTS.md` with the widget handler, the script route, and `topicWidget/`

## 3. Shared links, analytics, and the MCP view props

- [x] 3.1 Add `LinkRefContext` to `apps/web/src/components/common/AnchorLink.tsx` per design 5, with tests in
  `AnchorLink.test.tsx` that a same-origin link under a ref has it in its `href` and its opened url before the
  fragment, another origin's link is left alone, and a link with no ref is unchanged
- [x] 3.2 Add the widget ref to `captureVisit` in `apps/web/src/lib/visitAnalytics.ts` and `/embed/topics/:id` to
  `toReportedPath` in `packages/contracts/reportedPath.ts`, with tests that a ref url reports `ref` and no query string
  and the widget path reports its shape
- [x] 3.3 Add the optional props of design 4 to `McpViewShell`, `McpViewTopicHeader`, `FindingsTable`,
  `McpViewFindingTitle`, and `McpViewPodcastPlayer`; verify `bun test apps/web/src/mcpViews` and
  `bun run smoke:mcp-views` pass unchanged and the MCP view stories look as before
- [x] 3.4 Move the topic page's not-found line into one shared constant that `TopicPage.tsx` renders, with no change to
  the page

## 4. The widget page and route

- [x] 4.1 Add `apps/web/src/pages/TopicWidgetPage.tsx` per design 4, with the link opener and ref contexts, the
  height reporter, the empty-findings line "Carl is still reading. The first findings land after the first brew.", the
  findings in a card, each row with its film and podcast chapter pills, and below them the film and podcast episode rows
  from `TopicLatestPodcastEpisodeSections`, each row with Subscribe to the page's `?subscribe=` dialog; verify in its
  test that every rendered link has the ref, the findings lead the rows, and a row has no source, date, or footer
- [x] 4.2 Add `apps/web/src/routes/embed.topics.$topicId.tsx` with `validateSearch` for `theme`, the loader, the theme
  script of design 6, the 404 not-found line, and the 503 read-failed line; add `-topicWidgetRoute.test.tsx` covering
  public, invite, private, unknown, admin-blocked, and failed reads, with no topic name in a not-found render
- [x] 4.3 Scope the root's session read to skip `/embed` paths alone per design 2, splitting `RootComponent` into one
  child per branch; add a root test that the home, a topic page, `/login`, and a signed-in route each read the session
  as today and a signed-in route shows its user, and that `/embed/topics/<id>` reads none; confirm on `bun run dev:ui`
  that a widget view sends no `/api/auth` request and a topic page still sends its one
- [x] 4.4 Add `TopicWidgetPage.stories.tsx` at 320, 400, and 600 pixels, light and dark, with findings and a podcast
  episode with a film, with neither, and not found; check them with the Storybook MCP's `stories-preview`
- [x] 4.5 Update `apps/web/AGENTS.md` with the route, the page, `LinkRefContext`, and the root's `/embed` branch

## 5. The copy dialog and the share option, on web and mobile

- [x] 5.1 Extract `packages/core/components/CopyFormatsDialog.tsx` from `InspectionReadmeBadge.tsx` and render the
  badge through it; verify `InspectionTopicFindings.test.tsx` passes and the badge's web story and mobile story
  (`apps/mobile/src/components/inspection/InspectionTopicSection.stories.tsx`) show the dialog unchanged
- [x] 5.2 Move web's badge elements into `apps/web/src/components/common/copyFormatsDialogElements.tsx` and mobile's
  into `apps/mobile/src/components/common/copyFormatsDialogElements.tsx`, and import them in both apps'
  `InspectionTopicSection.tsx`; verify `bunx knip` and `bun scripts/check-component-parity.ts`
- [x] 5.3 Add `packages/core/components/TopicWidgetDialog.tsx` over `CopyFormatsDialog` with the theme row, the format
  row, and the line "Put {topic name} on your site. Carl keeps it fresh after every brew."; test that it opens on Auto
  and HTML, a theme change rewrites the shown format, and Copy confirms only a copy the clipboard took
- [x] 5.4 Web: add Add topic widget to `TopicShareOptions.tsx` through `toTopicWidgetShareOptionState` and open
  `TopicWidgetDialog` from `ShareTopic.tsx` with web's elements; test in `TopicShareOptions.test.tsx` that the row is
  live for a public topic, disabled with the posting options' reason for an invite and a private topic, opens edit for
  the owner, and is absent for a Topic Post
- [x] 5.5 Mobile: add Add topic widget to `ShareTopicSheet` in `apps/mobile/src/components/share/ShareTopic.tsx`
  through `toTopicWidgetShareOptionState`, closing the sheet and opening `TopicWidgetDialog` with mobile's elements from
  5.2; verify the three cases on the on-device Storybook and through the topic card, the topic page's Share button, and
  its actions menu
- [x] 5.6 Add stories for the row live and disabled, the row absent from a Topic Post's share, and `TopicWidgetDialog`
  in Auto, Dark, and Prompt, on web (`apps/web/src/components/share/ShareTopic.stories.tsx`) and mobile
  (`apps/mobile/src/components/share/ShareTopic.stories.tsx`); preview the web stories with `stories-preview`
- [x] 5.8 Show the live widget below the theme row in `TopicWidgetDialog` through a `Preview` element: web's
  frame in `TopicWidgetShareDialog.tsx`, mobile's WebView in `ShareTopic.tsx`; test in `TopicWidgetDialog.test.tsx`
  that it sits below the theme row and follows the theme
- [x] 5.9 Send the embedding site's font from the resize script each time it sizes a frame, and have every element of
  the widget inherit it; test the message in `topicWidgetScript.test.ts` and the font list check in
  `TopicWidgetPage.test.tsx`, and check a Georgia page in headless Chrome
- [x] 5.10 Keep a signed-out visitor's Follow in the tab's session storage through sign-up in
  `apps/web/src/stores/pendingTopicFollowStore.ts`, follow the topic on their return to its page, and test the store
- [x] 5.11 Turn the email back on when a follow reactivates an inactive subscription in
  `apps/api/topic/subscriptions.ts`, with `isEmailPreferenceKept` keeping the Activity page's Active switch as it was;
  test the upsert in `subscriptions.test.ts`
- [x] 5.7 Compare the web and mobile row and dialog at phone width, light and dark, at the largest text size on
  mobile, per `apps/mobile/AGENTS.md`, and fix every difference that is not a platform convention

## 6. Docs and copy

- [x] 6.1 Add `apps/docs/src/content/docs/topics/topic-widget.md` on adding a widget: the share option, the three
  formats, the theme, the site's policy, a fixed height for the Embed URL without the script, and that the widget
  refreshes after every brew; run `bun run docs:embed`
- [x] 6.2 Add the design 1 copy table, with brew in both brew lines, under a Topic widget heading on the Persona &
  Voice page in Notion, and verify by fetching the page back

## 7. Integration

- [x] 7.1 On the local dev stack, embed the copied HTML in a scratch page on another port, and check that the frame
  loads, resizes, plays audio, follows Auto, Light, and Dark, and opens each link in a new tab with the ref; check an
  invite topic's snippet shows the not-found line
- [x] 7.2 Run a Scan on a public topic with its widget open, then reload a few minutes after the brew finishes, and
  check that the new findings show
- [x] 7.3 Run the CLAUDE.md verification gate and fix every failure

## Workflow follow-up

- Archive through /ship with `openspec archive add-topic-widget --yes`.
