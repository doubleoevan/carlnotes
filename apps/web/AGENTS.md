# apps/web/

`src/evalReview/` is the local phone review. `build:review` uses `vite.review.config.ts` to bundle Nightshift into `logs/review/` for `bun run eval:labels serve`. It adds no app route or telemetry.

`mcpViews/TopicSuggestionsMcpView.tsx` renders every editable Topic in five-row cursor pages, checkboxes, a live
selected list using `TagPill`, results-only loading, and explicit multi-Topic sending. `TopicSuggestionsSearch.tsx`
reuses site autocomplete rows; `useTopicAutocomplete.ts` debounces name-only host calls. Both footer actions use the
standard Button size and padding: outlined Send first, highlighted new-Topic second. `useTopicSuggestionsMcpView.ts`
retains selections and retry IDs and opens the existing confirmed Topic Draft flow through `callMcpViewTool`. Its
interactive stories use synthetic host results. The MCP host iframe is web-only.


`components/account/AiAgentAccountSection.tsx` adapts shared connection and key controls.
`components/topic/TopicPersonalSourcesSection.tsx` shows saved items in Topic info and Artisanal Blend. Edit Topic has no Personal sources setup section. `TopicPersonalSources.tsx` remains a standalone Nightshift preview. `personalSourcesElements.tsx` supplies
the production adapters and their stories. `PersonalSourcesImportButton` opens `PersonalSourcesImportDialog`; `hooks/usePersonalSourcesImport.ts`
owns worker cancellation, buffer release, and stable selected-batch retries. `lib/personalSourcesImportSelection.ts` builds
uploads from selected conversations only. The import tests cover cancellation and unselected-text exclusion.

`lib/personalSourcesExport.worker.ts` parses selected ChatGPT/Claude exports and pasted text locally.
`personalSourcesExport.ts` recognizes visible conversation records. `personalSourcesExportArchive.ts` uses zip.js with path, count,
ratio, and declared/actual expansion limits. Attachments are never extracted. The import dialog terminates its worker.

`mcpViews/TopicMcpView.tsx` also renders `send_to_topic` confirmations, choices, and refusals. Send states are
display-only, use the shared text fallback, open Topic links through the host, and never resend a request or fetch
private entries.

Web components guide mobile. Before changing shared presentation or behavior, inspect the native counterpart and follow
the reuse and parity checklist in `../mobile/AGENTS.md`. Share portable components, rules, formatting, and visibility gates
through universal packages. Record a missing native feature instead of silently omitting its controls.
`common/RatingThumbs.tsx`, `topic/TopicFindingSummary.tsx`, and `note/NotesTable.tsx` supply DOM elements to the
shared rating, Resource metadata, and Notes table components in core.

`common/ThinkingLine.tsx` supplies the CSS shimmer to core's shared `ThinkingLine` component. The phrase deck and
shuffle now live in `packages/core/lib/thinkingLines.ts`. Room message deletion uses `common/ConfirmDialog` with
core's shared confirmation wording before the existing delete operation.

`ThinkingLine` consumes core's `ThinkingLineProps` through a direct `Pick`; its `ThinkingText` adapter stays at module
scope. `common/LinkPreviewCard.tsx` draws core's `LinkPreviewCard` with the browser's elements, and
`common/LinkPreviewCard.test.tsx` keeps a chat card's markup and checks the compact card. Its compact loading note
lives in `common/LinkPreviewLoading.tsx`, with a story beside it; the existing LinkPreviewCard loading story remains.
Import `hasPreviewableLink` directly from core's `lib/chatLinkPreviews`. These components and `IconButton` are the web
examples enforced by `bun run check:components`; unrelated feature modules remain in the report-only inventory.

TanStack Start app on Vite, the `@carlnotes/web` app and the one browser entry. `apps/web/src/routes/` has one file
per route. `router.tsx` builds the router from the generated `routeTree.gen.ts` and configures the api client,
`client.tsx` hydrates it in the browser, and Start's own server entry renders it on the server. `bun run build:ui`
writes the browser bundle to `apps/web/dist/client/` and the server build to `apps/web/dist/server/`. The api serves
the browser bundle and renders pages through the server build, behind its own routes. Nothing imports this app.

- `routes/` — the route tree. `__root.tsx` is the document, the site-wide head, the one toast host and the one dialog
  for a refused copy that every route shares,
  and the loader that reads whether the request brings a session cookie. `_layout.tsx` wraps every page but the sign-in
  pages and the join page in the header, search bar, footer, and chat panel, and it turns server rendering off if the
  request brings a session cookie, so a signed-in user's pages render in the browser. A route file names its
  `component`, the page it renders, and imports that page directly. A route file also names its `head`, and whether it
  renders on the server. A public page does. The join page, `invite.$token.tsx`, sets `ssr: "data-only"`, and the
  sign-in pages set `ssr: false`. The signed-in pages sit under the pathless `_layout/_signedIn.tsx` layout, which
  renders them in the browser and runs `requireSession` before they load. A public page's loader reads its head and page
  data from the api. The route generator skips a file whose name starts with `-`, such as the loader both topic routes
  share, the route tests' router in `-loadRouter.ts`, or a route test. `embed.topics.$topicId.tsx` is the topic widget
  that another site frames, outside `_layout`, with its theme script and the not-found line for every topic it may not
  show. `__root.tsx` reads the session on every path but an `/embed` path, which renders as a visitor, and
  `-rootSession.test.tsx` checks both branches.
- `pages/` — `PrivacyPage.tsx` and `TrustPage.tsx` render the separate Privacy and Trust routes. Both use
  `LEGAL_PAGE_CLASS` and `legalTableMarkdownOptions.tsx` for matching typography, spacing and scrollable tables.
  `trust.ts` renders Trust's provider list from `subprocessors.ts`. Other pages follow their routes,
  `SearchPage.tsx` among them, the `/search` page over the site search in its url,
  `TopicWidgetPage.tsx`, the topic widget with Follow in the MCP shell’s brand row, the Topic image and wrapping page
  heading, the MCP finding title and podcast player, and the topic popover’s latest film and podcast rows,
  whose links open in a new tab through `LinkOpenerContext` with the ref `LinkRefContext` in `AnchorLink` adds, with
  `legalMarkdownOptions.ts`, the base Markdown options that Terms, Privacy and Trust share; `components/<area>/` —
  components by domain area. `components/markupTestFixtures.ts` holds `toElementClassNames`, which returns the class
  attribute of each element with a tag name in rendered markup, for the render tests.
- `components/primitives/` is reserved for shadcn. `button.tsx` and `badge.tsx` are the web's implementations of the
  Nightshift Button and Badge contracts: each builds on its contract's box and text classes from
  `@carlnotes/nightshift/components/` and adds only the web's own classes, such as hover, focus-visible, and the aria,
  svg, and `has-` selectors, in records keyed by the contract's variant and size names. A call site imports the
  implementation, never the contract. `primitiveClasses.test.tsx` holds every variant and size to the recorded classes
  in `primitiveClassesTestFixtures.ts`. An intended style change rewrites the fixture in the same change. The shadcn
  CLI reads `apps/web/components.json`, so add a component with `bunx shadcn@latest add <name> --cwd apps/web`. The
  component it writes imports `cn` from the `cn` package and adds that package to `package.json`, which no setting
  changes. Move the import to `@carlnotes/nightshift/classNames` and remove the dependency. Biome fails an import from
  `cn` until then, and an import from `clsx` or `tailwind-merge` anywhere outside `classNames.ts`. Custom shared
  components go in `components/common/`, among them
  `BrandLink.tsx`, the mug and name the header and the MCP view shell share, `BackButton.tsx`, the back control of the
  MCP view shell and the suggestions MCP view,
  `IconButton.tsx`, the button whose tooltip is also its accessible name, and `FlashingCount.tsx`, a labeled count
  whose highlighted number flashes once when the count changes, and never under reduced motion, with core's `useFlashKey`,
  which the inspection estimate's price flashes with too. `LazyDialogFrame.tsx` is the dialog that `lib/lazyDialog.tsx`
  shows while a dialog's code loads, and with Cancel and Try again if the load fails. `InlineLazyDialogFrame` shows the
  failure in place, for content inside a popover or dialog that is already open.
  `UncopiedTextDialog.tsx` shows the text of a copy that the browser refused, selected, to copy by hand.
  `ListEnd.tsx` is the end of a scrolling list, which asks for more items once it scrolls into view.
  `ScrollBox.tsx` is the bordered box that scrolls its overflow on the highlight scrollbar with a tab stop, and with
  `copyMarkdown` set it shows a copy button on its corner. `SourceResultsChart.tsx` is the Source footnotes bar chart
  in a scan recap. It fetches nothing, and it shows a trash button on an open row only for a Source id that its caller
  names as removable.
- `components/table/` — the page tables and their cells: `TopicNameLink.tsx`, a topic's linked name with its latest
  podcast episode's play button, and `PodcastEpisodeTitleLink.tsx`, a podcast episode's linked title with its play
  button. `AdminReportsTable.tsx` is the admin console's open content reports, sorted and paged by the server with the
  one the email linked to first, each with its reported avatar or images and Remove, Block, and Clear. Remove reads
  Reset avatar on a published avatar and Regenerate on a reported image or podcast episode. `TopicsTable.tsx`,
  `OwnerTopicsTable.tsx`, `TeamMembersTable.tsx`, `TeamsMembershipTable.tsx`, `TopicSubscriptionsTable.tsx`,
  `TopicInvitesTable.tsx`, and `SentInvitesTable.tsx` adapt their core tables, and `TableConfirmDialog.tsx` is their
  delete confirmation, its target linked or in bold, and `TooltipSwitch.tsx` and `TooltipRemoveButton.tsx` are their row
  switch and ghost X button, each with a tooltip that names its action. `TeamSubtables.tsx` holds the members or topics
  subtable a membership row opens under itself, on the sunken card, and `loadTeamSubtablesPage`, the team page read that
  fills it, `AdminUserRows.tsx` the admin users table's row, `UserTeamsSubtable.tsx` its paged Team memberships, and `PagedTableSection.tsx` the titled
  section of a paged, sortable table that Similar topics and both episode tables share. `OwnerTopicsTable.tsx` opens a
  topic row's scan costs from `TopicScansTable.tsx` and, in the admin console, its subscribers from
  `TopicSubscribersTable.tsx`, which reads them when it opens. `UserLinks.tsx` holds the links the user tables share:
  the avatar and username to the profile, and the email and plan to the activity and account pages. `AdminSubtable.tsx` pages expanded admin tables and keeps earlier rows on retry. `TableSelect.tsx`
  gives the native role, visibility, plan and page-size menus a consistent chevron inset. `usePagination` in
  `TablePagination.tsx` wraps core's shared pagination hook with server-rendered row handling. `usePaginatedRowSort`
  adds the same server policy around core's shared sorting and page-reset hook. It starts a table at ten rows a page
  unless it asks for another size, and its `ScriptedTablePagination` shows a paged table's pagination only with
  JavaScript. `TablePageFailedNotice.tsx` is the line and Try again button over a table whose page failed to load.
- `components/chat/` — the chat panel, both composers, the chat message lists, and the hooks behind them.
  `ChatRoomTooltip.tsx` adapts core's `ChatRoomDetails` for the chat panel header and room picker. Both apps use
  `useMentionedChatMessage` to load the earliest unread mention before scrolling.
  Readers outside the team see its publicly listed members and a count of members who keep their team membership private.
  `ChatComposerAttachments.tsx` holds the composer's paperclip, `ChatAttachButton`, and its kept files button.
  `ChatComposer.tsx` shows the private chat's suggested reply as the empty box's placeholder, kept to one line, through
  `useComposerSuggestedReply.ts` over the shared `useSuggestedReply`. Right Arrow alone in an empty box fills it with the
  caret at its end, Tab and an input method composition are left alone, and a ghost `icon-sm` Button named "Use
  suggested reply: …" fills it by pointer, touch, and keyboard. Nothing is sent. A polite live region announces each
  suggestion once, and `captureVisitEvent` counts it shown and accepted with no text. `ChatComposer.stories.tsx` shows
  a reply's suggestion, the longest one, the new-topic chat's example, and none, in light and dark.
  `useChatRoom.ts` adapts core's room state with the browser stream and toasts. `ChatRoomMessages.tsx` lists a team
  room's messages through core's `ChatRoomMessageList`. `MicButton.tsx` is the
  mic in an empty composer's send slot, `RecordingBar.tsx` the bar that replaces the box while a recording runs, and
  `useVoiceRecording.ts` wraps core's recording state machine with the browser's recorder adapter, which loads
  `lib/voiceRecorder.ts` on the first tap and opens an audio context for each composer's listen session and one for
  the page's podcast questions. A podcast player question records through `useVoiceRecording.ts` too, with no listen
  mode, ending on the voice activity detector. `sharedVoiceHooks.test.tsx` tests core's recording and listen mode
  hooks over a fake recorder. `PodcastEpisodeChapterTag.tsx` is the tag under a question asked from the podcast
  player, which plays that chapter. `SpeechPlaybackButton.tsx` plays, pauses, resumes and replays a host reply, a Topic scan
  note or a Topic finding note. `Layout` mounts `SpokenAnswerAudio.tsx` beside the podcast player.
  It registers voice notices and clears the audio when the account changes. Only a question asked from
  the podcast player gets a `cohost` answer. Past the spoken questions cutoff, a mic opens the plans page, or toasts for
  a user on premium, through `useSpokenQuestionsPausedAction` in `spokenQuestionsPaused.ts`. `chatTurns.ts` re-exports
  core's turn helpers. `chatRoomTestFixtures.ts` and `chatMessagesTestFixtures.tsx` hold the chat fixtures the chat
  tests share.
- `lib/` — `utils.ts` and small client-side helpers that read the browser. `clipboard.ts` is the copy behind every copy
  control: the clipboard, then the page itself, then `stores/uncopiedTextStore.ts`, which opens the text in a dialog. A
  text that still loads is passed as its promise, so that the copy starts within the press. `externalLinks.ts` opens a
  url in a new tab
  with no handle back to the page. `tabStorage.ts` reads and writes the tab's session storage, where a blocked storage
  reads as empty, for the stale-bundle reload and the pending follow. `notesMarkdown.ts` writes a note's Markdown for
  the copy button with this browser's origin, apart from the scan recap's components. `toastActions.ts` builds the See
  plans and See account toast actions. `suggestionAcceptKey.ts` says whether a key press accepts a suggestion: Right
  Arrow with no modifier and no input method composition, for the chat's suggested reply and the url field's
  `https://github.com/`. `appStoreBanner.ts` builds the App Store smart banner meta tag a page's head includes once
  `APP_STORE_ID` is set, with the page's own url as the app argument. `visiblePoll.ts` is the poll that runs only while
  the page is visible, one request at a time, used by the scan poll and the counts poll. `@carlnotes/core/lib/pageViews`
  sends a topic, profile, or team page's view once per page per tab, keeping the sent pages in memory only.
  `podcastEpisodePlayback.ts` adapts core's playback rules and metadata to the lock screen's media session, with
  `isMediaSessionAvailable`, which `stores/spokenAnswerStore.ts` uses. `voiceRecorder.ts` records the microphone, reads
  its level through an analyser, ends the recording once the user stops or the limit passes, and releases the microphone
  at every end, a rejected request included, with `@carlnotes/core/lib/voiceRecordingDecisions` for what it decides from
  each frame. `voiceActivity.ts` wraps `@ricky0123/vad-web`, the on-device voice activity detector that ends a podcast
  player question, loaded on the first question and made once per page. Its worklet, model, and WebAssembly runtime are
  served from `/assets/voice-activity-<versions>/` by `apps/web/voiceActivityAssetsPlugin.ts`, the Vite plugin that
  copies them out of the installed packages' folders into the client build and serves them in dev.
  `@carlnotes/core/lib/pageHead` turns a `PageHead`, or a fixed title and path, into the tags a route's `head()`
  returns. `loadOnServer.ts` runs a route loader's read on the server only, where the profile, team, topic, podcast
  episode, Topic Post, and Dashboard routes each send their one page read from `@carlnotes/client/pageReadClient`;
  browser navigation reads the page's own routes as before. Its `readWithDegradedFallback` returns a fallback for a
  failed read and marks the response, so the api responds 503. `requireSession.ts` is the sign-in guard the `_signedIn`
  layout runs before its pages load. `sessionCookie.ts` reads on the server whether the request brings a session cookie.
  `visitAnalytics.ts` starts the browser's analytics, reports a page view per route change, and captures the named visit
  events, their urls rewritten like every other event's. `renderedRows.ts` picks the rows a paged list renders: the page
  shown and the list's first fifty. `billingRedirects.ts` sends the browser to the web billing portal at the url
  `@carlnotes/client/billingClient` returns, and the plans page opens Checkout the same way, and `inviteUrl.ts` builds
  an invite token's absolute url on the page's origin. Both read `window`. `installDeeplinks.ts` holds the Add to AI
  dialog's providers, their deeplinks and paste steps, and the remembered choice, `shareSheet.ts` opens the operating
  system's share sheet, and `staleBundleReload.ts` reloads the page once if a deploy removed a bundle file the open page
  still asks for. `openedTopicPostStorage.ts` keeps the link Topic Post ids that a Topic Post page's loading state reads
  in local storage. `styleClasses.ts` holds the tailwind class strings pages share. The data tables' classes are in
  `tableClasses.ts`, the chat panel's in `chatClasses.ts`, and the page headers', a topic header's and the avatar
  header's, in `pageHeaderClasses.ts`. `tableActionLabel.tsx` builds a table row control's tooltip and accessible name.
- `components/session/` — the login and signup pages' layout and their sign-in pieces. `SessionLayout.tsx` opens the
  Google, GitHub, and Apple sign-ins and says so if one does not open. `SessionLogo.tsx` is its logo, which the takeover
  page shows too. `VerifyEmailNotice.tsx` is the
  notice the signup page shows after a password signup, with a button straight into the app.
  The links between the two pages and the verification email keep the page to come back to.
  `TermsAcceptanceDialog.tsx` renders core's `TermsAcceptanceNotice` in a dialog the layout mounts, for a signed-in
  user whose accepted Terms version is stale or whose write the api rejected for the Terms. It fails open: Not now and
  the close control put it off until the next rejected write, and a session without a version field never sees it. `signupPrompts.ts` holds
  `toSignupNavigation` and `toSignupHref`, which every action that sends a visitor to signup goes through, tagged with
  the action's cta from `@carlnotes/core/lib/signupPrompts`, whose prompt the signup page shows as a toast on arrival.
- `components/account/` — the account page's sections, which `pages/AccountPage.tsx` places in expandable Budget and
  Settings sections through `AccordionSection`'s optional icon. `SpendMeter.tsx` adapts core's `SpendMeter`, the monthly
  budget's bar, with a circle above it for each monthly budget cutoff, a tooltip on each circle, and the list of what
  each cutoff stops, drawn with `components/common/MeterBar.tsx`, `MeterMarker.tsx`, and `MeterCutoffList.tsx`, which
  the admin console's `FreePlanSpendMeter.tsx` draws its spend meter with too. The admin console's reset clock and count
  rings and the account budget's rings are `components/common/MeterRing.tsx`, which adapts core's `MeterRing`.
  `AccountFields.tsx` holds the DOM elements of core's account sections, the Blocked people rows among them, which
  `UserBlocksSection.stories.tsx` shows in every state. `globals.css` scans `core/lib/spendMeter.ts` for the shared bar
  and legend colors. The legend uses compact row gaps when wrapping, matching native. Cutoffs come from the API; an
  admin without a budget override has none. `MonthlyBudgetCutoffTable.tsx` is the plans page's monthly budget cutoff
  table of every plan's cutoffs, which a test checks against the docs page's copy, both worded by core's
  `monthlyBudgetCutoffCopy`. `ProfileSections.tsx` adapts core's `ProfileSections` in the profile's own accordion, with
  the own topics' loading states.
- `components/invite/` — the invite fields, editors, and modals, shared by the topic and team pages.
- `components/topic/` — the topic page's sections, cards, dialogs, and editors, and the edit topic modal.
  `RelatedTopicsSection.tsx` adapts core's `RelatedTopicsSection`, the page's similar topics.
  `TopicFindingControls.tsx` and `TopicFindingDetails.tsx` hold a Finding's controls and its expanded note, which the
  note popover and the MCP view tables share. `TopicNotePopover.tsx` adapts core's `TopicNotePopover`, a Topic's note
  under its note icon on a search row and a news row.
  `TopicResourceInfo.tsx` shows a Finding's details and actions in the popover opened from `TopicResource.tsx` or a Podcast Episode chapter.
  `TagsAndNewTopicRow.tsx` is the Tags picker and New Topic button row above the home feed and the search results.
  `TopicCountsLine.tsx` ends the topic page with its viewer and follower counts, empty in the server render, and shows
  the counts saved with the page until the poll's first read a minute later.
  `components/common/DetailsLine.tsx` adapts core's details line, which `TopicPageHeader.tsx` draws under the byline
  and reactions with the counts of the page's sections, the Topic Post page under its byline's row, the profile's
  summary line and the team header as their counts, and the Topic Post popup under its Topic's name.
  `components/common/DotSeparatedTexts.tsx` adapts core's row details texts, which the news, search, and finding rows
  draw on their details lines.
  `saveTopic.ts` is the modal's save flow: the create or update, the podcast switch, the attachment uploads, edits, and
  removals, then the invites and the team change, with `MISSING_FIELD_NOTES` and `showSaveError` beside it;
  `EditTopicModal.test.tsx` covers both modules. `TopicSourceEditor.tsx` is the modal's sources field, with its source
  rows in `TopicSource.tsx` and its add a source link and Recommend button in `AddSourceButtons.tsx`.
  `PodcastSwitch.tsx`, `TopicScheduleFields.tsx` and `TopicVisibilityFields.tsx` are its other groups of fields.
  `TopicSource` and `TopicDefaultSource` adapt core's shared components, preserving the DOM badges, summaries, and
  tooltips. `core/lib/topicSources.ts` owns the staged summary formatter used by both editors.
- `components/team/` — the team page's header, gate, menu, dialogs, and buttons, and the team modal. `TeamHeader.tsx`
  adapts core's `TeamHeader` under the page's button row, and `TeamSections.tsx` adapts core's `TeamSections` inside
  the page's accordion, with the members table, the topics table and a leader's remove, and the notes section.
- `components/topicTransfer/` — the pieces of the takeover page of an offered Inspection, `pages/TopicTransferPage.tsx`,
  which the invite route shows for the token of an offer: `OfferedInspectionCard.tsx`, what each reader can do in
  `TransferOfferActions.tsx`, and `OwnInspectionLinks.tsx`. `hooks/useTransferPage.ts` reads the page and its
  estimates and sends the two answers, and `lib/topicTransferPage.ts` holds the page's words for each reader.
- `components/activity/` — `ActivitySections.tsx`, the Activity page's sections over core's `ActivitySections`, with
  the offers of an Inspection and the subscriptions and sent invites tables. `saveTeam.ts` is
  the team save flow the team modal and the topic modal's teams field share: `createTeam`, `createTeamForInviteLink`,
  `saveTeam`, and `TEAM_REJECTION_REASONS`, the sentence for each team rejection.
- `components/share/` — the share menus for a topic and a team, over the options they both use. `ShareTopic` takes
  a `topicPost` to share a Topic Post in its topic's place. `ShareDashboard.tsx` shares a Dashboard page and
  `ShareTeam.tsx` a team, both through the option list in `PageShareDialog.tsx`, and `usePageShare.ts` holds the page's
  title and url, the copy, the device's share sheet that falls back to the copy, and each option's report by its
  channel. `TopicShareOptions.tsx` adds the Add Widget option, and `ShareTopic.tsx` opens
  `TopicWidgetShareDialog.tsx`, core's `TopicWidgetDialog` over `common/copyFormatsDialogElements.tsx` with the live
  widget's frame, in the menu's place. `TopicShareOptions.test.tsx` and `TopicWidgetDialog.test.tsx` test the row and
  the dialog.
- `components/dashboard/` — the Dashboard pages' pieces. `DashboardHeader.tsx` is the header the page and the MCP view
  share, with core's `DashboardSubjectHeader` and `AvatarHeaderSkeleton` through `common/avatarHeaderElements.tsx`,
  the profile page's floated-avatar layout, which the Teams, Activity, and Account pages' `AvatarHeader` shares. `dashboardPageIcons.ts` holds each page's icon. `dashboardElements.tsx` adapts core's `Dashboard` with the
  Activity page's accordion, table cards, and each title row's select and radio buttons, and
  `webDashboardChartRenderers.tsx` holds the page's renderers, loaded with `import()` after hydration.
  `DashboardBarChart.tsx` and `DashboardPieChart.tsx` draw the bar chart and the pie through `EChart.tsx`, one ECharts
  chart on the svg renderer in the Nightshift chart theme, and `chartTooltipHtml.ts` builds their hover tooltips' html.
  `DashboardTrendChart.tsx` draws the trend with its day tooltip and the day it pins on a click,
  `DashboardWordCloud.tsx` draws the shared spiral layout in svg, and `PlaceMap.tsx` draws Google Maps with Advanced
  Markers on the site's Map ID, or `OutlineMap.tsx`, an ECharts world outline, with no key or Map ID. `PlaceMap.tsx`
  loads its map once the box scrolls into view and loads `OutlineMap.tsx` lazily. `pointDetailElements.tsx` draws a
  point's detail on Google's info window, the outline map's open place, and the trend's pinned day, and
  `PointDetailPanel.tsx` is the panel over the trend and the outline map. `TitleTooltip.tsx` shows a cut-off title in
  full in a tooltip on the pinned trend day and the open place, and `PlacedTitleTooltip.tsx` shows a bar label's full
  title at its place over the chart. `pages/DashboardPage.tsx` renders all three Dashboard pages, and
  `lib/dashboardRoute.ts` is what their routes load on the server: the head and the public read of the default
  selection. The routes are `profiles.$userId_.specials.topics.tsx`, `profiles.$userId_.specials.podcasts.tsx`, and
  `teams.$teamId_.specials.tsx`, with `_signedIn/teams.specials.tsx`, which opens the user's first team's in
  alphabetical order.
- `components/search/` — the header's search bar, its Filters menu, its typeahead rows, and `SearchResultsList.tsx`,
  the numbered result rows, their skeleton, and the page row that the search page and the search MCP view render, over
  the row pieces in `SearchRowParts.tsx`. A Topic Post's row shows its image, its title, Topic name, and age, and
  `toSearchRowTitleAside` in `SearchResultsList.tsx` returns the control beside each kind's title.
  Every kind of match comes from one site search, `GET /api/search`, sent once typing pauses. `searchBarChoices.ts`
  holds what Enter opens, the search page the bar's text opens, and a list after a toggle, `searchFindingChanges.ts`
  shows a finding note's change on its row, `searchFilterOptions.ts` holds the Filters menu's view and kind labels and
  the kind icons the rows share, and `searchRouteSearch.ts` reads and writes a search as the `/search` route's url
  values. On `/search` the bar's input, Filters menu, and sort show and change the page's url.
- `components/layout/` — the app shell every route shares: `Layout.tsx` holds the header, search bar, page content, and
  footer. `Header.tsx` is the global header, with `UserMenu.tsx`, the signed-in user's dropdown, `HeaderMenu.tsx`, the
  mobile-only menu, and `ThemeToggle.tsx`. The menu opens by script, so its button shows on a narrow screen only under
  the `scripted` class, and without JavaScript the header keeps its links at every width, wrapped onto a second row. `HomeHero.tsx` is a visitor's home page hero below the header's top bar,
  with its pitch note button, and `HomeHeadline.tsx` is the home page's shimmering headline, on both faces.
  The header shows the tutorial video button beside the logo on every page. `Footer.tsx` is the global footer,
  `DocsLink.tsx` is every link to the docs, which opens in a new tab.
- `components/admin/` — the admin console's own pieces beyond its tables: `AdminTotalSummaries.tsx`, the platform totals
  above the tables; `MobileMinimumVersionsCard.tsx`, each
  platform's minimum app version with who saved it and the input that raises, lowers, or clears it;
  `DailySpendCutoffsCard.tsx`, the Limits section: the meter of the day's free-plan spend and rings of the waiting first
  scans and the past hour's signups, each over its settings, which save when a field loses focus, except the cutoffs,
  which save from a Save daily cutoffs button; `FreePlanSpendMeter.tsx`, that meter with a circle at each daily spend
  cutoff under a ring of the time left until midnight UTC; `spendControlDraft.ts`, the card's typed overrides, each
  cutoff's typed value, and the save body they send, which holds only the settings the tab changed since it loaded or
  last saved; `EstimatedMonthlySpend.tsx`, the card's table of the worst case
  monthly spend at each daily signup rate, limited by the highest cutoff beside the month without cutoffs, over the most
  this month and the past days slider, and its table of how long after midnight UTC each cutoff is passed over a slider
  for each cutoff; `ManageAdminsModal.tsx`, where an admin adds and removes other admins through
  `components/common/UserSearchMenu.tsx`, which `components/topic/TopicTransferDialog.tsx` finds a new owner with. The
  Inspections section holds
  `InspectionWeeksTable.tsx`, each inspection kind's UTC week of the latest 12 with its Inspections started, cost, and
  false positive and confirmed fixed shares. A dash marks a week with no findings to count. The count opens
  `InspectionWeekDetails.tsx` with weekly measurements, sample counts and sortable starts and costs. Selecting
  an Inspection name opens a dialog with `InspectionRepositoryDetails.tsx` for pinned modules and the commit
  and `InspectionCallDetails.tsx` for paginated model calls. Closing it keeps the week open. The Inspection
  Recommendations section holds `FixPromptModelRecommendationsCard.tsx`. It groups model choices by inspection kind,
  case, and fix size. Admins can see who saved each row, add or edit a recommendation, and confirm a deletion.
- `components/branding/` — the coffee drawings, the loading indicator, the note icon, and the avatars.
  `ShareMugsIcon.tsx` draws the two mugs of a comment that a Podcast Episode read. `CoffeeMug.tsx` draws the mug from
  `@carlnotes/nightshift/coffeeMug`, and `coffeeMugSteam.test.ts` fails if the steam's keyframes and still rules in
  `animations.css` differ from that module's steam motion. `Avatar.tsx` is the one avatar that `UserAvatar` and
  `TeamAvatar` render: the stored image, or the owner's initials on a tinted circle if there is no image or it fails to
  load. `HostAvatar.tsx` is Carl's or Vienna's own picture.
- `components/avatar/` — the user and team avatar pickers, over the upload pieces they both use.
  `UncheckedAvatarLine.tsx` is the line under an unchecked avatar, wrapped at the avatar's width and never narrower than
  5rem, in `UserAvatarPicker` and `TeamAvatarPicker`. The account page's profile fields place the line themselves, so
  their picker takes `hasUncheckedLine={false}`: `components/account/AccountFields.tsx` puts it under the avatar's row
  on a phone and beside the avatar under the username from sm up. `AvatarUpload.tsx`
  turns a chosen file into the resized re-encode the app stores, a PNG for a PNG, WebP, or GIF source so a transparent
  logo keeps its background, and a JPEG for a photo. A file of a megabyte or more decodes at 512 pixels wide,
  a HEIC file the browser rejects decodes through a HEIC decoder the page loads on that pick, and a file that could
  not be decoded or resized is reported by its content type and byte size and shows a message.
- `components/podcast/` — the podcast's components, `PodcastEpisodeHeader.tsx` (the podcast episode page's image, title,
  description, an inspection Topic's repository line, and the byline and reactions under it),
  `PodcastEpisodeSkeleton.tsx` (that page's loading state),
  `PodcastEpisodePlayer.tsx` (the topic page's player),
  `PodcastEpisodePlayerCard.tsx` (a published podcast episode's card with its seek bar, also on the podcast episode
  page), `PodcastEpisodeChapters.tsx` (the card's chapter list), `PodcastEpisodeChaptersTable.tsx` (the episode
  page's chapters table), `PodcastEpisodesCard.tsx` (the topic page's podcast episodes by season),
  `PodcastFeedDialog.tsx` (the dialog that adds the podcast feed to a podcast app),
  `PodcastEpisodeQuestionControls.tsx` (the mic in the docked player and the podcast card that asks Carl and Vienna, and
  the docked player's stop that ends a question),
  `RemovePodcastEpisodeDialog.tsx` (the remove confirmation and the trash button that opens it),
  `PodcastEpisodePill.tsx` (the pills on findings and scan history rows), `PodcastEpisodeRow.tsx` (an episode's row in
  the episodes card and the topic roast), `PodcastEpisodeDetails.tsx` (an episode's season, title, and details line, in
  the player card and a tooltip), `PodcastEpisodePlayButton.tsx` (a podcast episode's play button, beside a topic's
  note icon and in a table's title cell), `PodcastEpisodesSection.tsx` (the episode page's Other episodes and
  Similar podcasts tables, sortable by title and description), `PodcastEpisodeTranscript.tsx` (the episode page's
  transcript), `PodcastEpisodeCountsLine.tsx` (the podcast episode page's listener count, empty in the server render),
  `PlaybackControlButtons.tsx` (the skip and playback speed buttons, in the player card and the bottom
  player),
  `PodcastThemeSongNote.tsx` (the headphones tile whose popup credits the theme song, the title note of the film
  section and the podcast section on the topic page and the podcast episode page, with the lyrics from
  `podcastThemeSongLyrics.ts`),
  `PodcastEpisodeCover.tsx` (an episode's cover square), and `PodcastEpisodeAudio.tsx`, the one audio element and the
  podcast player that `Layout` mounts.
  `stores/podcastEpisodePlayerStore.ts` binds that element and browser lifecycle/voice hooks to the core player, so
  playback continues from one page to the next, and core `stores/podcastEpisodePlayActions.ts` plays or pauses a
  podcast episode or a chapter by id from a page. `stores/topicVideoElement.ts` owns the browser's one
  film element, the core player's video adapter for the app's lifetime. `TopicVideoPlayer.tsx` moves it
  into its frame while its film is loaded and back to a hidden host in a layout effect's cleanup, before the frame
  leaves the document, so a film in picture-in-picture keeps playing from one page to the next and any other pauses
  for the audio. `TopicVideoDialog.tsx` adapts core's Video dialog to the browser's dialog,
  `ReturnedTopicVideoDialog.tsx`, which `Layout` mounts, is that dialog for a film that returned from
  picture-in-picture on a page with no film player, loading the dialog's code once a film returns, and
  `TopicVideoSection.tsx` is the topic page's
  collapsible film section, the topic's films as the home's paged film cards, whose play opens the Video dialog. While
  the topic's latest podcast episode's film is rendering, the section's title row shows the shimmering line "Carl and
  Vienna are filming..." right before the film count, wrapping to its own line if the row runs out of room, through
  `UnpublishedPodcastEpisodeCard.tsx`'s `PodcastEpisodeProgressLine`, and core's `useTopicVideoRenderingPoll` reads the
  film's status read (`GET /api/status/episodes/:id/topic-video`) until the film leaves rendering, then the page once.
  `pages/PodcastEpisodePage.tsx` shows `UnpublishedPodcastEpisodeCard` with
  `isVideoRendering` in its film section for a podcast episode whose film is rendering, and its poll replaces the page
  once the film is no
  longer rendering. A failed poll read of the topic page keeps the page shown.
  Both players use `PodcastEpisodeSeekBar`. Hovering a chapter shows `PodcastEpisodeChapterPreview.tsx`, a popover
  anchored to the segment. The popover stays open while hovered. On the seek bar, Enter focuses the current chapter's
  source link and Escape returns focus to the seek bar. The title opens the source in a new tab and shows the host's
  favicon. `podcastEpisodeChapterImages.ts` tries the Finding's link preview image, the generated
  chapter image for an episode with a film, and the podcast card, in that order. Failed chapter images are skipped
  on the next hover.
  `pages/PodcastEpisodePage.tsx` holds the film in its film section above the player card in its podcast section, which
  the Topic's kind names, such as Coffee Break film and Coffee Break podcast. Core `useShownPodcastEpisode` owns
  selection and recording polling; the web
  supplies its search parameter.
- `components/inspection/` — the inspection Topic's pieces over core's components. `NewInspectionDialog.tsx` is the
  new inspection dialog. Connect GitHub opens `/topics?inspect=connect` in a separate tab. Readers can search
  connected repositories in `MultiCombobox` or paste a URL. The kind dropdown uses a `Select`. Right
  Arrow in the empty URL field fills in `https://github.com/`. The dialog draws the workspaces table, which
  the module picker draws too. `InspectionScheduleField.tsx` is the schedule field of the dialog and of an inspection
  Topic's edit form, with Monthly by default and Weekly when the owner’s plan allows it, and
  `components/topic/VisibilitySelect.tsx` the visibility select both share.
  `inspectionIcon.ts` is the Health Code Inspection icon as a Lucide icon, from Nightshift's paths.
  `inspectionUpsell.ts` opens Plans with an upgrade toast only when Start inspection returns a plan refusal.
  Every signed-in user can open the inspection dialog and see an estimate.
  `InspectionFilter.tsx` renders the shared multiselect for Issues and Codebase checklist.
  `InspectionTopicSection.tsx` adapts the shared README badge to the Issues title row and inspection dialog. It is the inspection Topic page's actions and its findings list in the page's collapsible
  section, and `InspectionRepositoryLine.tsx` the repository line's elements, which the page's header, a podcast
  episode's header, and the topic info popover share. The section's list has the status multiselect in a popover and the
  Fix Prompt in each finding's popup for a reader who may read fix prompts. Its `InspectionTopicFindings` is the same
  list in the card alone, which `topic/Topic.tsx` shows in an inspection Topic's row on the Topics page.
  `InspectionStartButton.tsx` is the Inspect button at the page's top right, and while an Inspection runs its shimmering
  label with the pause icon that stops it. `InspectionModelSelect.tsx` is the AI model select of its window and of the
  new inspection dialog.
  `inspectionFindingElements.tsx` is a finding's row and its popup's elements under the popup's heading, as "Performance
  issue", whose finding heading puts the host's icon by the title with the metadata line right after it, and whose
  rating is the `RatingWithFeedback` primitive with no title. `CommitTooltip.tsx` shows a commit's subject, the first
  line of its message, as a hover tooltip over the commit's link on the repository line, a finding's metadata line, and
  the Inspection log, and over a Fix Prompt's commit line. `FixPromptDialog.tsx` adapts core's Fix Prompt dialog in a browser dialog, and its
  `FixPromptPanel` core's panel inside a finding's popup. `FixPromptButton.tsx` is the Fix prompt button that opens it,
  which `PodcastEpisodeTranscript.tsx` draws under each actionable chapter's heading for a reader who may read fix
  prompts. The Topics feed and inspection page share the Report button.
  The report's Fix all and Fix actions use `FixPromptExportButton` and `FixPromptExportDialog`, whose Download saves the
  prompt through `downloadMarkdownFile` in `lib/markdownFile.ts`. A phone whose share sheet takes files shows Share
  instead, which opens the sheet with the same file through `lib/shareSheet.ts`.
  `InspectionReportCard.tsx` is the Inspection report button, which reads Report, in the top right corner of a graded
  inspection Topic's issues card, which opens core's report card in a browser dialog. `InspectionReportCardRow.tsx` is
  one row of it with its score badge. The takeover page shows that row too, and loads none of the report's dialogs for
  it.
  Its `InspectionReportCardInfoSection` shows the same rows in the topic info popover, which ends on `TopicInfo.tsx`'s
  `TopicVisibilityCostRow`, the visibility with this month's cost at its right that the Clipboard card shows too.
- `components/social/` — the web's adapters of the shared reaction row and comment thread. `socialElements.tsx` is the
  web's `SocialElements` set with the six reaction icons and the flame and mugs of a comment shared with the podcast.
  Its `COMMENT_ELEMENTS` are the comment parts and the one composer that `note/NoteComments.tsx` spreads too.
  `ReactionUsersTooltip.tsx` names who reacted, and `socialTestHarness.tsx` renders the thread for its tests.
  `ReactionRow.tsx` and `CommentThread.tsx` add sign-up for a visitor, a toast for an error, the report dialog, and the
  thread's view event. `SocialSection.tsx` holds the thread in the Topic page's, the Podcast Episode page's, and the
  finding popover's collapsible Hot takes card, with the week's count beside its title and the shared count at the
  card's top right. `topic/TopicPageHeader.tsx`, `pages/PodcastEpisodePage.tsx`, and `topic/TopicResourceInfo.tsx` place
  the reaction row in their headers. `TopicUpdatesList.tsx` adapts core's `TopicUpdatesList` as the news card of the signed-in home
  and of a profile. `CommentMentionBadge.tsx` adapts core's mention badge, a count whose press opens
  `CommentMentionList.tsx` in a popover, with `CommentMentionMenuRow`, the user menu's Mentions row. It sits right
  after the title of the podcast episode page and of the Topic Post page, and on a comment section's title.
- `components/note/` — the Tasting Notes section, table, and dialog, `NotesList.tsx` and `NoteDetails.tsx` adapting
  core's notes list and the open note's header, the dialog's create flow in `CreateNote.tsx`, and
  the shared core note composition adapted to `react-native-enriched-html`, whose web build is a Tiptap editor. `NoteDialog.tsx` fetches the
  note's html and version on every open, loads the comment thread through `useNoteComments` at the same time, and
  loads the editor or the reader lazily, starting the chunk as the dialog mounts, so neither chunk runs on the server:
  `NoteEditor.tsx` mounts `EnrichedTextInput` over the stored body with `NoteToolbar.tsx` (the inline marks, headings 1
  to 3, the bulleted, numbered, and checklists, the quote and code block, and the link popover, each a `ToolbarButton`,
  a Nightshift ghost `Button` lit from the editor's state, which the dialog's own controls reuse), schedules the save
  through `@carlnotes/core/hooks/useNoteBodySave`, flushes it on unmount, and shows `NoteConflictNotice.tsx` with its
  Reload button if somebody else saved since the open; `NoteViewer.tsx` renders `EnrichedText` for a read-only open.
  Both sit in `NoteLayout.tsx`, the page card with the thread of `NoteComments.tsx` beside it on a wide screen and in a
  sheet on a phone. `noteStyle.ts` holds `NOTE_HTML_STYLE`, the Nightshift note style over the theme's CSS variables,
  `NOTE_PLACEHOLDER_COLOR`, and `NOTE_BODY_CLASS`. `src/reactNativeTypes.d.ts` declares the React
  Native types the package's
  declarations import, and `tsconfig.json` maps `react-native` to it under `paths`, so React Native's global
  declarations never merge into the DOM's and no React Native code reaches the bundle.
  `patches/react-native-enriched-html@1.1.1.patch` makes the package's web editor create its Tiptap instance after
  the component mounts and lets its hooks and ref methods take a null editor until then. Tiptap destroys an editor
  made during render a millisecond later if nothing has mounted, and a cold open of the dialog lost that race. The
  patch also names each checklist checkbox in `EnrichedText` by its line's text, since the package's label beside the
  checkbox is not tied to it. A drop of image files moves the caret to the drop point and sends them as a paste
  there. `noteStyle.ts` makes the image wrapper a block as wide as its image, so each image sits on its own line. Its
  image node view marks its wrapper as the drag handle, so a drag of the image moves it, and adds a resize handle, a button at the image's corner that a drag or
  the arrow keys move, which sets the image's width and height inside the column. Its image node keeps an `align`
  attribute as the img's `data-align`, set by `setImageAlign`, which `noteStyle.ts` floats at a side or centers. A `CodeBlockHighlightPlugin` colors a code block in a
  language with decorations from the highlighter that `setCodeBlockHighlighter` registers, which
  `hooks/useCodeBlockColors.ts` loads into the Topic Post editor. A change highlights only the blocks it changed, and
  an unlabeled block's language is guessed from its first 2,000 characters.
- Clients — the typed api clients live in `@carlnotes/client`, imported as `@carlnotes/client/<domain>Client`.
  `lib/webApiClient.ts` holds the app's `configureApiClient` call, with the base url, `""` in the browser and on the
  server the origin `API_ORIGIN` names or, unset, the render's own process on port 3000, and `showError`, which toasts
  the message. It sets no headers, so a render's read brings no cookie and no forwarded address, which is how the
  api's rate limiters skip it. It tests `window` instead of using `createIsomorphicFn`, because the MCP views' bundle
  is built without the compiler that removes a server side. `router.tsx` calls it where both the server render and
  the browser pass, and the route tests' `-loadRouter.ts` calls it the same way.
- `mcpViews/` — the MCP Apps views the mcp server's tools name: `main.tsx`, the entry `vite.mcpViews.config.ts` builds
  into two scripts and one stylesheet in `dist/mcp-views/` as part of `build` or alone with `build:mcp-views`:
  `mcpViews.js` for every MCP view but the dashboard, with `emptyDashboardMcpView.ts` in the dashboard MCP view's place,
  and `dashboardMcpView.js`, which alone holds the charts and the map. Beside them is
  `McpViewApp.tsx`, which connects to the host with `@modelcontextprotocol/ext-apps` and follows its theme and display
  mode. `mcpViewRouter.tsx` holds the routes in a memory router, one for each MCP view, and the route the html's MCP
  view opens on. `McpViewShell.tsx` is the layout around them: the brand link, the back button, the display mode buttons
  in `McpViewDisplayModeButton.tsx`, the heading in `mcpViewRouteHeading.ts`, and `McpViewToolText.tsx`, the tool's own
  words if a result has no MCP view data. `mcpViewHistory.ts` keeps each route's tool call in its history entry, so back
  calls no tool, and opens every other navigation on the site. `McpViewLink.tsx` takes the one hop, or opens the site
  after it, and every other link opens through the host by `LinkOpenerContext` in `AnchorLink`. `SearchMcpView.tsx`,
  `TopicMcpView.tsx`, `FindingsMcpView.tsx`, `UpdatesMcpView.tsx`, and `ScanMcpView.tsx` render the site's own
  components, `McpViewSubscribeButton.tsx` and `McpViewPodcastPlayer.tsx` beside them. `SearchResultsTable.tsx` and
  `FindingsTable.tsx` lay those components out as tables over `mcpViewElements.tsx` and `McpViewFindingCells.tsx`,
  `useMcpViewFindings.ts` keeps an MCP view's rows as its tool calls change them, `useFindingPages.ts` pages the
  findings through the tool's cursor, `McpViewNotesList.tsx` shows a page's notes for the note and team MCP views and
  adds the next page through `read_notes`'s cursor, and `useScanStatus.ts` polls `read_scan_status` at its own 10 and
  30 second rates.
  `TopicMemoriesMcpView.tsx` uses the Journal's Nightshift list and calls `read_topic_memories` for each page.
  `McpViewReactionRow.tsx` renders the shared reaction row in a finding's details where the tool result came with its
  reactions, saving through `save_reaction`. `mcpViewHost.ts` holds the connected app, the MCP view data a tool result
  includes in `_meta`, and the tool calls the MCP views make, and `mcpViewFindingHandlers.ts` the finding note's
  handlers the search and findings MCP views share, each a tool call. `testHost/` runs the built bundle in Chrome under
  the test host: `mcpViews.smoke.ts`, which imports each MCP view's `*McpViewSmokeSections.ts`, runs over
  `mcpViewTestHarness.ts`, `mcpViewTestHost.ts`, `hostPage.ts`, and `mcpViewFixtures.ts` as `bun run smoke:mcp-views`,
  and `@carlnotes/contracts/mcpScanStatusTestFixtures` holds the Scan statuses it shares with the stories. The MCP view
  build aliases `@carlnotes/client/authClient` to `mcpViewAuthClient.ts`, whose session is the tool result's caller, and
  `@/lib/visitAnalytics` to `mcpViewVisitAnalytics.ts`, which reports nothing, and `@/lib/voiceActivity` to
  `mcpViewVoiceActivity.ts`, which never starts, and `mcpViewFetch.ts` continues an open Team bookmark tooltip through the app-only tool. `TopicMcpView.tsx` continues the owner’s read-only invite preview. `mcpViewFetch.ts` returns a podcast episode read from the tool
  result, sends a finding's feedback, a comment thread's read and post, a reaction, and a Topic Post's read through
  their tools, and fails every other request, so an MCP view reaches the api only through a tool call.
  `mcpViewElements.tsx` holds every element more than one MCP view replaces in the site's components: the tables' narrow
  layout, the topics table with its kept count as text and its email switches disabled, a Topic Post's info popup with
  reactions through their tool, no Share, and the discussion's play button that plays a tool result's recording, the
  comment thread with no control a tool lacks, and `McpViewSiteLink`, the link under a view's list that opens its page
  on the site. `NewsMcpView.tsx` renders the shared news list with the mentions above it, paging past the tool's rows
  through `read_news`. `TopicPostsMcpView.tsx` renders a Topic's posts as the site's cards with no publish button, and
  `TopicPostMcpView.tsx` one post with its image, its recording, and its comments in `McpViewCommentThread.tsx`, which
  has no edit, delete, or report control. `McpViewTopicHeader.tsx` is the Topic's header the findings and posts MCP
  views share, and `mcpViewHop.ts` the one hop a link or a post card takes. The build also aliases the Topic Post editor
  to `mcpViewTopicPostEditor.ts`, which keeps the editor out of the bundle, a post body's links to
  `mcpViewExternalLinks.ts`, which opens them through the host, chat Markdown to `mcpViewChatMarkdown.tsx`, which
  renders Carl's room messages through `SafeNoteText`, and the HEIC decoder to `mcpViewHeicTo.ts`, which rejects a file.
  The note views import `note/NotesSectionItem.tsx` and the team view `chat/chatRoomMessageListElements.tsx`, which keep
  the note dialog's editor and the virtualized room list out of the bundle. `DashboardMcpView.tsx` renders the shared
  Dashboard from a `read_dashboard` result with the outline map and links to the caller's three Dashboard pages, and
  another chart selection reads through the tool. `NoteMcpView.tsx` renders a page's notes with the site's notes item
  and list, and one opened note read-only through `read_notes`. `TeamMcpView.tsx` renders the team page's header,
  sections, members, topics, and notes, and a member's room, whose earlier messages read through `read_team`'s cursor.
  `ProfileMcpView.tsx` renders a Café's header, news, sections, and tables, `ActivityMcpView.tsx` the Activity sections,
  whose Active switch and invite answers call `follow_topic` and `respond_to_invite`, and `AccountMcpView.tsx` the
  Budget section, whose plan and payment actions link to the site. `TopicsMcpView.tsx` renders a `list_topics` section
  as the home's topic cards, or a topic's similar topics. `McpViewTopicCard.tsx` is a Topic's card that takes the one
  hop to its findings, `McpViewCardLink.tsx` the stretched title link of a card that opens in the MCP view, and
  `mcpViewPageCardElements.tsx` the cards the profile and team MCP views' sections share. `McpViewPodcastPlayer.tsx`
  plays a film in the frame with `mcpViewFilmPlayerElements.tsx`'s film player elements, kept apart so the topic widget
  loads none of the tables, while the tool result includes the film's files.
- `stores/` — the stores that reach the browser or a component library, named `<thing>Store.ts` and built the way
  `packages/core/AGENTS.md` describes, on `@carlnotes/core/stores/storeListeners`. Reach for a store only when state
  outlives a page or crosses the tree; `useState` and `providers/` cover everything else. The DOM-free stores,
  `chatRoomStore`, `noteBadgeStore`, and `topicInviteStore`, live in `@carlnotes/core/stores/`. The stores here:
  `chatPanelStore.ts` (which chat room or private chat the panel shows), `pageActionsStore.ts` (the search bar's page
  actions menu, with its lucide icons), `searchBarStore.ts` (the search page the bar's text opens, which the header's
  logo links to from any other page, the event the logo sends to empty the bar from the search page, and the kinds its
  Filters menu keeps off the search page, which the home, profile, and team card sections filter by),
  `pendingTopicFollowStore.ts` (the topic a signed-out visitor clicked Follow on, kept in the tab's session storage
  until the topic page follows it on their return signed in), `githubReturnPathStore.ts` (the page that sent a person to
  GitHub, kept in the tab's session storage, because GitHub returns everybody to the Topics page),
  `uncopiedTextStore.ts` (the text of a copy that the browser refused, shown by `UncopiedTextDialog`), and the podcast
  and spoken answer stores, which drive audio elements and the media session. `spokenAnswerStore.ts` registers the
  spoken answer audio element as core's spoken answer player: each spoken part plays as a blob url, a tap's silence
  unlocks the element, and the media session names the host, with its play and pause controls stopping the
  spoken answer. The queue, its state, its end announcement, and the podcast player question are core's, which the web
  imports from `@carlnotes/core/stores/`. Core's `podcastEpisodeListenStore.ts` keeps whether the user is signed in
  and saves a signed-in user's progress in the loaded podcast episode, its playback start once per load, for the player
  store.
- `hooks/` — the React hooks that read the browser or a route. `useInspectParameter.ts` handles the way to GitHub and
  back at `/topics?inspect=connect` and `/topics?inspect=connected`, and the checkout's return at `/topics?inspect=new`.
  `useTopicPagePayload.ts` is the topic page's
  payload, which a navigation in the browser reads from the topic's page read, its poll reload, which keeps the shown
  topic through `replaceEqualDeep` if the page is unchanged, and a signed-in reader's related topics from their own
  read. The scan button's poll reads the Topic's scan status read (`GET /api/status/topics/:id/scan`) through core's
  `useTopicScanStatusPoll` and reads the page only if the status changed, and the Topic Post page passes the
  discussion's status read (`GET /api/status/topic-posts/:id/discussion`) to its discussion card,
  `useConfirmDialog.tsx`, which asks before an action runs, `useSiteAssetUrl.ts`, a site image's url, absolute in an MCP
  view's frame, and `useScanNote.ts`, a scan's note behind its recap popover, read once the trigger is pointed at,
  focused, touched, or opened, and kept once the scan has finished, and `useColorMode.ts`, the color mode the page
  shows, kept current as the theme toggle switches it; `providers/` — context providers. The images the bundler imports,
  Carl's and Vienna's portraits, come from `@carlnotes/nightshift/assets/`. The DOM-free hooks `useNow`, `useAvatar`,
  `useUsernameChange`, `useNoteBodySave`, and `useNoteComments` live in `@carlnotes/core/hooks/`. A component that reads
  the browser during render, `localStorage`, `window`, or `document`, reads it through `useBrowserValue` in
  `hooks/useBrowserValue.ts`, so the server and the first browser render agree. A page that starts from a server
  loader's data loads in the browser through `useLoadInBrowser` in the same file. `useLoadInBrowser` skips the first
  load while hydrating data the server already read. Code without its route's typed `useSearch` reads the query string
  as `URLSearchParams` through `useSearchParams` in `hooks/useSearchParams.ts`. `useCtaPromptToast` in
  `hooks/useCtaPromptToast.ts` toasts the prompt that a page's `cta` param names, on the signup and plans pages. The
  chat panel reads its chat rooms through `useChatRoomsLoad` in `hooks/useChatRoomsLoad.ts`.
  `useIsSignedInBeforeSession` in `hooks/useIsSignedInBeforeSession.ts` says whether the page shows as signed in. The
  page load's session cookie decides until Better Auth's session request finishes, and the session decides after. An
  element that fades in as it scrolls into view takes its class from `useRevealClassName` in
  `hooks/useRevealClassName.ts`, which shows a server-rendered element before any script runs, so nothing a crawler or a
  browser without JavaScript reads starts hidden. A box that scrolls takes its tab stop from `useScrollRegionTabStop` in
  `hooks/useScrollRegionTabStop.ts`, which returns `{ ref, tabIndex }` for the box, with a tab stop while its content
  overflows, so a keyboard can scroll text with no link in it. The box draws its focus ring with
  `SCROLL_REGION_FOCUS_CLASS`. The counts lines read their counts through `@carlnotes/core/hooks/usePolledCounts`, once
  the page has mounted and then every minute while it is focused.
- `src/globals.css` — the app's stylesheet, with the keyframes in `animations.css` and the `scrollbar-none` utility
  the note toolbar scrolls sideways with. It imports its `@theme inline` block, the `shadow-raised` utility, and the
  `:root` and dark variables from `@carlnotes/nightshift/tokens.css`, which is written from the Nightshift TypeScript
  source, has Tailwind read the contracts in `packages/nightshift/components/` and `field.ts`, and keeps Tailwind from
  scanning stories, so a story never adds a class to the app's css. It defines `sentence-link`, the class of a link
  inside a sentence: the link color with `faint-underline`, an underline at rest that turns solid on hover. A link in
  its own color inside a sentence, as the hero's is, takes `faint-underline` alone. A link that stands alone, such as a
  table cell, a footer link, or a link alone in its line, takes `STANDALONE_LINK_CLASS` from `lib/styleClasses.ts`, the
  link color underlined on hover.
- The top row of buttons under the search bar, and a titled header row's button, take their classes from
  `lib/styleClasses.ts`: `PLAIN_PAGE_BUTTON_CLASS` for the plain button at the left, with its icon in
  `PLAIN_PAGE_BUTTON_ICON_CLASS`, and `HIGHLIGHTED_PAGE_BUTTON_CLASS` for the one highlighted button at the right. The
  two share one size at every width, 36px tall with a pseudo-element that grows the touch target to 44px, and differ
  in their fill alone. `PAGE_BUTTON_ROW_CLASS` is the row, with 16px above it, from the search bar, and 16px below
  it. A page never gives a top row's button its own height, padding, or corner. `lib/styleClasses.test.ts` holds the
  pair to one size.
- A page's loading state is laid out in the classes and components its loaded page uses, so it holds each block where
  the page draws it. `SKELETON_SHAPE_CLASS` in `lib/styleClasses.ts` is a placeholder's fill, `AccordionSection` takes
  `isLoading` for a section's title and count, `CardsRowSkeleton` draws a section's cards in its grid, the news list's
  `Loading` element is a page of placeholder rows, and `PLAIN_TOPIC_HEADER_GRID_CLASS`, `FILM_CARD_CLASS`, and
  `NEWS_HEADING_ROW_CLASS` are shared by a loaded page and its loading state. `components/topic/TopicSkeleton.tsx`
  is the topic page's loading state under the page's button row, which holds its own two placeholders, and exports
  the collapsible section's, the film card's, the player card's, the theme song note's, and the empty section card's
  loading states that `components/podcast/PodcastEpisodeSkeleton.tsx` shares.
- The Nightshift component browser, Storybook on `@storybook/tanstack-react`, a dev dependency. `.storybook/main.ts`
  aliases `@carlnotes/client/authClient` to `.storybook/mocks/authClient.ts`, resolves `@tanstack/react-router` to
  `.storybook/mocks/reactRouter.tsx`, the framework's router mock with a `Link` that keeps the caller's ref and
  `onClick`, so a tooltip on a link finds its anchor and a link's click runs, sets the CarlNotes icon as the favicon,
  links the Nightshift fonts, names the tab Nightshift in place of Storybook, and turns the onboarding checklists and
  what's new notices off. `.storybook/manager.ts` brands the frame: Carl's avatar and the name Nightshift, linked to
  carlnotes.com, with the sidebar and toolbar in the Dark roast palette and Karla, every value read from
  `@carlnotes/nightshift`. `.storybook/preview.tsx` loads `globals.css` and adds the light and dark toggle. The toggle
  puts the `dark` class on the html element before a story renders, as the app's head script does, and remounts the
  story when the theme changes. Every docs page, MDX or component, shows the toolbar's theme on the app's page fill,
  and a story in its own frame on a docs page takes that page's theme from its `dark` class. The preview checks every
  story against the WCAG 2 A and AA rules at error level, mocks every other `@carlnotes/client` module, mounts the toast
  host and the dialog for a refused copy, adds the `scripted` class as the app's head script does, and rejects any
  `/api` fetch on its own origin through
  `toGuardedFetch` in `src/nightshift/guardedFetch.ts`. A story's parameters name who it renders for (`session`:
  `visitor`, `user`, or `admin`, from `.storybook/fixtures.ts`), put it on the card fill when the app shows the
  component on a card, a table, a popover, or a dialog (`surface: "card"`), put a header control on the header's hero
  band (`surface: "hero"`), show the page without JavaScript (`hasJavaScript: false`), or leave the toast host out
  (`hasToaster: false`). `.storybook/viewports.ts` adds the 375-pixel `phone` viewport beside Storybook's own sizes, and
  a story opens on it through `PHONE_VIEWPORT_GLOBALS`. The helpers the stories share sit beside the preview.
  `parameters.ts` has `toOwnFrameDocs`, which gives each story its own frame on the docs page, for a component whose
  open panel floats over the page. `tableDecorators.tsx` has `StoryTable` and `toTableBodyDecorator`, which render table
  rows in the card, scroll box, and table that the app's tables use, with a card class such as
  `ONE_PAGE_TABLE_CARD_CLASS`. `useSyncedArg.ts` is the hook a controlled component's story uses to report a change and
  keep its control in step. `useToolbarTheme.ts` is the hook a theme control's story uses to read the toolbar's theme
  and switch it. `play.ts` has `findVisibleByRole`, which waits for a popover, menu, or dialog to fade in,
  `showMouseFocus`, which focuses the dialog's focused element again with no focus ring, as a mouse click leaves it, and
  `StoryPlayContext`, the type of a play function's context. A story that turns an axe rule off does it in its own
  `a11y.config`, with a comment saying why. The UI tests capture every story in both palettes at the phone and desktop
  widths, and a story's own viewport or theme globals limit it to that size or palette. A story whose component shows at
  one width only pins that width: `PHONE_VIEWPORT_GLOBALS` for the phone header's menu, and `DESKTOP_VIEWPORT_GLOBALS`
  from `.storybook/viewports.ts` for the wide-screen user menu. A story that cannot render the same pixels twice, such
  as one that reveals its text over seconds, takes the `no-screenshot` tag with a comment saying why.
  `ui-tests/AGENTS.md` describes the image captures. A story sits beside its component as `<Component>.stories.tsx`;
  every component file in `components/primitives`, `common`, `table`, and `layout` has one, which
  `components/stories.test.ts` checks. A story gets its data from mocked clients and invented fixtures, never from a
  change to the component. The shared fixtures are in `.storybook/fixtures.ts`, with the date from
  `@carlnotes/core/lib/storyFixtures`, the sessions, and the people, and in one file per domain under
  `.storybook/fixtures/`: topics, a visitor's and a user's topic feeds, podcast episodes, teams, admin users, and
  waiting updates. A story imports them from there, never from another story. The Dashboard stories read
  `@carlnotes/core/lib/dashboardStories`, and `.storybook/seriesColorsDecorator.ts` gives a chart story the series
  colors of the toolbar's palette. `public/stories/` holds the short film
  and its captions that the film stories play, which the web build serves at `/stories/` and
  `@carlnotes/core/lib/podcastEpisodeStories` names by url. `src/nightshift/` holds the Tokens,
  Typography, Inventory, and Layout pages, the swatch and specimen components they render, `ScrollingTable.tsx`, which renders
  their tables in the app's table classes with the first column fixed, and the pattern stories, each composed from
  `lib/styleClasses.ts` and its sibling class modules where a shared class exists, the section label from
  `SECTION_LABEL_CLASS`, which `lib/styleClasses.test.ts` checks against the sectionLabel type role in
  `@carlnotes/nightshift/typography`, as it checks `LOGO_CLASS`, the name beside the mug in the logo, against the logo
  role. `src/nightshift/` also holds the
  fetch guard and the in-memory storage the preview installs, outside `.storybook/` so that `bun test` finds their
  tests. `bun run dev:storybook` serves the component browser on port 6006 with Storybook's MCP server at
  `http://localhost:6006/mcp`, registered in `.mcp.json` and `opencode.json`: search its catalog before writing a
  component, and reuse what is there. `bun run build:storybook` writes the component browser to `dist/nightshift/`,
  which the api serves at `/nightshift`.
- Imports: `@carlnotes/contracts/*`, `@carlnotes/client/*`, `@carlnotes/core/*`, `@carlnotes/nightshift/tokens.css`,
  `@carlnotes/nightshift/classNames`, the `cn` class merge, the coffee mug and the sign-in providers' icons both apps
  draw, `@carlnotes/nightshift/coffeeMug` and `@carlnotes/nightshift/oauthProviderIcons`, the note's style,
  `@carlnotes/nightshift/noteHtmlStyle` and `toColorCssVariable` from `@carlnotes/nightshift/theme`, plus types only
  from `@carlnotes/api`, such as `AppType` and `auth`. A Nightshift component contract reaches the app only through its
  implementation in `components/primitives/`. A test, a story, `.storybook/`, and `src/nightshift/` may read the rest of
  `@carlnotes/nightshift`'s TypeScript, so the browser bundle includes no palette module. Only a story,
  `.storybook/`, and `src/nightshift/` may import a story or Storybook. Never a server package (`@carlnotes/server`,
  `@carlnotes/db`, `@carlnotes/emails`, `@carlnotes/models`, `@carlnotes/pipeline`) and never another app. The
  preflight boundary check, `scripts/check-package-boundaries.ts`, fails an import outside this list.
- `.tsx` is exempt from the comment-groups hook; keep the comment style anyway.
- Dev: `bun run dev:ui` (port 5173), `bun run dev:storybook` (port 6006). Build: `bun run build:ui`, which builds the
  MCP views too, and `bun run build:storybook`. Tests: `bun test apps/web`.

## Shared components

[Shared web components](shared-components.md) maps Feed, Tasting Notes, menu pages, chat, Coffee Break, Personal sources and MCP Apps views to their core components and browser adapters.

## Topic images and the home

The pending route for `/` and the loading Home page share `components/layout/HomeSkeleton.tsx`.
Only the Topics directory uses `components/topic/TopicFeedSkeleton.tsx`.

`pages/HomePage.tsx` is the home's two faces over `GET /api/home`, and `pages/TopicsPage.tsx` the directory at
`/topics`. `lib/homeImagePriority.ts` picks the home cards that share the initial image priority, the first three of
the first open section that shows a card for the Filters menu's kinds. `components/topic/TopicTags.tsx` adapts core's `TopicTags` in the tags area of a Topics row's and a topic
page's header. `components/topic/TopicCard.tsx`, `components/podcast/PodcastEpisodeCard.tsx`, and
`components/primitives/topic-image.tsx` adapt the shared cards and image, the last drawing the coffee mug in a box with
no file and also exporting the contract's frame
as `TOPIC_IMAGE_FRAME_CLASS`. `components/common/cardElements.tsx` is `CARD_ELEMENTS`, the card box, topic image, and
text row the two cards share, over core's `CardElements`, with a story beside it.
`components/podcast/PodcastEpisodeVideoButton.tsx` adapts the shared button that opens a film, with the Video dialog
its press opens: a film card's round play button, `PodcastEpisodePlayButton` centered over the card's image, and the
Video pill beside the play pill on a `components/social/TopicUpdatesList.tsx` row whose Podcast Episode has a film. The news
MCP view's row shows none. Its thumbnail size is the play button over the film's poster in
`components/topic/TopicInfo.tsx`, whose popover shows `TopicLatestPodcastEpisodeSections.tsx`: the latest film's
section, core's `TopicVideoInfoSection`, right above the podcast's. The topic widget shows the same two sections.
`components/topic/TopicScanNoteSection.tsx` shows the latest scan summary and ranked Topic finding notes in the Topic
popup and card. Visitors can play public passages. The controls share a selection with the Topic Finding popup and offer Replay beside Pause.
`components/topic/TopicImageEditor.tsx` adapts the editor's image block, with the browser's file input as its picker.
`components/topic/TopicImageButton.tsx` is the image as a button with the camera overlay, and the page header's image,
which is that button for an editor. `components/topic/TopicImageLink.tsx` adapts core's `TopicImageLink`, the image
inside an `AnchorLink` to the page of what it shows: a search row's, a news row's, and a Topics row's image, the
Topic's image in a Finding's and a Topic Post's popup, each out of the tab order and the accessibility tree beside the
title that opens the same page, and the full-width image of a Topic's and a Topic Post's popup, each with its name
as the popup's one link to the page. It reads the open page from the router, and the open page's own image is a
plain image. Every image that opens its page goes through it, never its own link.
`components/topic/EditImageDialog.tsx` is the Edit topic image and Edit podcast
image dialog that the header image opens, and the Edit film dialog that the Edit film option opens from the actions
menu of the podcast episode page and of the topic page, and `components/podcast/EditPodcastEpisodeDialog.tsx` the
Edit podcast dialog of both pages' actions menus. `toEditOptions` in `components/topic/TopicActions.tsx` lists
one pencil action from core’s `toTopicEditAction`, followed by Edit film and Edit podcast. Edit skill and Edit inspection
open the form directly from both pages. The Inspection form keeps `InspectionWorkspacesSection` at the bottom.
`components/common/RankDialog.tsx` is the web's rows and frame for core's `RankDialog`, the list that orders featured
topics, films, podcast episodes, or Topic Posts: the admin's home order list on a topic page and a podcast episode
page, and a person's own featured items on their profile page, films among them, and on the page of one of their topics, podcast
episodes, or Topic Posts.
`components/topicPost/HomeTopicPostRankDialog.tsx` is the admin's Home posts list, which the home page's and a Topic
Post page's actions menus open: it reads the featured Topic Posts and the ones an admin may feature, offers the page's post a
place, and sends the order. `components/common/CardsSection.tsx` is the web's accordion section, grid, and page
buttons for core's `CardsSection`, which the home's, the profile's, and the team page's card sections render, with the
grid and the count's place from Nightshift's `cardGrid.ts`, which the topic video section reads too. The
page buttons of a section the server pages are links to the url at each page, under the section's search key, so a
reader without JavaScript and a crawler reach every card, and the home, profile, team, and topic routes read those
keys with `lib/pageSearch.ts` and ask the server for the pages they name. The scan history,
`components/topic/TopicScanHistory.tsx`, shows the topic page's newest 50 scans five at a time and reads each later
page through core's `toTopicScanPages` and `useServerPagedCards`, with the loading mug in its card while a page loads.
`components/common/pageSectionsElements.tsx` is `PAGE_SECTIONS_ELEMENTS`, the sections and cards that the profile's
and the team page's adapters spread,
Featured Posts right below Featured Podcasts on the profile and the team page. The home writes its sections in
`HOME_SECTIONS`' order, New podcasts this week right below Featured podcasts and New posts this week right below
Featured posts, and a section with no card is absent. The profile's Featured Posts lists every post of its person and
is its only Topic Post section. The team page has the profile's four card sections, Featured Films right before
Featured Podcasts, and its Featured Posts lists every post of its topics.

Topic Posts: `components/topicPost/` holds the web adapters of the shared `TopicPostCard`, `TopicPostInfo` (the info
popover, which reads its Topic Post by id once it opens, and `TopicPostInfoButton`, the same popover under the
notebook-pen tile for a row, which `components/social/TopicUpdatesList.tsx` draws on a published Topic Post's row. Its
Share and the page's Share, which `TopicPostActionBar.tsx` draws at the top right, open
`components/share/ShareTopic.tsx` with the Topic Post as its `topicPost`, which shares the Topic Post's page, title, and
card in the topic's place, and whose invite option creates a link that opens the Topic Post), `TopicPostsSection` (the
Topic Posts section on the topic page, whose button creates a draft), and `TopicPostEditor` (the title over the note's
rich text input and toolbar, whose `TopicPostBodyControls.tsx` adds the Image button with each upload's preview, the
code block's language menu, and the selected image's alt text), with `TopicPostReader.tsx`, which renders the same
body on the server and in the browser, puts a Report image button over each body image a reader may report through
`TopicPostBodyImageReportButtons.tsx`, and colors a code block in a language through `hooks/useCodeBlockColors.ts`. That
hook imports `lib/codeBlockColors.ts` only for a body with such a block. It applies core’s shared highlighter to the
rendered paragraphs. `CODE_BLOCK_COLORS_CLASS` in `noteStyle.ts` supplies the colors. `pages/TopicPostPage.tsx` is the page at
`/topics/$topicId/$topicSlug/posts/$topicPostId/$postSlug`: the shared `TopicPostPage` with the web's elements from
`components/topicPost/topicPostPageElements.tsx`, which holds the page's and its skeleton's elements, its cards built on
`CARD_CLASS`, and the takes card with Carl's no take line, the actions menu's Share, Edit post, and Delete post, Home
posts for an admin and Featured posts for the author on a published Topic Post of a public topic, each a rank dialog
with the Topic Post offered a place, the image dialog, and the Topic Post's comment thread. The
routes are `topics.$topicId_.$topicSlug_.posts.$topicPostId.tsx`, the id alone, where an untitled draft's editor opens,
and `topics.$topicId_.$topicSlug_.posts.$topicPostId_.$postSlug.tsx`, the canonical path, both over
`-topicPostRoute.ts`, which redirects a stale slug. `components/account/ProfileHeader.tsx` adapts the shared profile
header, and the profile route reads the first page of the week's news on the server.
`components/common/cardElements.tsx` holds the reaction count every card shows at the right of its last row. The
editor's link field clears with `components/common/InputClearButton.tsx`, the × the search bar draws too.
`topicPost/topicPostEditorLink.test.tsx` and `topicPost/topicPostPageLink.test.tsx` test the shared editor's link mode
and the shared page's link branch with stub elements.

Topic Post Discussions and the Topic Post chat: `components/topicPost/TopicPostDiscussionCard.tsx` adapts the shared
discussion card to a page card with the podcast play button and the account forms' label, input, and buttons. The
card's name is the summary of a details element behind the news card's caret (`EXPANDER_CARET_CLASS` in
`lib/styleClasses.ts`), and the transcript stays in the html, hidden until that element opens, so the card is closed
at first and opens with and without JavaScript. Its lines are the podcast episode transcript's Text and Strong.
`components/topicPost/topicPostPageElements.tsx` exports `TOPIC_POST_PAGE_ELEMENTS` for the page's stories, the MCP
view, and `pages/TopicPostPage.test.tsx`, and `pages/TopicPostPage.tsx` names the open post to `topicPostChatStore` and
offers Report image in the page's actions menu. The topic post MCP view passes `isTakeReadOnly`, so Carl's Take has
no Regenerate and no play button there, and its author sees no card for a take that never came. While a Topic Post is
named, `components/chat/AppChatPanel.tsx` opens the chat launcher on the topic's private chat for a user, through
`toDefaultChatId`, and shows a visitor the sign-up panel. `PrivateChatPanel` reads its question box's line from
`toPrivateChatPlaceholder`, and the row that names the open chat and the menu's private chat option read
`toPrivateChatIdLabel`, each on one line with the whole label as its title. `components/chat/TopicPostTag.tsx` adapts
the shared tag to a link, and `ChatTurnBlock` shows it under a question asked from a post's page.

`src/components/topic/TopicMemoriesTitle.tsx` draws the Notebook icon in both the dialog and its MCP view.
`src/components/topic/TopicMemoriesDialog.tsx` adds Journal to the Brew diary. It renders the shared Journal
in the Nightshift dialog, with phone-width interaction stories for rating, read-only access, and the empty state.

## Browser load and playback

A visitor's layout reads the session. A signed-in layout reads the session, rooms and `GET /api/badges`. The badges
refresh every 45 seconds in the foreground. A Feed reader registers while mounted. Intent on Topics or New Topic
preloads the same account's Feed query. The session-cookie hint starts the signed-in home, news and recap reads
while the session resolves. A changed account gets a separate query key.

The pending layout uses the Feed skeleton. The router includes this component in its shared entry, so its imports also reach login. The phone-width browser test checks that login skips the Topic recap and note controls.

A dialog shares one import between its intent handler and its first render. The Journal, chat pill, page action menu
and New Topic button own those imports. A topic video card shares its player-dialog loader with the return from
picture-in-picture. The Topic Post reader builds allowed elements from sanitized stored HTML on both renders.
Only editing loads the editor package. Only a colored code block loads the highlighter.

The browser preconnects to the media storage origin on play intent. A press starts the counted audio or video file
and reads the full episode beside it. The player keeps the same element and source when details arrive. In an MCP
view the detail read supplies the host's tokenized URL. The topic video poster uses the page-size WebP and the smaller
video thumbnail uses the list size. The built-browser suite compares the hero’s declared and rendered widths across
breakpoints and densities, checks image priority when each home section leads, and tests card and inline Play intent
independently. Run it against the locally served production build with
`BROWSER_LOAD_TEST_ORIGIN=http://localhost:3000 bun test apps/web/src/routes/-browserLoad.test.ts`.

The profile page uses `@carlnotes/core/hooks/useProfileTeamStatuses` to keep team names scoped to the signed-in account and the profile being viewed.

`src/components/podcast/ChapterPlaylistSlot.tsx` adapts the shared recent updates video player to inline video elements. One plays while the next seeks to its first frame. The recent updates video shares the existing film dialog, playback controls and TopicUpdatesList stories.

Search and Brews News render Findings with the same `TopicFindingResultRow` and load their lists with `TitleAndDetailsRowsSkeleton`. Episodes and Topic Posts share the complete `PublishedResultRow` with Topic updates. The thumbnail and title of a Finding open its Topic Finding popup. The film and audio pills have independent actions.

Weekly Specials and Daily Specials use the public route leaves `routes/_layout/specials.tsx` and `specials_.day.tsx`. `pages/PlatformDashboardPage.tsx` composes the existing Dashboard cards and chart renderers. The Weekly or Daily dropdown uses the solid, neutral page-button style and forms the first word of its heading. A native HTML disclosure provides the same choice without JavaScript. The Popular chart initially renders its ranked links as HTML. `components/dashboard/PlatformDashboardPage.stories.tsx` has the two windows. After `bun run build:ui`, `PLATFORM_DASHBOARD_BROWSER_TEST=1 bun test apps/web/src/routes/-platformDashboardBrowser.test.ts` checks the built routes with and without scripting in local Chrome.
`components/dashboard/PlatformDashboardLayout.tsx` shares the header between the page and its inert loading shell.

`components/topic/TopicSourcesSection.tsx` lists the Sources in both Topic details and settings.

`components/social/topicUpdatesLayout.tsx` shares the Brews News card and loading rows without loading note popovers on sign-in.

`pages/ScanCalendarPage.tsx` is the Scan Calendar at `/calendar`, behind sign-in, over core's `ScanCalendar` with the
web's toasts and the phone layout below 48rem from `hooks/useIsPhoneWidth.ts`. `components/scanCalendar/` holds its
adapters: `scanCalendarElements.tsx`, the elements and dialogs core's calendar draws with, `ScanCalendarScanNote.tsx`, a
past Scan's note in a Dialog, `ScanCalendarScheduleFields.tsx`, the schedule card's fields over the Topic page's own
pieces, and `ScanCalendarFeedDialog.tsx`, the header's Subscribe button and its feed Dialog over the podcast feed
dialog's elements. `components/primitives/calendar.tsx` wraps FullCalendar's MIT core in the Nightshift Calendar
contract.

## Telemetry

`src/lib/browserMonitoring.ts` gates Sentry before hydration. `src/lib/documentVisits.ts` starts telemetry for server HTML. `vite.config.ts` keeps private maps outside public output. Keep widget boot free of browser Sentry.

The production client build creates hidden maps and debug IDs in `vite.config.ts`. `scripts/verify-client-maps.ts` checks private artifacts. Only the deployment Docker build mounts the Sentry upload token. Storybook uses local auth and search fixtures.

Run `bun run smoke:browser-telemetry` to capture browser errors, visits and trace headers in local Chrome with DNS disabled and in-memory responses.

## Skill Topics

`components/topic/SkillTopicSection.tsx` adapts the responsive copy button, package heading, GitHub link and Markdown
guide. Its Nightshift stories cover a published Skill, one before its first entry and the page of Open Source Releases.
`components/topic/TopicExplainerLink.tsx` adapts the link under a Topic's name through
`components/common/LaunchLink.tsx`, the standalone link with the launch icon. `components/common/ReadingCard.tsx` adapts
the bounded reader for both a Skill and a podcast transcript.

The existing TopicEditorChoiceDialog and EditTopicModal offer Language and Package to eligible admins through the existing Select and Input controls. TopicEditorChoiceDialog also offers Releases, which makes Open Source Releases or opens it. EditTopicModal leaves out the fields that a kind's definition fixes. TopicPage renders the shared SkillTopicSection. The popup of a Finding shows its package's Skill through `FindingTopicRow`. `FindingSkillAction` puts View Skill, or an admin's Make a Skill, at the far right of the Finding's row and on a row of its own at the top of its popup. Make a Skill asks first, and opens EditTopicModal with the missing field marked if the server can't fill in everything. The row's hint has the class `row-hint`, which lets the pointer through to the row above it. `topicKindIcons.ts` maps each kind's icon name to its Lucide icon. AdminPage lists blocked checks, PRs and retirement.

InspectionReportCard passes the existing AnchorLink to the shared report for public Skills. InspectionStartButton and NewInspectionDialog show the shared estimate label and amount. Keep the Budget line separate and allow long names and amounts to wrap.
