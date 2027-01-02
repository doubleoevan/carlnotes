# References to check during the structure audit

- `packages/pipeline/inspections/performanceFinder.ts` (now `inspectionFinder.ts`), `findPerformanceFindings`
  and `buildPerformanceFindingsPrompt` (now `runInspectionFindingPass` and `buildInspectionFindingsPrompt`)
- `buildInspectionFindingsPrompt` from `packages/pipeline/inspections/inspectionFinder.ts` (now from
  `inspectionFindingPrompts.ts`)
- `apps/web/src/components/common/FeatureRankDialog.tsx`, `apps/web/src/components/admin/FeaturedCard.tsx`,
  `apps/api/topic/featuring.ts`, `apps/api/podcast/podcastEpisodeFeaturing.ts`, `packages/db/featureOrder.ts`, and
  `packages/db/podcastEpisodeFeaturing.ts` (now `HomeRankDialog.tsx`, `HomeOrderCard.tsx`, `homeOrder.ts`,
  `podcastEpisodeHomeOrder.ts`, `homeOrder.ts`, and `podcastEpisodeHomeOrder.ts`), with `featureOrder`, `featuredTopics`,
  `featuredPodcastEpisodes`, the `featured` section key, the `/feature-order` routes, and `admin:setFeatureOrder` (now
  `homeOrder`, `homeTopics`, `homePodcastEpisodes`, `home`, `/home-order`, and `admin:setHomeOrder`). the
  `feature_order` columns keep their names
- `apps/mobile/src/nativePath.ts`, `nativePath.test.ts`, and `toNativePath` (now `platformPath.ts`,
  `platformPath.test.ts`, and `toPlatformPath` in the same module),
- `apps/web/src/components/podcast/ThemeSongNote.tsx`, `themeSongLyrics.ts`, `themeSongLyrics.test.ts`,
  and `THEME_SONG_LYRICS` (now `PodcastThemeSongNote.tsx`, `podcastThemeSongLyrics.ts`,
  `podcastThemeSongLyrics.test.ts`, and `PODCAST_THEME_SONG_LYRICS`),
- `apps/mobile/src/components/chat/useIsChatActive.ts` (now `apps/mobile/src/hooks/useIsScreenActive.ts`),
  shared by chat streams and the podcast recording poll for route focus and app activity.
- `apps/web/src/components/common/thinkingLines.ts` and its test (now `packages/core/lib/thinkingLines.ts`
  and its test). Web and mobile share the phrase deck and selection.
- `NoteStatic.tsx` and `NoteStatic.stories.tsx` in the shared, web, and mobile note components (now
  `NoteViewer.tsx` and `NoteViewer.stories.tsx`). The component displays a read-only tasting note.
- `packages/server/monitoringScrub.ts` and `monitoringScrub.test.ts` (now `monitoringRedaction.ts` and
  `monitoringRedaction.test.ts`). Shared redaction lives in `packages/contracts/monitoringRedaction.ts` with
  `redactEvent` and `redactTransaction` replacing `scrubContent` and `scrubTransaction`.
- `apps/mobile/src/components/layout/HeaderMenu.tsx` and its story (now `UserMenu.tsx` and its story, matching
  the signed-in web menu). Web's separate `HeaderMenu.tsx` keeps its visitor-header role.
- `PAGE_HEADER_GRID_CLASS` (now `PAGE_HEADER_FLOW_CLASS` in `apps/web/src/lib/pageHeaderClasses.ts`)
- `--prompt-only` (now `coderabbit review --agent`)
- `git diff --cached --name-status main` in the ship ritual's docs check (now
  `git diff --name-status <origin/main sha>` plus `git ls-files --others --exclude-standard`)
- `coderabbit review --type all` and a separate `coderabbit auth login` (now `--include-untracked` beside
  `--base-commit <origin/main sha>` and an inline `--api-key`)
- `src/` paths from before the `ui/` restructure: `frontend.tsx`,
  `index.css`, `styles/globals.css`, `build.ts`
- `bun-plugin-tailwind`, `Bun.serve` HTML imports (removed Bun full-stack
  scaffold)
- `use-ai-sdk` as a local skill name and as the `skillPath` in `skills-lock.json` (upstream now publishes the
  skill at `skills/ai-sdk/`, the name we vendor it under). `react-best-practices` is still published under its
  upstream name: we vendor it as `vercel-react-best-practices`, and the lock keeps the upstream path
- `"recommended": true` in Biome config (deprecated in Biome 2.5+; the current form is
  `"preset": "recommended"`)
- `bunx tsc --noEmit` (now `bunx tsc -b`; the old form silently checks nothing
  against a solution-style root)
- `score.md` (now `summarize-resource.md`), `scan-report.md` (now
  `summarize-topic-scan.md`), `attachment-context.md` (now `attach-context.md`),
  `search-query.md` (now `search-topic.md`)
- `render.ts`/`fill.ts` (merged into `write.ts`)
- `worker/llm.ts` (now `worker/models.ts`)
- `worker/review.ts` (now the `worker/review/` folder: `index.ts`, `filter.ts`,
  `score.ts`, `summarize.ts`, `track.ts`)
- `api/topic/chat.ts` (now the `api/chat/` folder: `turns.ts`, `attachments.ts`,
  `encryption.ts`). `api/topic/attachments.ts` stays put and is a different table:
  topic attachments are owner-uploaded and topic-wide, chat attachments are per-reader
- `ui/src/components/topic-feed/` (merged into `ui/src/components/topic/`)
- `ui/src/components/auth/` (now `session/`), `AuthIcons.tsx` (now
  `OAuthProviderIcons.tsx`), `AuthPageShell.tsx` (now `SessionLayout.tsx`)
- `PageLoading.tsx` (now `branding/CoffeeLoading.tsx`), `ScanNote.tsx` (now
  `topic/TopicScanRecap.tsx`)
- `layout/SearchBar.tsx` (now `ui/src/components/search/`: `SearchBar.tsx`,
  `SearchFilters.tsx`, `SearchResults.tsx`)
- `layout/AnchorLink.tsx`, `layout/ConfirmDialog.tsx`, `layout/FileDropZone.tsx` (now
  `ui/src/components/common/`). `layout/` keeps only page chrome: Header, Footer, UserMenu,
  ThemeToggle, Attribution. `common/` is shared components that are not chrome, and stays
  distinct from `primitives/`, which is reserved for shadcn
- `worker/adapters/` and the short-lived `worker/ingesters/` (both now `worker/ingest/`),
  `adapter.ts` (now `ingester.ts`),
  `SourceAdapter`/`AdapterResult`/`sourceAdapters` (now `SourceIngester`/`IngestResult`/`sourceIngesters`,
  with `AdapterResult` passing through a short-lived `IngesterResult`),
  `<kind>Adapter` (now `<kind>Ingester`). "adapter" now means a third-party interface shim,
  as in Better Auth's `drizzleAdapter` and Hono's `serveStatic`, which keep the word, or the chat and MCP
  bindings of the Topic Tools (`apps/api/tool/chatTools.ts`, `apps/api/mcp/tools.ts`)
- `adapter-authoring` skill (now `ingester-authoring`)
- `worker/review/track.ts` held both the Scan's money and the review's tallies. The money moved out to
  `worker/budget.ts` (`Budget`/`StageCosts`/`charge`/`canSpend` and the cost constants), since ingest and
  telemetry need it too. `track.ts` keeps the review-only outcome types and `trackOutcomes`, and keeps its
  name: every file in `review/` is named for its primary export's verb. A short-lived `outcomes.ts` rename
  broke that pattern and was reverted
- `REVIEW_SCAN_BUDGET_USD` (now `SCAN_BUDGET_USD`; the ceiling covers ingestion too, so the
  `REVIEW_` prefix named the wrong scope)
- `worker/ingest/canonical.ts` (now `normalize.ts`), `canonicalUrl` (now `toCanonicalUrl`)
- `keepChatAttachments` (now `storeTopicChatAttachments`); it stores every attachment a topic chat turn
  sent, not only the kept ones, and a team chat stores none
- `runTopicScan`/`processTopicScan` (now `startTopicScan`/`startScanFor` in `worker/scan.ts`;
  the pipeline itself is `worker/workflows/runTopicScanActivities.ts`)
- `toFilteredFindings` (now `toSortedFindings`)
- `toOfferedUrls`/`OfferedUrlSources` (now `toPossibleSourceUrls`/`PromptSourceUrls` in `ui/src/lib/utils.ts`
  and `EditTopicModal.tsx`), `ScanNoteText` (now `SafeNoteText`), `loadScan` in the scan activities
  (now `requireScan`), `db:encrypt-chat` and `api/encryptChatBackfill.ts` (removed)
- `SourceEditor.tsx` (now `TopicSourceEditor.tsx`)
- "web scout" (now "web search", in UI copy and specs alike) — the built-in Source that
  searches the web, distinct from the `search` Source kind that names it in code
- `emit` as the verb for what an ingester returns (now "find" for discovering a page,
  "return" for what the function gives its caller)
- "reader" for the person using the app (now "user" everywhere in code). prompt markdown keeps
  "reader", since Carl addresses one — see the prompt-authoring skill for where that line falls
- `refused` (now `rejected`, though the "refuses to <verb>" idiom stays), `ceiling` (now `limit`),
  "privately routable" / "not publicly routable" / "inside our own network" (all now "internal")
- `scans.fallback_sources` / `fallbackSources` (now `problem_sources` / `problemSources`; the column holds
  both a Source that fell back and one that failed, so neither arm's name could stand for it. `fallbackMode`
  is a different thing and keeps its name). `degraded_sources` is the original name migration 0028 renamed
  away from, and is not to be returned to
- `SORT_LABELS` (then `SORT_ROWS`, now `SORT_OPTIONS`), `TAG_MATCH_LABEL` (then `TAG_MATCH_ROWS`, now
  `TAG_MATCH_OPTIONS`); both map a mode to its label and its icon instead of to a label alone
- `cap` in every form (now `limit`, `limited`, `limiting`, `unlimited`), extending the `ceiling` rename
  above. `recap`, `capture`, `capacity`, `capital` and `strokeLinecap` keep the letters and are not the word
- a menu item is an `option`, never a `row`; a `row` comes from the database. `ROW_CLASS`/`MENU_ROW_CLASS`/
  `CHAT_MENU_ROW_CLASS`/`ACTION_ROW_CLASS` are now `*_OPTION_CLASS`, and `TeamMenuRow`/`NewTeamMenuRow`/
  `TeamUpMenuRow`/`TopicActionRow` are now `TeamOption`/`NewTeamOption`/`TeamUpMenuOption`/`TopicActionBar`
- `TopicsTable` named the owner's table and now names the public one. the owner's is `OwnerTopicsTable`,
  so a grep for the old name lands on a different component with a different row type
- `ActivityTopic` (now `OwnerTopic`) and `ProfileTopic` (now `Topic`); `permissions.ts` renamed its local
  `Topic` alias to `TopicRow` so the contract could take the bare name
- `TABLE_CARD_CLASS` and `SECTION_CARD_CLASS` held the same string and are now one `CARD_CLASS`
- `POPOVER_WIDTH_CLASS` (now `POPOVER_PANEL_CLASS`); it carries the panel's height and mobile-sheet marker
  now, not width alone
- `isOwnersTable` is gone instead of renamed: it gated a visibility tooltip the Visibility column
  already stated, so the prop and the tooltip both went
- `surface` as a noun for a page or a feature (now the page's own name: `/releases`, the team page,
  the webhook route). `content.ts`'s `Surface`/`SURFACES` are now `Section`/`SECTIONS`, since the value
  is the folder under `content/` a group of pages is read from. the verb (an error is surfaced) and the
  visual noun (a card on a sunken surface) are different words and stay
- `hand` / `hands back` / `handed back` in a comment for what a function returns (now `return`). the word keeps
  its other senses: a Scan started by hand, one module handing a value to another, a hand-written skill
- `carries` / `carrying` in comments (now `includes` when one thing holds another, `has` for an attribute,
  `sends` for something transmitted), `rather than` (now `instead of`), `rides with` (now `goes with`),
  `steers` (say what it sets or bounds), `lands in` (now `is included in`), `wears` (now `shows`),
  and em dashes in comments (use a comma or a second sentence). figurative words for a UI surface
  are out too: `chrome` and `furniture` both named the title bar and are now just what it is
- `viewer` for the person on the page (now `user` when signed in, `visitor` when not; the
  domain-model skill owns the split). `viewerRole`/`viewerUserId`/`isViewerLeader`/`viewerId`/
  `isViewerMember`/`viewerTeams`/`viewerRequest`/`loadViewerRooms` are now `role`/`userId`/
  `isTeamLeader`/`userId`/`isMember`/`userTeams`/`joinRequest`/`loadChatRooms`, and `loadProfile`'s
  subject took the `profileUserId` name so `userId` could mean the signed-in caller
- a bare `the client` for the code calling our own api (now `the api client`, matching the
  `ui/src/clients/*Client.ts` modules and the `apiClient` each one builds). a third-party client
  keeps the bare word, since it is that library's own name for the thing: the Temporal, Langfuse,
  Sentry, OTel, and database clients, and OAuth's client credentials grant
- `stamp` as the verb for writing a value (now `save`: `stamped as edited by its creator`,
  `stamps the thread`, `what checkout stamped on it`). the noun `stamp` for a saved time is now
  `time`, so `the read stamp` is `the read time` and `the seen stamp` is `the seen time`. where it
  named a uniqueness suffix instead of a time it says what it holds: the smoke tests'
  `stamp`/`smokeTestStamp` are now `runId`, and `uploadAvatar`'s `stamp` parameter, a random uuid
  in the object key, is now `keyId`. `timestamp` is a different word and keeps it
- a bare `message` for a chat message (now `chatMessage`), with every compound taking the
  qualifier: `isCarlMessage`, `isOwnMessage`, `onReplyMessage`, `onSendMessage`,
  `handleSendMessage`, `handleReplyMessage`, `scrollToMessage`, `toChangedMentionMessage`,
  `isMessageThread`, `messageBox`/`messageBoxRef`, `carlMessage`, `promptMessage`,
  `chatWindowMessages` (now `windowChatMessages`), and `VIRTUALIZE_FROM_MESSAGES`.
  `repliedMessage` held the whole list instead of a replied message and is now
  `currentChatMessages`. the database keeps every column name, so code writing one maps
  explicitly, as in `{ messageId: chatMessageId }`, and the SSE event name, the route paths,
  and the UI's own "Delete message" copy all keep the bare word. an Error's `.message`,
  `MessageEvent`, `EmailMessage`, and `toModelMessages` are other things entirely
- a bare `turn` for a chat turn (now `chatTurn`): `isCarlTurn` and `HistoryTurn`, the latter
  now `ChatHistoryTurn`. `Turnstile`, `ReturnType`, and "turns X into Y" keep the letters
- `ensureUsername` (now `saveDefaultUsername`, beside `saveDefaultUserTeam` at the one call
  site). `saveUsername` is the account-settings rename and stays a different function
- names that said nothing: `ChatRoomState.send` (now `postChatMessage`, matching
  `postChatRoomMessage`), `useChatRoom.refresh` (now `reloadChatMessages`),
  `TopicFeedProvider.reload` (now `reloadTopicFeed`), and `loadUserAccess`'s local `access`
  (now `userAccess`). `useTopicChat.send` asks a question and keeps its name
- `assertPublicHost` (folded into `resolvePublicAddress` in `worker/publicFetch.ts` when the fetch
  path went fail-closed; the check-only wrapper had no callers left)
- `LINK_INVITE_MAX_USES` (now the per-plan `linkInviteMaxUses` in `shared/plans.ts`)
- `inviteAcceptPayload`/`InviteAcceptPayload` (removed: accepting an invite takes a session and
  no body, since the bot check moved out of the acceptance route)
- `SignOutDialog.tsx` (removed: sign-out is one click through `session/signOut.ts`), and with it
  the `primitives/alert-dialog.tsx` shadcn primitive and its `@radix-ui/react-alert-dialog`
  dependency; `primitives/card.tsx` is the same removed-unused case
- the `integrations` table and `sources.integration_id` (dropped unused by migration 0081; the
  domain-model skill keeps Integration as a planned concept with no table)
- `worker/scrape.ts` as the home of the public-fetch guard (`toFetchableUrl`, `isInternalAddress`,
  `fetchPublicUrl`, `readLimitedBody` are now `worker/publicFetch.ts`; scrape keeps the content
  and caption work)
- `useChatRoomStream.ts`'s own `toReconnectDelayMs` with its `RECONNECT_*` constants and
  `useChatRoomStream.test.ts` (merged into the `noteProvider.ts` copy and its tests)
- `reviewTopicInvites` and `InviteeReview` (now `checkTopicInvitees` and `InviteeCheck`; review is the
  scan pipeline's own stage name, so the invite path says check instead)
- `tabular` in every form (now `table`): `isTabularAttachmentType`, `toTabularProjection`,
  `TABULAR_SCREEN_TIMEOUT_MS`, the `LLM_GUARD_TABULAR_TIMEOUT_MS` env var, and the
  `add-tabular-attachments` change with its `tabular-attachments` capability
- every `refus*` spelling (now `reject*` throughout, extending the earlier `refused` rename to the
  whole word family): `InviteRefusal`, `toInviteRefusal`, `UserInviteRefusal`, `isInviteRefused`,
  `refusalReason`, `MODEL_CHAT_TURN_FAILED_REFUSAL`, `SPENT_BUDGET_REFUSAL`, `postModelRefusal`,
  `toChatRefusal`, `toTokenRefusal`, the `"attachmentRefused"` and `"inviteeRefused"` statuses, and
  `ui/src/pages/inviteRefusals.ts` (now `inviteRejections.ts`). the "refuses to <verb>" idiom is gone
  too: it reads "will not <verb>" now, since "rejects to" is not english
- closing an invite link, removed whole in `remove-unnecessary-guards`: the `revoked` rejection
  reason, the `revoked_at` column dropped by migration 0084, and every `revok*` spelling. expiry
  and the use limit are the two ways a link ends now

- the review pipeline's stage names, each renamed to say which test a Resource passed. the gate
  tests relevance, so `SurvivingResource` is `RelevantResource` and `survivor`/`survivors` are
  `relevantResource`/`relevantResources`; the second stage dedupes, so `admitResource`/`admitResources`
  are `dedupeResource`/`dedupeResources`, the `AdmittedResources` type is `DedupeKeys`, and
  `hasAdmittedNearDuplicate` is `hasNearDuplicateKey`. its output is what the Scan pays to score, so
  `admittedResources`/`admittedResourceIds` are `resourcesToScore`/`resourceIdsToScore` and the
  `admittedCount` span attribute is `toScoreCount`. `allowResource` was rejected for colliding with
  `isAllowed`, and `screenResource` for colliding with llm-guard's screening
- `loadUnscoredResources`/`unscoredResources` (now `loadResourcesToReview`/`resourcesToReview`; the
  selector returns already-scored Findings whose context changed, so "unscored" named only some of them)
- `maxResults` and `maxResultsOptions` (now `maxTopicFindings` and `maxTopicFindingsOptions`, since what a scan keeps are
  Findings). the `max_results` column and its `topics_max_results_allowed` check keep their names, mapped in
  `db/schema/topics.ts`, so no migration moved
- `api/mcp/caller.ts` (now `api/mcp/toolCaller.ts`), and with it `Caller`, `resolveCaller`, the `mcpCaller` context
  variable, `RateLimitCaller`, `toRateLimitCaller`, and `callerRateLimiter` (now `ToolCaller`, `resolveToolCaller`,
  `toolCaller`, `RateLimitToolCaller`, `toRateLimitToolCaller`, and `toolCallerRateLimiter`). the plain word for
  whoever calls a function keeps its comments
- `finishScan`'s `ingested`/`reviewed` parameters (now `ingestResult`/`reviewResult`, which every
  call site already used). they hold stage results, so neither is a Resource

- `topic/TopicMentionBadge.tsx` (now `common/UpdateCountBadge.tsx`, since one summed badge shows chat mentions, note
  changes, and topic invitations alike; the page-name badge it exported is `PageUpdateCountBadge`)
- `common/CountPill.tsx` (now `common/CountBadge.tsx`; a badge is what every caller called it)
- `toRecencyOrdered` (now `toRelevanceThenRecencyOrder`; it orders by similarity band first and recency second,
  so the old name said only the tiebreak)
- `ui/src/components/chat/ChatMarkdown.test.ts` (now `ChatMarkdown.test.tsx`; its render cases need JSX)
- `CHAT_STREAM_FAILED_TEXT` and the marker line it belonged to. a chat reply stream is newline-delimited json
  now, one `ChatReplyLine` per line, so a failure is the `failed` line and text Carl writes can never pass for one
- `api/litellm.ts` (now `worker/litellm.ts`), `effectiveBudgetCents` (now `userBudgetCents` in `shared/plans.ts`
  with `UserAccess`), `isAdminRole` (now in `shared/enums.ts`; the gate re-exports all three), the admin row's
  `effectiveBudgetCents` field (now `budgetCents`), and `startOfUtcMonth` (now in `db/quotas.ts`, re-exported from
  `api/topic/quotas.ts`)

- `api/pages.ts` and `pagesRoute` (now `api/documents.ts` and `documentsRoute`), `UI_BUNDLE_ROOT` (now
  `UI_CLIENT_ROOT`), and the shell routes with `toShellWithHeadTags`, `toFindingListHtml`, and `SPA_PAGE_TITLES`
  (now each route's `head()` under `ui/src/routes/`, and `pageHeadRoute` in `api/share/pageHead.ts`)
- `ui/index.html`, `ui/src/App.tsx`, `ui/src/main.tsx`, and `react-router-dom` (now the route files under
  `ui/src/routes/`, `ui/src/router.tsx`, and `ui/src/client.tsx`)
- `renderOnTop` (now `BodyPortal` in `ui/src/components/chat/ChatPanelWidget.tsx`)
- `useRememberedSignedIn` and the `signed-in` localStorage key (now `useIsSignedInBeforeSession` in
  `ui/src/hooks/useIsSignedInBeforeSession.ts`)
- `publicTopicRows` (now `loadPublicTopics` in `api/seo.ts`), `toTopicDescription` in `api/share/preview.ts` (now in
  `api/seo.ts`), and `MAX_POPULAR_TOPICS` (now `TOPICS_PER_PAGE` in `ui/src/components/topic/TopicSection.tsx`)
- `outsider` in every form (now `non-member` for a user who is not on the team, as in the smoke tests'
  `nonMemberId`. the topic tools smoke's user with no tie to the topic is now `otherUserId`)
- `ChatRoomState.rejectionReason` and `clearRejectionReason` (now `rejection` and `clearRejection`, a
  `ChatRoomRejection` kind that `ChatRoomRejectionNotice` in `ui/src/components/chat/ChatRoomPanel.tsx` renders)
- `/topics/<id>` as a topic's canonical url (now `/topics/<id>/<slug>`, from `toTopicPath` in `shared/seo.ts`)
- `countScanQueuePollers` (now `describeScanQueue` in `worker/temporalClient.ts`) and `reportUnpolledScanQueue`
  (now `reportScanQueue` in `worker/schedule.ts`)
- `toReportedPath` and its route shape tables in `ui/src/lib/visitAnalytics.ts` (now `shared/reportedPath.ts`)
- `deleteAttachment` and `deleteResourceContent` (now `deleteStoredObject` and `deleteStoredObjects` in
  `worker/store.ts`, the one delete path, beside `recordPendingObjectDeletions`), `deleteStoredChatAttachments`
  (now `loadChatAttachmentObjectKeys` in `api/chat/attachments.ts`), and `deleteTopicPodcastEpisodeAudio` and
  `deletePodcastEpisodeAudio` (now `loadTopicPodcastEpisodeAudioKeys` and `toPodcastEpisodeAudioKeys` in
  `worker/podcast/removePodcastEpisode.ts`)
- `readQueryCount` (now `readRequestCounts` in `db/queryTracing.ts`), and `topicSectionIdCache` with its
  `loadedAt` (now the `topic-section-ids` Redis key in `api/topic/feeds.ts`)
- the `@opentelemetry/sdk-node` dependency and its `NodeSDK` in `worker/telemetry.ts` (now a `NodeTracerProvider`
  from `@opentelemetry/sdk-trace-node`)
- `loadUserAccess` in `api/authorization.ts` (now the one in `db/quotas.ts`, which `api/authorization.ts` re-exports)
- `useAvatarVersion` and `refreshAvatars` in `ui/src/hooks/useAvatarVersion.ts` (removed: each payload's
  `avatarVersion`, from `toAvatarVersion` in `shared/avatars.ts`)
- a team's `hasAvatar` and a chat room's `teamHasAvatar` (now `avatarVersion` and `teamAvatarVersion`)
- `toClientAddress` in `api/rateLimit.ts` (now `resolveClientAddress` in `api/trustedProxies.ts`)
- `reportForwardedChain` in `api/auth.ts` (now `checkTrustedProxies`), and "the forwarded chain" in comments (now the
  x-forwarded-for header)
- `api/chat/turns.ts` (now `api/chat/privateChat.ts`) and its `chatRoute` (now `privateChatRoute`). its `ChatPage`,
  `saveChatTurn`, `toChatTurnRow`, `recordChatRoomTurn`, `loadChatTurns`, and `clearChatTurns` (now
  `api/chat/chatTurns.ts`), `writeReplyStream` (now `api/chat/replyStream.ts`), and `api/chat/turns.test.ts` (now
  `chatTurns.test.ts` and `replyStream.test.ts`)
- `ledger` and the `chat ledger` in comments (now a `chat turn row`, or a `spend row` where the point is what it bills)
- `DATABASE_URL_DIRECT` and `toDirectConnectionString` in `api/note/noteStream.ts` (removed: the chat and note
  fan-out is Redis pub/sub through `publishToChannel` and `subscribeToChannel` in `db/redis.ts`), and with them
  the brokers' own `Client`, `listener`, `listenRetryMs`, and `NOTIFY_TOOL_CALLS_MAX_BYTES`
- `toExclusiveTask` in `worker/schedule.ts` (now `runWithJobLease` in `db/jobLease.ts`), `isTopicScheduled`, and
  `loadScheduledTopics` with its JS filter (now `toScheduledTopicFilter` in `worker/schedule.ts`), and the reset
  inside the sweep (now `worker/resetMonthlyBudgets.ts` and `bun run reset:monthly-budgets`)
- `MAX_CONCURRENT_SCAN_ACTIVITIES` in `worker/temporal.ts` (now `SCAN_CONCURRENCY`, read from the setting of that name)
- `runWithConcurrency` in `worker/review/score.ts` (now `worker/concurrency.ts`)
- `flagCounts` in `api/flagContent.ts` and `suggestionCountsByUserId` with `dayStartTime` in `db/quotas.ts`
  (removed: both count through `incrementRateLimitWindow` in `db/redis.ts`), and `hono-rate-limiter`'s memory store in
  `api/rateLimit.ts` (now `toolCallerRateLimitStore` over the same counter)
- `RATE_WINDOW_MS` in `api/rateLimit.ts`, `FLAG_WINDOW_MS` in `api/flagContent.ts`, and
  `CREDENTIAL_RATE_WINDOW_SECONDS`
  in `api/auth.ts` (now `RATE_LIMIT_WINDOW_MS`, `REPORT_RATE_LIMIT_WINDOW_MS`, and
  `CREDENTIAL_RATE_LIMIT_WINDOW_SECONDS`)
- `sendTopicScanEmail` in `worker/notify.ts` (now `planTopicScanEmail` and `sendTopicScanEmailBatch`),
  `sendManualScanEmail` (now `sendScanReport`), and `finishScan`'s `trigger` argument (now `sendScanEmailWorkflow`
  in `worker/workflows/sendScanEmail.ts`)
- `digest` for the scheduled Scan's email (now `topic scan email` in code and docs, and brew report in customer
  copy): `planScanDigest`, `sendScanDigestBatch`, `SendScanDigestBatchOptions`, `loadDigestSubscribers`,
  `toDigestSubscriberIdsQuery`, and `toDigestSubscriptionFilter` (now `planTopicScanEmail`,
  `sendTopicScanEmailBatch`, `SendTopicScanEmailBatchOptions`, `loadTopicScanEmailSubscribers`,
  `toTopicScanEmailSubscriberIdsQuery`, and `toTopicScanEmailSubscriptionFilter`). A hash digest (`toHmacDigest`)
  and the `email_digest_toggled` analytics event keep the word
- `NoteCommentComposerProps` in `core/components/NoteComments.tsx` (now `TextComposerElementProps` in
  `core/components/TextComposer.tsx`)
- `worker/temporal-client.ts` and the kebab-case files in `worker/workflows/`: `run-topic-scan.ts`,
  `run-topic-scan-activities.ts`, `process-attachment.ts`, `process-attachment-activities.ts`, `screen-source.ts`,
  `screen-source-activities.ts`, and `stage-timeouts.ts` (now `worker/temporalClient.ts`, `runTopicScan.ts`,
  `runTopicScanActivities.ts`, `processAttachment.ts`, `processAttachmentActivities.ts`, `screenSource.ts`,
  `screenSourceActivities.ts`, and `stageTimeouts.ts`)
- `monthlySpendDollars` in `api/authorization.ts` (then `db/quotas.ts`, now `db/recordedSpend.ts`, re-exported by
  `api/authorization.ts`), and
  `updateTopicFieldsPayload.shape` as a tool's input (now `toUpdateTopicFieldsShape()` in `api/tool/topicTools.ts`)
- `isUniqueViolation` in `api/usernames.ts` (now in `db/index.ts`)
- `loadUserLiteLLMKey` (now `loadOrProvisionUserLiteLLMKey` in `worker/litellm.ts`), and `ToolCaller`'s
  `litellmApiKey` in `api/mcp/toolCaller.ts` (removed)
- `TopicSectionPagination` and `toPageLinkClass` in `TopicSection.tsx` (now `Pagination` and `toPageControlClass`
  in `ui/src/components/common/Pagination.tsx`), `MAX_HISTORY_SCANS` (now `SCANS_PER_PAGE`) and
  `EXPANDED_HISTORY_CLASS` (removed) in `TopicScanHistory.tsx`, `RateTopicFindingButton` in `TopicResource.tsx` (now
  `RatingThumbs` in `ui/src/components/common/RatingThumbs.tsx`), `THEME_SCRIPT` (now
  `FIRST_PAINT_SCRIPT` in `ui/src/routes/__root.tsx`), `SCHEME_PREFIXES` (now `URI_SCHEME_PREFIXES` in
  `AnchorLink.tsx`), `CARD_SKELETONS` in `TopicSkeleton.tsx` (removed), and `toHost` in `worker/suggest.ts` (now
  `toHostWithoutWww` in `shared/seo.ts`)
- `CardNode` in `api/share/previewImage.ts` (now `CardElement`), with every share card's `*Node` locals (now `*Element`)
- `scripts/eval-pipeline.ts`, `scripts/eval-pipeline.smoke.ts`, and `scripts/eval-pipeline.test.ts` (now
  `reviewPipelineEval.ts`, `reviewPipelineEval.smoke.ts`, and `reviewPipelineEval.test.ts`, in
  `evals/review-pipeline/`), the bare `bun run eval` script (now
  `bun run eval:review-pipeline`), and fixtures at `evals/<topicId>.json` (now
  `evals/review-pipeline/<topicId>.json`)
- `isFollowTopicInMenu` and `toActionLayout` in `ui/src/components/topic/TopicActions.tsx` (now
  `toTopicActionLayout`),
  `HeldTeamMenu` in `TeamUpButton.tsx` (now `AddTopicToTeamButton` and `AddTopicToTeamOptionList` over
  `useAddTopicToTeam`), and `TeamActionRow` (now `TeamActionOption` in `ui/src/components/team/TeamMenuOptions.tsx`)
- `isTeamUpInRow`, `isTeamUpCallToAction`, and the `joinButton` prop in `TopicActions.tsx` (now
  `isAddTopicToTeamOnLeft`,
  `isNewTopicCallToAction`, and `renderJoinButton`)
- `ui/src/components/team/TeamUpButton.tsx`, `TeamUpButton`, and `isTeamUpShown` (now `AddTopicToTeamButton.tsx`,
  `AddTopicToTeamButton`, and `isAddTopicToTeamShown`), and `TeamOption` and `NewTeamOption` in it (now in
  `ui/src/components/team/TeamMenuOptions.tsx`)
- `ProfileTeamUpButton` and `RemoveTeamMemberButton` in `ui/src/pages/ProfilePage.tsx` (now `InviteUserToTeamButton` in
  `ui/src/components/team/InviteUserToTeamButton.tsx`), and the page's `handleTeamUp`, `onTeamUp`, `handleOpenTeamUpMenu`,
  and `isTeamingUp` (now `handleInviteUserToTeam`, `onInviteUserToTeam`, `handleOpenNewTeamModal`, and `isNewTeamModalOpen`)
- `TeamUpMenuOption` and `loadTeamUpMenu` in `api/team/helpers.ts`, `TeamMenuOption` and `fetchTeamOptions` in
  `ui/src/clients/profileClient.ts`, and the `/profiles/:userId/team-up` route (now `ProfileTeamStatus` in
  `shared/contracts/profiles.ts`, `loadProfileTeamStatuses`, `fetchProfileTeamStatuses`, and
  `/profiles/:userId/team-statuses`)
- `gradeLinksToFindings` and `toParagraphs` in `evals/topic-chat/topicChatEval.ts` (now `toStrayLinkUrl` and
  `toProseParagraphs` in `evals/evalReplies.ts`), and `readablePercent` in `sourceSuggestionsEval.ts` (now
  `toPercentLabel` in `evals/evalLabels.ts`)
- each eval's rubric constants in `evals/<name>/<name>Eval.ts` (now in `evals/<name>/<name>Rubrics.ts`)
- `MAX_QUERIES` in `worker/ingest/search.ts` (now `MAX_SEARCH_QUERIES`)
- `isLikedOrBookmarked` and `likedOrBookmarkedFindingRows` in `worker/podcast/planPodcastEpisode.ts` (now
  `hasScoreBonus` and `scoreBonusFindingRows`)
- `audioUrl` in `PageHead` and the `og:audio` tags in `ui/src/lib/pageHead.ts` (removed)
- `finalizeTableAttachment` and the `tableContext` field in `worker/workflows/processAttachmentActivities.ts` (now
  `finalizeVerbatimAttachment` and `verbatimContext`), and `TABLE_SCREEN_TIMEOUT_MS` (now
  `VERBATIM_SCREEN_TIMEOUT_MS`)
- the `LLM_GUARD_TABLE_TIMEOUT_MS` and `MAX_ATTACHMENT_CONTEXT_CHARS` environment variables (now the
  `VERBATIM_SCREEN_TIMEOUT_MS` constant and the `MAX_ATTACHMENT_CONTEXT_CHARS` constant in
  `shared/contracts/topics.ts`)
- `TopicResource`'s `podcastEpisodeChapterPill` and `isChapterPlaying` props (now `latestPodcastEpisode`), and the
  `TopicFindingRow` component in `ui/src/components/topic/TopicFindingsSection.tsx` (now `TopicFindingList`, which the
  homepage card shares). `MAX_RESOURCES` in `Topic.tsx` (now `MAX_TOPIC_FINDINGS` in `TopicFindingsSection.tsx`)
- `TopicPodcast.latestPodcastEpisode` (now `latestPodcastEpisode` on `TopicDetails`, which `TopicFeed` and
  `TopicResponse` extend)
- the episodes card's `PodcastEpisodeRow` props `isPlayerCardPodcastEpisode`, `isPodcastEpisodePlaying`, and
  `onTogglePlayback` (now `isPlayButtonMuted` in `ui/src/components/podcast/PodcastEpisodeRow.tsx`, which reads the
  player itself), `PodcastEpisodeDetails` in `PodcastEpisodePlayerCard.tsx` (now its own file), and
  `handleTogglePlayback` in `PodcastEpisodeChaptersTable.tsx` (now `togglePodcastEpisodeChapterPlayback` in
  `ui/src/stores/podcastEpisodePlayActions.ts`)
- `PlaybackControls` in `PodcastEpisodePlayerCard.tsx` (now `SkipPlaybackButtons` and `PlaybackSpeedButton` in
  `ui/src/components/podcast/PlaybackControlButtons.tsx`), and `toChapterIndexAt`, the media session, and
  `podcastEpisodePlayerStore.test.ts` in `ui/src/stores/` (now `ui/src/lib/podcastEpisodePlayback.ts` and its test)
- `toScanFailureReason` (now `toWorkflowFailureReason` in `shared/scanFailure.ts`)
- `toTopicTableRows` in `api/topic/helpers.ts` (now `api/topic/topicTableRows.ts`), `TopicNameLink` in
  `OwnerTopicsTable.tsx` (now `ui/src/components/table/TopicNameLink.tsx`), and `loadActivity`'s `isOwnView`
  parameter (then `viewerUserId`, now `signedInUserId`, which `loadTopics` takes too)
- `stray` for a link outside an eval case's allowed urls (now `disallowed`): `strayUrl` in the scan report and topic
  chat evals (now `disallowedUrl` and `disallowedLinkUrl`), and `strayToolCall` (now `unexpectedToolCall`)
- `canRenderPodcastEpisode` in `db/quotas.ts` and on the topic podcast payload (now `hasFullPodcastEpisodes`), and
  the `podcastEpisode:render` capability (now `podcastEpisode:full`)
- `MAX_PODCAST_EPISODE_MINUTES` in `worker/podcast/podcastEpisodeScript.ts` (now `FULL_PODCAST_EPISODE_MINUTES` in
  `shared/podcastEpisodes.ts`), `MAX_PODCAST_EPISODE_FINDINGS` (now `FULL_PODCAST_EPISODE_FINDINGS`), and
  `PODCAST_EPISODE_BUDGET_SHARE` in `db/quotas.ts` (now each plan's `podcastEpisodeBudgetShare` in `shared/plans.ts`)
- the settings tool's `podcastPlan` result, its 402 response, and the ui client's `planRejected` (removed)
- `DbTransaction` in `api/team/members.ts`, `ChatRoomTransaction` in `api/chat/roomTurns.ts`, `Transaction` in
  `api/topic/promptVersions.ts`, and the local `DbHandle` aliases (now `DbTransaction` and `DbHandle` in
  `db/index.ts`)
- `podcastEpisodeOutlinePayload`, `PodcastEpisodeOutline`, and `toCheckedPodcastEpisodeOutline` in
  `worker/podcast/podcastEpisodeScript.ts`, with their tests in `podcastEpisodeScript.test.ts` (now
  `worker/podcast/podcastEpisodeOutline.ts` and `podcastEpisodeOutline.test.ts`)
- `rendering` for a podcast episode in progress (now `recording`): the `episode_status` value,
  `renderPodcastEpisode.ts` and `renderPodcastEpisodeActivities.ts` in `worker/workflows/` (now
  `recordPodcastEpisode.ts` and `recordPodcastEpisodeActivities.ts`), `renderPodcastEpisodeWorkflow`,
  `renderPodcastEpisodeChapter`, `renderSpeech`, `toRenderedPodcastEpisodeScript`, `RenderedChapter`,
  `tracePodcastEpisodeRender`, `isPodcastEpisodeRenderingConfigured`, `isPodcastEpisodeReadyToRender`, the
  `episode-renders` task queue, the `episode-render` Langfuse trace, and `PODCAST_RENDER_CONCURRENCY`. the scan
  workflow's `episode-render-workflow` patch id keeps its string, since every scan workflow's history stores it. a
  feed's rendered XML, a cover image, an email, and a component still render
- the `/topics` page of 2026-10: `ui/src/pages/PublicTopicsPage.tsx`, the
  `GET /api/public-topics` route, and `fetchPublicTopics` in `ui/src/clients/topicClient.ts` (removed: the
  homepage's paged sections, the sitemap, and llms.txt lead a crawler to every public topic, and
  `loadPublicTopics` stays for them)
- the `/topics` page returned on 2026-11-08 as `apps/web/src/pages/TopicsPage.tsx` at `topics.index.tsx`, over
  `GET /api/home`, so that entry names only what stays gone
- `apps/web/src/components/topic/TopicRankDialog.tsx` (now `FeatureRankDialog.tsx` in `apps/web/src/components/common/`),
  and `apps/web/.storybook/fixtures/updates.ts` (removed; the stories read `packages/core/lib/updatesStories.ts`)
- `AnalyticsEvent` (now `UserAnalyticsEvent` beside `BotAnalyticsEvent` and `VisitAnalyticsEvent` in
  `shared/analytics.ts`), and the `topic_edited` events the add-source and remove-source Topic Tools emitted (now
  `source_added` and `source_removed`, which the topic form emits too). `usePagination` returns
  `{ pageRows, renderedRows, pagination }` instead of the state spread beside `pageRows`
- `resourceHandlers`, `topicHandlers`, and the `handlers` prop of `TopicFindingsSection` (now `topicFeedHandlers`,
  the name of their `TopicFeedHandlers` type, in every component that passes them), and `stopResult` (now
  `stopManualScanResult`)
- `db/schema.ts` (now one file per domain under `db/schema/`: `users.ts`, `topics.ts`, `scans.ts`, `teams.ts`,
  `invites.ts`, `chat.ts`, `notes.ts`, `podcast.ts`, `billing.ts`, `releases.ts`, `storage.ts`, and `columns.ts` for
  the pgEnums and column helpers), with `db/index.ts` spreading them into the one `schema` object
- the `*Payload` zod schemas and the types inferred from them in `shared/contracts.ts`, with `EMPTY_TOPIC_DRAFT`
  and `topicSettingsShape` (now `shared/payloads.ts`; the `shared/contracts/` modules keep the response shapes and
  the constants)
- the long-file splits of 2026-10-10, each moved whole: `deleteTopic` and `loadTopicObjectKeys` from
  `api/topic/topics.ts` (now `api/topic/deleteTopic.ts`) and `topicsRoute` from it (now `api/topic/topicsRoute.ts`);
  `loadTopicFeedData` and the `loadFeed*Rows` reads from `api/topic/feeds.ts` (now `api/topic/feedData.ts`);
  `loadChatRoom` from `api/chat/room.ts` (now `api/chat/roomAccess.ts`) and `clearChatRoom`,
  `deleteChatRoomMessage`, `deleteChatRoomAttachment`, `downloadChatRoomAttachment`, and
  `canDeleteChatRoomMessage` from it (now `api/chat/roomDeletes.ts`); `loadKeptTopicAttachments`,
  `loadTopicChatTurnAttachments`, `toAttachmentsByChatTurnId`, `loadDownloadableChatAttachment`, and
  `streamVideoAttachment` from `api/chat/attachments.ts` (now `api/chat/chatAttachmentReads.ts`); `deleteTeam` and
  `updateTeamLeader` from `api/team/teams.ts` (now `api/team/deleteTeam.ts`); `searchTeams`, `toTeamSearchQuery`,
  and `escapeLikePattern` from `api/team/helpers.ts` (now `api/team/search.ts`); `extractText`,
  `toCanonicalContentType`, `isImageAttachmentType`, `isTableFileType`, `AttachmentValidationError`, `toTableText`,
  and `toClippedTableText` from `worker/attach.ts` (now `worker/attachText.ts`, `worker/attachContentType.ts`, and
  `worker/attachTable.ts`); `failStaleScans`, `toStaleScanFilter`, and `staleScanWindowMs` from
  `worker/schedule.ts` (now `worker/staleScans.ts`); `retrieveDocsBlock` and `toDocsBlock` from
  `worker/chat/retrieve.ts` (now `worker/chat/retrieveDocs.ts`) and `retrieveTeamChatContext` from it (now
  `worker/chat/retrieveTeam.ts`); `REDIS_CLIENT_OPTIONS` and `RedisConnectionClient` from `db/redis.ts` (now
  `db/redisConnection.ts`); the fake Redis server from `db/redis.test.ts` (now `db/redisFakeServer.ts`);
  `teamsRoute` from `api/team/teams.ts` (now `api/team/teamsRoute.ts`); `loadTeamPage` from `api/team/helpers.ts`
  (now `api/team/teamPage.ts`) and `loadTeamsPage` from it (now `api/team/teamsPage.ts`); `createTopic`,
  `updateTopic`, and `notifyIndexNowOfTopicChange` from `api/topic/topics.ts` (now `api/topic/createTopic.ts` and
  `api/topic/updateTopic.ts`);
  `chatRoomRoute`, `toBeforeChatMessageId`, and `toChatMessagePage` from `api/chat/room.ts` (now
  `api/chat/roomRoute.ts`)
- the long-file splits of 2026-10-11, each moved whole: `addTopicSource`, `removeTopicSource`,
  `toTopicSourceCostDelta`, and `toTopicSourceLabel` from `api/tool/topicTools.ts` (now
  `api/tool/topicSourceTools.ts`) and `createTopicFromDraft` and `suggestTopicDraftSources` from it (now
  `api/tool/topicDraftTools.ts`); `toNewTopicChatTools`, `toSuggestTopicSourcesTool`, `toCreateTopicText`, and
  `TEAM_MISSING_TEXT` from `api/tool/chatTools.ts` (now `api/tool/newTopicChatTools.ts`); `isTakingDailySlot`,
  `startFirstScan`, and `toNewSourceRow` from `api/topic/helpers.ts` (now `api/topic/saveHelpers.ts`),
  `loadTeamTopicOptions` from it (now `api/topic/teamTopicOptions.ts`), and `loadTopicAccessAndFindings` from it (now
  `api/topic/accessibleFindings.ts`); `setRating`, `setBookmarked`, `setConsumed`, and `recordView` from
  `api/topic/findings.ts` (now `api/topic/findingFeedback.ts`); `toJsonLdTag`, `toCreativeWorkLd`, and
  `toFindingListLd` from `api/seo.ts` (now `api/jsonLd.ts`); `authorizeChatTurn`, `authorizeTeamChatTurn`, and
  `authorizeNewTopicChatTurn` from `api/chat/privateChat.ts` (now `api/chat/chatTurnAuthorization.ts`) and
  `streamChatTurn` from it (now `api/chat/chatTurnStream.ts`); `toTopicFilter` from `api/chat/roomTurns.ts` (now
  `api/chat/roomAccess.ts`) and `toModelRoomQuestion` from it (now `api/chat/roomQuestion.ts`); `listTopics` from
  `api/mcp/results.ts` (now `api/mcp/topicResults.ts`); `acceptInviteToken`, `acceptTopicInvite`, `acceptTeamInvite`,
  and `toInviteProperties` from `api/invite/invites.ts` (now `api/invite/inviteAcceptance.ts`); `loadAdminUsers`,
  `loadAdminTeams`, `loadAdminTotals`, and `computeContributionCents` from `api/admin.ts` (now
  `api/adminConsole.ts`); `loadTopics`, `toActivityTopics`, and `toCents` from `api/activity.ts` (now
  `api/activityTopics.ts`); `mergeNoteYdoc`, `toNoteSnapshot`, `emptyNoteYdoc`, `toNoteHtml`, and `sanitizeNoteHtml`
  from `api/note/notes.ts` (now `api/note/noteYdoc.ts`) and `loadNotesPayload` and `createNote` from it (now
  `api/note/notePayloads.ts`); `sendResetPasswordEmail`, `sendChangeEmailConfirmationEmail`, and
  `sendVerificationEmail` from `api/auth.ts` (now `api/authEmails.ts`), `signGateToken`, `verifyTurnstileToken`,
  `verifyGateToken`, and `GATE_COOKIE_NAME` from it (now `api/signupGate.ts`), and `checkTrustedProxies` and
  `toTrustedProxiesWarning` from it (now `api/trustedProxies.ts`); `loadAccessiblePodcastEpisode`,
  `loadPublishedPodcastEpisode`, and `loadPublishedPodcastEpisodeRows` from `api/podcast/helpers.ts` (now
  `api/podcast/podcastEpisodeRows.ts`); `useNewTopicDraft`, `useChatConversationLoad`, and `useLinkPreviewRefresh`
  from `ui/src/components/chat/useTopicChat.ts` (now their own files beside it) and `ChatTurn` from
  `ui/src/components/chat/ChatMessages.tsx` (now `ui/src/components/chat/chatTurns.ts`); `toChatMentionSuggestions`
  from `ui/src/components/chat/ChatRoomComposer.tsx` (now `MentionSuggestionList.tsx`) and
  `toChangedMentionChatMessage` from it (now `ReplyToDropdown.tsx`); `toTimeAgoLabel`, `ChatVideo`, `CopyButton`, and
  `ModelThinkingBubble` from `ChatMessages.tsx` (now `ChatMessageParts.tsx`) and `ChatMessageAuthor` from it (now
  `ChatTurnBlock.tsx`); the smoke sections and fixtures of `invites.smoke.ts`, `teams.smoke.ts`, `room.smoke.ts`,
  `mcp.smoke.ts`, `topicTools.smoke.ts`, and `podcastEpisodes.smoke.ts` (now `*SmokeSections.ts` and
  `*SmokeFixtures.ts` beside each); and the test renames `api/invite/invites.test.ts` (now
  `inviteAcceptance.test.ts`), `api/note/notes.test.ts` (now `noteYdoc.test.ts`), `api/topic/helpers.test.ts` (now
  `saveHelpers.test.ts`), and `ui/src/components/chat/ChatRoomComposer.test.ts` (now `MentionSuggestionList.test.ts`
  and `ReplyToDropdown.test.ts`); `ChatHistoryTurn`, `ChatTurnInput`, `toModelMessages`, `toConsentStep`,
  `isTopicEditProposed`, and `isConsent` from `worker/chat/index.ts` (now `worker/chat/chatMessages.ts`, with
  `ChatHistoryTurn` now in `shared/payloads.ts`) and `buildTopicChatPrompt`, `buildNewTopicChatPrompt`,
  `buildTeamChatPrompt`, and `toEditTopicBlock` from it (now `worker/chat/chatPrompts.ts`); `dedupeResources`,
  `DedupeKeys`, `hasNearDuplicateKey`, `toContentHash`, `normalizeText`, and `isNearDuplicate` from
  `worker/review/filter.ts` (now `worker/review/dedupe.ts`); `isSnippetComplete`, `toPageTitleField`, and
  `toFetchedContentFields` from `worker/review/score.ts` (now `worker/review/fetch.ts`); the email props builders of
  `worker/notify.ts` (now `worker/scanEmailContent.ts`); and the test splits `worker/chat/index.test.ts` (now beside
  `chatPrompts.test.ts` and `chatMessages.test.ts`), `worker/schedule.test.ts` (now beside `staleScans.test.ts` and
  `scanQueue.test.ts`), `worker/litellm.test.ts` (now beside `resetMonthlyBudgets.test.ts` over
  `litellmTestFixtures.ts`), and `worker/review/filter.test.ts` and `score.test.ts` (now beside `dedupe.test.ts` and
  `fetch.test.ts`); the topic payloads (`topicDraftPayload`, `TopicDraft`, `EMPTY_TOPIC_DRAFT`, `createTopicPayload`,
  `updateTopicPayload`, `updateTopicFieldsPayload`, `proposeTopicEditPayload`, `addTopicSourcePayload`,
  `suggestSourcesPayload`, and their siblings) from `shared/payloads.ts` (now `shared/topicPayloads.ts`); and
  `ChatRoomMessageBubble` from `ui/src/components/chat/ChatRoomMessages.tsx` (now `ChatRoomMessageBubble.tsx`)
- `SERVER_RENDERED_PREFIXES` in `ui/src/components/common/AnchorLink.tsx` (now `SERVER_PATH_PREFIXES`, with `/api`
  among them), and the bare `<a>` for an `/api` download or image link with its "plain anchor" comment (now
  `AnchorLink`, which renders a server path as a plain anchor and passes `download`, `target`, and `rel` through)
- `LatestPodcastEpisodePlayButton` in `ui/src/components/podcast/LatestPodcastEpisodePlayButton.tsx` (now
  `PodcastEpisodePlayButton` in `PodcastEpisodePlayButton.tsx`), the chapters table's own `CHAPTER_COLUMN_CLASS`
  (now `TABLE_WIDE_FIRST_COLUMN_CLASS` in `ui/src/lib/styleClasses.ts`), the exported `EMBED_QUERY_INSTRUCTION` in
  `worker/chat/retrieveDocs.ts` (now private behind `embedRetrievalQuery`), and the `restoreEnv` copies in
  `worker/litellmTestFixtures.ts` and `worker/email.test.ts` (now `saveEnvSettings` in `shared/savedEnvSettings.ts`),
  and `loadLatestPodcastEpisodes`, `loadPodcastEpisode`, and `toPodcastEpisode` in `api/podcast/helpers.ts` with
  their test `helpers.test.ts` (now `api/podcast/podcastEpisodeShapes.ts` and `podcastEpisodeShapes.test.ts`, beside
  `loadLatestPodcastEpisodeSummaries`, which the topic tables read), and `isPublicAndShown` in
  `api/topic/permissions.ts` (now in `db/index.ts` beside `isFindingShown` and `hasEnoughFindingsToList`)
- `loadMoreTopics` and `MORE_TOPICS_LIMIT` in `api/topic/moreTopics.ts` with `moreTopics.test.ts`,
  `ui/src/components/topic/MoreTopicsSection.tsx`, and `TopicResponse.moreTopics` (removed; the topic page's
  Similar topics table is `RelatedTopicsSection` over `loadRelatedTopics`)
- `shared/contracts.ts` and `@shared/contracts` (now one module per domain under `shared/contracts/`, each imported
  by its own path: `chat`, `teams`, `invites`, `activity`, `profiles`, `admin`, `search`, `findings`, `podcast`,
  `podcastEpisodePage`, `topics`, `notes`, `pageHead`, `signupCta`), and `escapeLikePattern` in `api/team/search.ts`
  (now private behind `toContainsLikePattern` in `api/likePattern.ts`)
- the viral-day splits of 2026-10-11, each moved whole: `readRedisExtraGauges` from `db/redis.ts` (now
  `db/redisGauges.ts`); `incrementRateLimitWindow`, `decrementRateLimitWindow`, and `takeRateLimitSlot` from
  `db/redis.ts` (now `db/redisRateLimits.ts`); the video id, caption track, and transcript readers such as
  `toYoutubeVideoId` and `toTranscriptText` from `worker/scrape.ts` (now `worker/transcripts.ts`); `isSameShowName`,
  `toAdvertisedFeedHref`, and `isTemporaryFailure` from `worker/suggest.ts` (now `worker/suggestedSourceChecks.ts`);
  the Better Auth request hooks from `api/auth.ts` (now `api/authHooks.ts`); `scrubContent` and `scrubTransaction`
  from `shared/monitoring.ts` (now `shared/monitoringScrub.ts`, with their tests in `monitoringScrub.test.ts`);
  `avatarsRoute` from `api/avatars.ts` (now `api/avatarsRoute.ts`); `billingRoute` from `api/billing.ts` (now
  `api/billingRoute.ts`); `startUndispatchedScans` and `reportScanQueue` from `worker/schedule.ts` (now
  `worker/scanQueue.ts`); and the test splits `api/index.test.ts` (now beside `pageRender.test.ts` and
  `pageGuards.test.ts` over `indexTestFixtures.ts`) and `worker/schedule.test.ts` (now beside
  `scheduledTopicFilter.test.ts`)
- `INGEST_TOTAL_TIMEOUT_MS` and `REVIEW_TOTAL_TIMEOUT_MS` (removed: ingest and review now share
  `QUEUED_STAGE_TIMEOUT_MS` as their schedule-to-close bound, and `MAX_SCAN_DURATION_MS` derives from it),
  `toSpendLimit` (now `toDollarSetting` in `shared/envSettings.ts`, which reads any setting in dollars), and the
  local `DAY_MS` copies in `db/quotas.ts`, `worker/schedule.ts`, `worker/retryPendingObjectDeletions.test.ts`, and
  the schedule tests (now `DAY_MS` in `shared/time.ts`, beside `withTimeLimit`)
- `toInstantSetTimeout` in `db/redisFakeServer.ts` (now `toInstantReconnectSetTimeout`, which speeds and records only
  the reconnect timers, beside `toEveryTimerInstantSetTimeout` for every timer), and `clearTopicSectionIdCache` (now
  `clearSharedTopicFeedCaches`, which drops the visitors' feeds with the section ids)
- `FeedStatusError` in `worker/ingest/feed.ts` (now `FetchStatusError` in `worker/publicFetch.ts`, beside
  `isRetryableFetchFailure`), `topicOwnerModelKey` in `worker/workflows/processAttachmentActivities.ts` (now
  `loadOrProvisionTopicOwnerLiteLLMKey` in `worker/litellm.ts`), and `QUEUE_DESCRIBE_TIMEOUT_MS` in
  `worker/temporalClient.ts` (removed: the describe call runs through `withClientDeadline`)
- `toPositiveInteger` in `db/index.ts` (now `shared/envSettings.ts`), `toMonthlySpendCents` in `db/quotas.ts` (now
  `toSpendCents`, beside `loadSpendSince`), and `quietErrorReports` in `worker/litellmTestFixtures.ts` (now
  `shared/monitoringTestFixtures.ts`)
- `deleteRedisKey` in `db/redis.ts` (now `deleteRedisKeys`, which takes one or more keys and returns how many it
  deleted), `isWithinRateLimit` (removed: `countRateLimitHit` in `db/redisRateLimits.ts` counts a hit and returns
  whether it is within the limit), `isAnsweredRefusal` in `worker/ingest/index.ts` (now `isHostRejection`), and
  `isReadable` in `worker/suggest.ts` (now `isSuggestedSourceReadable` in `worker/suggestedSourceChecks.ts`)
- `PROVIDER_PHOTO_CACHE_CONTROL` in `api/avatars.ts`, and `CURRENT_IMAGE_CACHE_CONTROL` and
  `CURRENT_IMAGE_EDGE_CACHE_CONTROL` in `api/edgeCache.ts` (now `UNVERSIONED_CACHE_CONTROL`,
  `IMMUTABLE_CACHE_CONTROL`, and `FILE_EDGE_CACHE_CONTROL` in `api/edgeCache.ts`)
- `docs/src/rehypeTopicTutorialVideo.ts` and `rehypeTopicTutorialVideo`, set through `markdown.rehypePlugins` (now
  `docs/src/topicTutorialVideoPlugin.ts` and `topicTutorialVideoPlugin`, a hast plugin on `satteri()`)
- `ui/src/components/topic/TopicTutorialVideoCard.tsx` with `TopicTutorialVideoCard`, `TopicTutorialVideoPlayer`, and
  `TopicTutorialVideoTitle` (removed: the hero's `TopicTutorialVideoButton` opens the video's dialog in
  `TopicTutorialVideoDialog.tsx`, which holds its player and title)
- `isPlainClick` in `ui/src/lib/utils.ts` (now `shouldHandleLinkClick`, with `toLinkClickHandler` beside it)
- `topic-tutorial-video-thumbnail.png` in `ui/public/` and its `docs/public/` symlink (now
  `topic-tutorial-video-thumbnail.webp` in both)
- "the event loop stalled past 200 ms" as the event loop warning's message, and `EVENT_LOOP_DELAY_ALERT_MS` (now
  "the api's event loop stalled", from `EVENT_LOOP_STALL_ALERT_MS` and `EVENT_LOOP_P99_ALERT_MS` in
  `shared/runtimeGauges.ts`)
- `wordmark` for the CarlNotes cup and name (now `logo`, in comments and specs alike)
- `createTopic` as a new-topic chat tool (now `proposeNewTopic`, and `createTopicInChat` in
  `api/tool/newTopicChatTools.ts`)
- the saving tools in the private topic chat (now the preview tools, with `api/chat/chatProposals.ts` applying the
  private chat's changes)
- the saving tools in a team room, `toChatTopicTools`, `toUpdateTopicPromptTool`, `toUpdateTopicFieldsTool`,
  `toAddTopicSourceTool`, `toRemoveTopicSourceTool`, `EditTopicToolBinding`, `CONFIRMATION_RULE`,
  `worker/prompts/chat-edit-topic.md`, and the eval's `toSavingToolStandIns` (now the preview tools alone in every
  chat, with `api/chat/roomProposals.ts` applying a room preview for the member it was shown to), and
  `toConsentStep`, `isTopicEditProposed`, `isConsent`, and `CONSENT_PATTERN` (removed). the ui's
  `isTopicEditProposed` on `EditableTopicDraft` and `TopicDraftCard` is a different field and keeps its name
- `toHostVoice` and the inline cohost voice in `worker/speech.ts` (now `toSpeakerVoice(speaker)`), and `toStepsText`
  in `evals/evalReplies.ts` (now in `worker/chat/index.ts`)
- a chat turn row's kind read from which columns are null, as `isNotNull(chatTurns.roomMessageId)` (now
  `chat_turns.kind`)
- `in flight` / `in-flight` / `inFlight` (now `running` for a Scan, a task, or an activity, and `in progress` for a
  request, a post, or a render; the concurrency tests count with `runningCount`)
- the advisory lock in `db/claim.ts` (now a row in the `job_leases` table)
- `toPlainText` as a private helper in `shared/seo.ts` (now exported from `shared/spokenText.ts`, beside
  `toSpokenParts`)
- `toFailedSpeechResult` in `worker/speech.ts` (now `toModelCallFailure`, beside
  `toRetryableModelCallFailure`). `SpeechResult` stays the podcast's recording result, and a spoken answer's is
  `SpokenAnswerResult`
- the inline `Bun.spawn(["ffmpeg", ...])` in `worker/podcast/podcastEpisodeAudio.ts` and
  `api/share/podcastCover.ts` (now `runFfmpeg` in `worker/ffmpeg.ts`, which every ffmpeg run goes through)
- the talk-to-carl splits, each moved whole: `savePodcastEpisodeListen`, `isPodcastEpisodeListenDue`,
  `setIsUserSignedIn`, and `resetPodcastEpisodePlaybackStart` from `ui/src/stores/podcastEpisodePlayerStore.ts`
  (now `ui/src/stores/podcastEpisodeListenStore.ts`), and `useChatRoomLinkPreviews` from
  `ui/src/components/chat/useChatRoom.ts` (now its own file beside it, with `useChatRoomSpokenAnswer.ts`)
- each plan's `podcastEpisodeBudgetShare` in `shared/plans.ts` (now `monthlyBudgetCutoffShares`, beside
  `toMonthlyBudgetCutoffs`), `isPodcastEpisodeBudgetShareExhausted` in `db/quotas.ts` (now
  `isMonthlyBudgetCutoffPassed` in `db/monthlyBudgetCutoffs.ts`), and `SpendSection` with `BUDGET_MESSAGES` in
  `ui/src/components/account/AccountBudget.tsx` (now `SpendMeter` in `ui/src/components/account/SpendMeter.tsx`)
- the podcast player question splits, each moved whole: `toRecordingDecision`, `toRecordingLevel`, `toMeterLevel`,
  `toSilenceThreshold`, `toRecordingMimeType`, `RecordingDecision`, and the recording constants such as
  `END_OF_SPEECH_MS`, `RECORDING_LIMIT_MS`, and `METER_STEPS` from `ui/src/lib/voiceRecorder.ts` (now
  `ui/src/lib/voiceRecordingDecisions.ts`), and `voiceRecorder.test.ts` (now `voiceRecordingDecisions.test.ts`);
  `answerChatTurn`, `toChatTurnTools`, `toNewTopicChatDraft` (now `loadNewTopicChatDraft`), and
  `toPromptTopicsRemaining` from `api/chat/privateChat.ts` (now `api/chat/chatTurnAnswer.ts`); `SpokenAnswerQueue`,
  `SpokenAnswerState`, `SpokenAnswerEnd`, `toNextSpokenPartAction`, and `toChatRoomSpokenAnswerKey` from
  `ui/src/stores/spokenAnswerStore.ts` (now `ui/src/stores/spokenAnswerQueue.ts`); `togglePodcastEpisodePlayback` and
  `togglePodcastEpisodeChapterPlayback` from `ui/src/stores/podcastEpisodePlayerStore.ts` (now
  `ui/src/stores/podcastEpisodePlayActions.ts`); `toStreamedSpokenAnswer` and `StreamedSpokenAnswer` from
  `ui/src/components/chat/useTopicChat.ts` (now `ui/src/stores/streamedSpokenAnswer.ts`) and `SendChatTurnOptions`
  from it (now `ui/src/clients/chatClient.ts`); `ListenMode` and `LISTEN_WAIT_TIMEOUT_MS` from
  `ui/src/components/chat/useVoiceRecording.ts` (now `useListenMode.ts`) and `MICROPHONE_REJECTED_TOAST`,
  `NO_SPEECH_TOAST`, and `TRANSCRIPTION_FAILED_TOAST` from it (now `chatRejectionCopy.ts`, the last as
  `CHAT_FAILED_TOAST`)
- `showCarlOnMediaSession` (now `showSpeakerOnMediaSession`), `announceSpokenAnswerEnd` (removed), `toHostsBlock` in
  `worker/podcast/generatePodcastEpisodeScript.ts` (now `toPodcastEpisodeHostsBlock` in
  `worker/podcast/podcastEpisodeHosts.ts`), `ChatHistoryTurn` in `worker/chat/chatMessages.ts` and the ui's copy in
  `ui/src/components/chat/chatHistoryTurns.ts` (now one type in `shared/payloads.ts`), `gradeNoMarkdown` in
  `evals/topic-chat/topicChatEval.ts` (now `evals/evalChecks.ts`), `toJsonRequest` in
  `api/chat/voiceRouteTestFixtures.ts` (now `api/testSession.ts`), `SPOKEN_BLOCK_START` and `chatContext` in
  `worker/chat/chatPrompts.test.ts` (now `worker/chat/chatContextTestFixtures.ts`), `replaceNewestChatTurn` in
  `ui/src/components/chat/chatTurns.ts` (removed), and `ensureDevUser` in `api/seed.ts` (now `ensureUser`)
- `ui/src/components/branding/CarlAvatar.tsx` and `CarlAvatar` (now `HostAvatar` in
  `ui/src/components/branding/HostAvatar.tsx`), `PlaybackControlButton` in
  `ui/src/components/podcast/PlaybackControlButtons.tsx` (now the common `IconButton`),
  `FetchSpokenAnswerAudioOptions` in `ui/src/clients/voiceClient.ts` (now `SpokenAnswerPayload` in
  `shared/payloads.ts`), `VoiceModelCall` in `api/chat/voiceRoute.ts` (now `VoiceSpendChatTurnKind` in
  `api/chat/chatTurns.ts`), `toAttachmentName` in `worker/chat/chatMessages.ts` and `toCollapsedText` in
  `worker/transcripts.ts` (now `toOneLineText` in `shared/text.ts`), and `FULL_PODCAST_COVER_SIZE` in
  `api/share/podcastCover.ts` (now `shared/podcastEpisodes.ts`)
- the ship splits, each moved whole: `isWithinDailyTopicLimit`, `loadDailyTopicIdsByOwner`, and
  `loadBudgetExhaustedOwnerIds` in `worker/schedule.ts` (now `worker/scheduledTopicLimits.ts`), `toScheduledTopic` in
  `worker/schedule.test.ts` (now `worker/scheduledTopicTestFixtures.ts`), `withPodcastEpisodeQueryRows` in
  `db/quotas.test.ts` (now `withSpendQueryRows` in `db/quotaTestFixtures.ts`), `withAttachmentNote` in
  `shared/contracts/chat.ts` (now `shared/contracts/chatQuestionNotes.ts`), `VoiceRecordingState` in
  `ui/src/components/chat/useVoiceRecording.ts` (now `voiceRecordingRules.ts`), `toGradingResult` in
  `evals/evalHarness.ts` and `gradeLinksToMaterial`, `gradeParagraphCount`, and `MAX_REPLY_PARAGRAPHS` in
  `evals/topic-chat/topicChatEval.ts` and `evals/team-chat/teamChatEval.ts` (now `evals/evalChecks.ts`)
- `isWeekend` in `worker/schedule.ts` (now `isUtcWeekend` in `shared/time.ts`), and `toSpokenEventMeasurements` in
  `api/chat/voiceRoute.ts` (now `toSpokenEventProperties`)
- the top-level folders `ui/`, `api/`, `worker/`, `db/`, `shared/`, `emails/`, and `docs/` (now the Bun workspaces
  `apps/web`, `apps/api`, `apps/worker`, `apps/docs`, `packages/contracts`, `packages/client`, `packages/core`,
  `packages/nightshift`, `packages/server`, `packages/db`, `packages/emails`, `packages/models`, and
  `packages/pipeline`; every entry above names its paths in the old layout), the `@shared/*` alias (now
  `@carlnotes/contracts/*` and `@carlnotes/server/*`), the `worker/index.ts` re-export module (removed: the api
  imports each module by its package path), `ui/src/clients/` (now `packages/client/`), and
  `scripts/check-ui-boundary.ts` (now `scripts/check-package-boundaries.ts`)
- `reportFailedWrite` / `reportRejectedWrite` in `ui/src/clients/topicClient.ts` (now `showFailedWrite` /
  `showRejectedWrite` in `packages/client/topicClient.ts`), `sourceFilesUnder` in `db/schema.test.ts` (now
  `listSourceFiles` in `packages/server/sourceFileTestFixtures.ts`), `DOCS_ROOT` in `api/seo.ts` and `DOCS_DIR` in
  `worker/docsSync.ts` (now `DOCS_CONTENT_DIRECTORY` in `packages/server/docsContent.ts`), and
  `shared/podcastEpisodes.ts` (now `packages/contracts/podcastEpisodes.ts`,
  `packages/server/podcastEpisodeSettings.ts`, and `packages/server/podcastCoverPaths.ts`)
- `TEAM_REJECTION_REASONS` in `ui/src/components/topic/TopicTeamSelect.tsx` (now
  `apps/web/src/components/team/saveTeam.ts`), `isLeaderRole` in `api/authorization.ts` (now
  `packages/contracts/enums.ts`, re-exported by the gate), and `isHostRejection` in `worker/ingest/index.ts` (now
  `packages/server/publicFetch.ts`)
- `provisionLiteLLMKey`, `deleteLiteLLMKey`, `readLiteLLMKeyBudget`, and `readLiteLLMKeySpend` in
  `packages/models/litellm.ts` (now `packages/models/litellmProxy.ts`)
- `packages/tokens` and `@carlnotes/tokens` (now `packages/nightshift` and `@carlnotes/nightshift`), and a
  hand-edited `tokens.css` (now written, with `figma/light.tokens.json` and `figma/dark.tokens.json`, from
  `colors.ts`, `radius.ts`, `theme.ts`, and `typography.ts` in `packages/nightshift/` by `bun run nightshift:write`)
- `hasTsconfig` on `Workspace` in `scripts/packageBoundaries.ts`, and the exemption that let a dependency on a
  tsconfig-less package go without a reference (removed)
- `chat/thinkingLines.ts` and its test (now `common/thinkingLines.ts`), and the three local thinking lines,
  `ThinkingLine` in `chat/ChatMessageParts.tsx`, `ScanThinkingLine` in `topic/TopicScanHistory.tsx`, and
  `ThinkingLine` in `topic/TopicSourceEditor.tsx` (now `common/ThinkingLine.tsx`)
- `mcp` from `better-auth/plugins` (now `mcp` from `@better-auth/mcp`, beside `jwt` and `cimd` in
  `apps/api/auth.ts`), `auth.api.getMcpSession` (now `verifyMcpAccessToken` in `apps/api/mcp/toolCaller.ts`), and
  `oAuthDiscoveryMetadata` and `oAuthProtectedResourceMetadata` (now `oauthProviderAuthServerMetadata` and
  `toProtectedResourceMetadata` in `apps/api/index.ts`)
- `/api/auth/mcp/authorize`, `/mcp/register`, and `/mcp/token` (now `/api/auth/oauth2/authorize`, `/oauth2/register`,
  and `/oauth2/token`), and the consent page's `consent_code` (now the signed query it posts as `oauth_query`)
- `oauthApplications` and `oauth_applications` (now `oauthClients` and `oauth_clients` in
  `packages/db/schema/users.ts`), and the client name lookups in `toolCaller.ts`, `server.ts`, and `authHooks.ts`
  (now `loadOAuthClientName` in `apps/api/mcp/oauthClientNames.ts`)
- `getIp` from `better-auth/api` (now `getIP`)
- `TopicFinding.viewCount` (now `viewerCount` in `packages/contracts/findings.ts`, read from
  `findings.viewer_count`), and `TopicFinding.engagement` (removed)
- `topicResponse = topicFeed.extend` and `TopicFeed` as the topic header's type (now `topicDetails` and
  `TopicDetails` in `packages/contracts/topics.ts`, which `topicFeed` and `topicResponse` both extend)
- `savePodcastEpisodeListen` and `loadNextUnplayedPodcastEpisode` in `apps/api/podcast/podcastEpisodes.ts` (now
  `apps/api/podcast/podcastEpisodeListens.ts`)
- `startScanPoll` (now `startVisiblePoll` in `apps/web/src/lib/visiblePoll.ts`), `toRemovedTopicSourceText` (now
  `toRemoveTopicSourceText` in `apps/api/tool/chatTools.ts`), `MAX_FAILURE_REASON_CHARS` (now
  `SOURCE_RESULT_REASON_CHARS` in `packages/contracts/topics.ts`), `RSS_FALLBACK_MODE` (now
  `REDDIT_RSS_FALLBACK_MODE` in `packages/contracts/sources.ts`), `handleOpenScanNote` (now
  `handleScanNoteOpenChange` from `apps/web/src/hooks/useScanNote.ts`), and the `ScanNote` component (now
  `ScanNotePanel` in `apps/web/src/components/topic/TopicScanHistory.tsx`)
- `api/topic/findingMarks.ts` (now `apps/api/topic/findingFeedback.ts`) and `registerMarkTools` (now
  `registerFeedbackTools` in `apps/api/mcp/tools.ts`)
- `ScansTable` and `ScanNotesCell` in `apps/web/src/components/table/OwnerTopicsTable.tsx` (now `TopicScansTable` and
  `ScanNotesCell` in `apps/web/src/components/table/TopicScansTable.tsx`), and `handleCostCellClick` and
  `expandedTopicIds` with `setExpandedTopicIds` in `OwnerTopicsTable.tsx` (now `handleSubtableClick` and
  `openSubtableByTopicId` with `setOpenSubtableByTopicId`), and `withTopicId` there (removed)
- `activeSubscribers` in `apps/api/topic/subscriberCounts.ts` (now `isActiveNonOwnerTopicSubscription`)
- `estimateEmbedTokens` in `packages/pipeline/review/filter.ts` and `TRANSCRIPT_CHARS_PER_TOKEN` in
  `packages/models/transcription.ts` (now `toEstimatedTokens` in `packages/models/budget.ts`), and `rejectChatTurn`
  in `apps/api/chat/privateChat.ts` (now exported from `apps/api/chat/chatTurnAuthorization.ts`)
- the `serve-pages-from-a-web-service` OpenSpec change (now folded into `launch-hardening`, with its attachment
  extraction moved to `extract-attachment-text-in-a-worker`), and `extractText` called on the api's event loop (now
  `readChatAttachmentText` in `apps/api/chat/chatAttachmentParts.ts` over `extractTextInWorker` in
  `apps/api/chat/attachmentExtraction.ts`)
- the per-kind search routes `GET /api/topics/search`, `/api/teams/search`, `/api/users`, and
  `/api/episodes/search`, with `topicSearchRoute`, `podcastEpisodeSearchRoute`, `TopicSearchResult`, `TopicResult`,
  `PodcastEpisodeSearchResult`, `PodcastEpisodeResult`, `TeamSearchResult`, `TeamResult`, `UserSearchResult`,
  `UserResult`, `ResourceResult`, `USER_SEARCH_LIMIT`, and `ToTopicSearchQueryOptions` (now `GET /api/search`,
  `searchSite` and `searchRoute` in `apps/api/search/search.ts`, the `SearchRow` kinds in
  `packages/contracts/search.ts`, and `SearchTopicsOptions`), and `tagMatchModes` in
  `apps/web/src/providers/TopicFeedProvider.tsx` (now `TAG_MATCH_MODES` in `packages/contracts/findings.ts`)
- `SEARCH_RESULT_TYPES`, `SearchResultType`, and the search kind value `podcasts` in `packages/contracts/search.ts`
  (now `SEARCH_RESULT_KINDS`, `SearchResultKind`, and `podcastEpisodes`)
- the MCP tools `update_topic_prompt`, `update_topic_fields`, `add_source`, and `remove_source` (now `edit_topic` in
  `apps/api/mcp/topicEditTools.ts`), `updateTopicPromptInChat`, `updateTopicFieldsInChat`, `addTopicSourceInChat`,
  `removeTopicSourceInChat`, `updateTopicPromptPayload`, and `removeTopicSourcePayload` (now `saveTopicPromptEdit`,
  `saveTopicFieldsEdit`, `saveAddedTopicSource`, and `saveRemovedTopicSource` in `apps/api/tool/topicEditSaves.ts`,
  over `proposeTopicEditPayload`), and `TopicEditSave` and `toTopicEditSaves` in `apps/api/chat/chatProposals.ts`
  (now `apps/api/tool/topicEditSaves.ts`)
- `apps/web/src/components/chat/editableTopicDraft.ts` and its test (now `toEditableTopicDraft` in
  `packages/contracts/topicEdits.ts`), and `NewTopicRow` in `apps/web/src/pages/HomePage.tsx` (now
  `apps/web/src/components/topic/TagsAndNewTopicRow.tsx`)
- `TopicFinding.viewerCount` (now `viewCount` again, read from `findings.view_count`, which counts every open), the
  first-open lock in `recordView`, and the `ratedDown` view with its "Rated down" filter (removed: a thumbs down hides
  a finding from every view)
- `SessionLayout`'s `onOAuth` prop, `handleOAuthLogin` in `LoginPage.tsx`, and `handleOAuthSignup` in
  `SignupPage.tsx` (now `handleOAuth` in `apps/web/src/components/session/SessionLayout.tsx`, which takes a
  `redirectPath` prop), and the `"com.carlnotes.app"` literal in `apps/mobile/app.config.ts` (now
  `MOBILE_APP_BUNDLE_IDENTIFIER` in `packages/contracts/mobileApp.ts`)
- `GATE_COOKIE_NAME` in `apps/api/signupGate.ts` and `MIN_PASSWORD_LENGTH` in `apps/api/auth.ts` (now
  `packages/contracts/signupGate.ts`), `isLanDevOriginTrusted` in `apps/api/auth.ts` (now a branch of
  `toTrustedOrigins`), `authClient` the object in `packages/client/authClient.ts` (now `authClient()`, with
  `configureAuthClient` and the `AuthClient` type), and `fetch(toApiUrl(...))` in a client module (now `fetchApi` in
  `packages/client/apiClient.ts`; `toApiUrl` stays for a url the platform loads itself)
- `apps/mobile/src/components/session/SessionButton.tsx` (now `Button` in
  `apps/mobile/src/components/primitives/button.tsx`), `cn` in `apps/web/src/lib/utils.ts` (now
  `@carlnotes/nightshift/classNames`), `shadow-lift` and its `@utility` in `apps/web/src/globals.css` (now
  `shadow-raised`, written into `tokens.css` and `uniwind.css` from `packages/nightshift/elevation.ts`), `siApple`
  in `BrandIcon.tsx` (now `APPLE_ICON_PATH` in `packages/nightshift/oauthProviderIcons.ts`), and the root
  `components.json` (now `apps/web/components.json`)
- `toImportViolations`, `toParsedImports`, `isTypeOnlyImport`, `ParsedImport`, and `STORY_FILE_SUFFIX` in
  `scripts/packageBoundaries.ts` (now `scripts/importBoundaries.ts`), `COMPONENT_BROWSER_FOLDERS` there (now
  `WEB_COMPONENT_BROWSER_FOLDERS` in `scripts/importBoundaries.ts`), `Workspace`, `SourceFile`, and
  `UNIVERSAL_WORKSPACE_FOLDERS` there (now `scripts/workspaces.ts`), and `listSourceFiles` in
  `scripts/check-package-boundaries.ts` (now `readSourceFiles` in `scripts/sourceFiles.ts`)
- `apps/api/note/noteYdoc.ts` with `mergeNoteYdoc`, `toNoteSnapshot`, `emptyNoteYdoc`, `toNoteHtml`, and
  `saveNoteUpdate` (removed: a note's body is sanitized html saved at a version; `sanitizeNoteHtml` is now in
  `apps/api/note/noteHtml.ts`), `apps/api/note/noteStream.ts` and the Redis channel `note_updates` (removed: no note
  change fans out; `apps/api/chat/roomStream.ts` is the one Redis fan-out), `apps/api/note/noteCommentThreads.ts`
  and the threads routes (now `apps/api/note/noteComments.ts`, one plain-text thread per note), the ydoc snapshot
  route, the events route, and the users route (removed: a note read returns the body with its version, and a
  comment includes its author), and `POST /notes/:id/updates` with `NOTE_SYNC_PATH` (now `NOTE_BODY_PATH`,
  `PUT /notes/:id/body`, in `apps/api/note/notes.ts`)
- `apps/web/src/components/note/useNoteSync.ts`, `noteProvider.ts` with `NoteProvider` and `NoteTransport`,
  `CommentMentions.tsx`, and `noteEditor.css` (removed: the editor is `react-native-enriched-html` in
  `NoteEditor.tsx`, with `NoteToolbar.tsx`, `NoteLayout.tsx`, `NoteComments.tsx`, and `NoteConflictNotice.tsx`
  beside it, and the save schedule in `packages/core/hooks/useNoteBodySave.ts`)
- `mentionableUsernames` on `NotesResponse` and `NoteCommentUser` in `packages/contracts/notes.ts` (removed: no `@`
  menu, and a comment includes its author), `NOTE_UPDATE_MAX_CHARS` (now `NOTE_HTML_MAX_CHARS`), `noteSyncPayload`,
  `noteCommentThreadPayload`, `noteCommentWritePayload`, and `noteCommentReactionPayload` in
  `packages/contracts/payloads.ts` (now `noteBodyPayload`; `noteCommentPayload` is now the plain-text body),
  `isNoteBodyChanged` in `apps/api/note/noteBadges.ts` (removed: the save route compares the two bodies as strings),
  the `ydoc` column on `notes` and the `note_comment_threads` table (now `notes.version` beside `notes.html`, and
  `note_comments` with a `note_id` and a text `body`), `isTopicOwner` on a `Note` (now `isNoteOwner`; the topic
  contract keeps `isTopicOwner`), and the `@blocknote/*` packages, `yjs`, `y-prosemirror`, and `y-protocols`
  (removed from `apps/web` and `apps/api`; `react-native-enriched-html` is the editor)

- `apps/mobile/app/index.tsx` and `apps/mobile/app/settings.tsx` (now inside `apps/mobile/app/(tabs)/`;
  their public route paths stay `/` and `/settings`), `apps/web/src/components/topic/ResourceInfo.tsx` (now
  `TopicResourceInfo.tsx`, matching the native component), and `apps/web/src/lib/topicViews.ts` with its test
  (now `packages/core/lib/topicViews.ts` and `topicViews.test.ts`, shared by web and mobile)

- `usePollBadges` and `BADGE_POLL_MS` in `apps/web/src/components/chat/AppChatPanel.tsx` (now `useUpdateBadges`
  in `packages/core/hooks/useUpdateBadges.ts` over `packages/core/lib/updateBadgePoll.ts`), and the sum, labels,
  and tooltip lines of `apps/web/src/components/common/UpdateCountBadge.tsx` (`toChatLabel`, `toNoteLabel`,
  `toNoteCount`, `toTopicInviteLabel`, `toTopicInviteLines`, `toUpdateLabel`, now `packages/core/lib/updateCounts.ts`,
  with the store reads in `packages/core/hooks/useUpdateCounts.ts`)
- `apps/web/src/pages/inviteRejections.ts` with `INVITE_REJECTIONS` (now `packages/core/lib/inviteRejections.ts`),
  `SIGNUP_PROMPTS` and `SignupPromptCta` in `apps/web/src/components/session/signupPrompts.ts` and `toCtaPrompt` in
  `apps/web/src/hooks/useCtaPromptToast.ts` (now `packages/core/lib/signupPrompts.ts`), the hero copy constants
  `HERO_HEADLINE_FIRST_SENTENCE`, `HERO_HEADLINE_LAST_SENTENCE`, and `CARL_PITCH` in
  `apps/web/src/components/layout/Header.tsx` (now `packages/core/lib/homeHero.ts`), and `RECOMMENDED_PLAN` in
  `apps/web/src/pages/PlansPage.tsx` (now `packages/core/lib/planCards.ts`)
- `apps/web/src/routes/_layout/teams.index.tsx` (now `apps/web/src/routes/_layout/_signedIn/teams.index.tsx`)
- `EpisodeGate` in `apps/mobile/src/components/podcast/PodcastEpisodeScreen.tsx` (now `TopicGateNotice` in
  `apps/mobile/src/components/topic/TopicGateNotice.tsx`), `COUNTS_POLL_MS` and the query in
  `apps/mobile/src/components/topic/TopicCountsLine.tsx` and `apps/web/src/hooks/usePolledCounts.ts` with its
  `COUNTS_POLL_MS` (now `packages/core/hooks/usePolledCounts.ts` on `packages/core/lib/countsPoll.ts`), `PageNoteBadge` on the Topic header and the Feed's Topic card (now
  `PageUpdateCountBadge` in `apps/mobile/src/components/common/UpdateCountBadge.tsx`; the notes section keeps
  `PageNoteBadge`), and `ApiClientSettings.headers` as an argument-less function (now takes an `ApiRequestContext`
  with the call's credentials mode)
- `apps/api/flagContent.ts` with its test (now `apps/api/report/flagContent.ts`, beside `report/reportSubjects.ts`,
  `report/reports.ts`, and `report/adminReports.ts`), and its inline `toFlagHtml` (now the
  `packages/emails/report-email.tsx` template)
- `packages/models/guard.ts` with `screenText`, `screenImage`, `toScreenVerdict`, and `toFlaggedReason`,
  `guardTestFixtures.ts` with `withScanner` and `withoutScanner`, `packages/models/imageText.ts` with tesseract.js,
  `infra/llm-guard/`, `.github/workflows/llm-guard-update.yml`, `scripts/check-llm-guard-update.sh`, the
  `llm-guard:up` script, `LLM_GUARD_URL`, `LLM_GUARD_TIMEOUT_MS`, `LLM_GUARD_INJECTION_THRESHOLD`, the
  `--guard-only` eval mode, `evals/review-pipeline/reviewPipelineScanner.ts`, and the `injectionProse` and
  `injectionAttacks` fixture sets (now no scanner: the structural injection defense and the content safety layers in
  the README's "Content safety and injection defense")
- `apps/api/chat/chatAttachmentScreening.ts` with `screenAttachmentText` and `reportFlaggedAttachment` (now
  `apps/api/chat/chatAttachmentParts.ts`, with no screen), `toClippedTableText` in `packages/pipeline/attachTable.ts`
  (now `toTableText` alone), and the `"flagged by scanner"` drop reason (now `"unsafe content"`)
- `OBJECTIONABLE_TEXT_REJECTION`, `ObjectionableTextResponse`, `objectionableTextResponse`,
  `isObjectionableTextResponse`, and `toObjectionableTextResponse` (now `OBJECTIONABLE_CONTENT_REJECTION`,
  `ObjectionableContentResponse`, `objectionableContentResponse`, `isObjectionableContentResponse`, and
  `toObjectionableContentResponse`)
- `toUnblockedAuthorFilter` in `apps/api/userBlocks.ts`, and `toUnreportedFilter` and `OPEN_OR_KEPT_REPORT_FILTER`
  in `apps/api/report/reports.ts` (now `packages/db/contentFilters.ts`, which the mention push reads too), and
  `SEND_TIMEOUT_MS` and `SEND_RETRY_POLICY` in `apps/worker/workflows/sendScanEmail.ts` (now
  `apps/worker/workflows/deliveryRetryPolicy.ts`, shared with the push workflows)
- `fetchAndReportUnauthorized` in `packages/client/apiClient.ts` (now `fetchAndHandleRejections`), `SettingsContent.tsx`
  with its story, `SettingsContentProps`, and `SignedInUserRow` in `apps/mobile/src/components/account/` (removed: the
  Account screen renders `AccountSettings`), and the mobile `ManagePlanButton` in
  `apps/mobile/src/components/account/AccountBudget.tsx` (removed)
- `resolveImportPath` in `scripts/clientParity.ts` (now `toImportResolution` in `scripts/importPaths.ts`)
- `packages/core/lib/avatarUpload.ts` (now `packages/core/lib/imageUpload.ts`), `chooseAvatarBody` in
  `apps/mobile/src/components/avatar/avatarUpload.ts` (now `useAvatarPicker`), `pickTopicAttachments` in
  `apps/mobile/src/components/topic/TopicAttachmentEditor.tsx` (now `FilePickerMenu` over
  `apps/mobile/src/pickedFiles.ts`), `toSignupAvatarSource` in `apps/api/auth.ts` (removed), and
  `TEXT_FILE_SUFFIXES`, `VIDEO_FILE_TYPES`, `DOCUMENT_FILE_TYPES`, and `DOCUMENT_FILE_SUFFIXES` in
  `apps/web/src/components/chat/useChatAttachments.ts` (now `packages/contracts/attachmentTypes.ts`)
- `CONTENT_TYPE_BY_EXTENSION` in `packages/pipeline/attachContentType.ts` (now `toSuffixMimeType` in
  `packages/contracts/attachmentTypes.ts`)
- `MAX_ATTACHMENT_BYTES` in `packages/pipeline/attach.ts` (now `TOPIC_ATTACHMENT_MAX_BYTES` in
  `packages/contracts/attachmentTypes.ts`), and `DOCX_TYPE` and `XLSX_TYPE` in
  `packages/pipeline/attachContentType.ts` (now `packages/contracts/attachmentTypes.ts`)
- the web voice modules that moved whole into core: `useListenMode.ts`, `useChatRoomSpokenAnswer.ts`, and
  `voiceRecordingRules.ts` with its test in `apps/web/src/components/chat/` (now `packages/core/hooks/` and
  `packages/core/lib/`), `spokenQuestionsPaused.test.ts` there (now `packages/core/lib/`), and
  `spokenAudioCache.ts` and the tests of `spokenAnswerStore.ts`, `streamedSpokenAnswer.ts`, and
  `podcastEpisodeQuestionStore.ts` in `apps/web/src/stores/` (now `packages/core/stores/`)
- `apps/web/src/components/chat/chatRejectionCopy.ts` with `toastChatRejection`, `MICROPHONE_REJECTED_TOAST`,
  `NO_SPEECH_TOAST`, and `CHAT_FAILED_TOAST` (now `packages/core/lib/chatRejectionCopy.ts` with the `*_NOTICE`
  constants, and `showChatRejectionNotice` in `packages/core/stores/voiceNoticeStore.ts`)
- `PUSH_OPEN_SETTINGS_LABEL` in `packages/core/lib/pushCopy.ts` (now `OPEN_SETTINGS_LABEL` there),
  `toBaseContentType` in `packages/pipeline/attachContentType.ts` (now `packages/contracts/attachmentTypes.ts`), and
  the web recorder's exported `StartVoiceRecordingOptions` in `apps/web/src/lib/voiceRecorder.ts` (now core's
  `StartVoiceRecordingOptions` in `packages/core/lib/voiceRecorder.ts`)
- `useTopicChat`'s `effects` option with its `openNewTopicChat`, `stopSpokenAnswer`, `createSpokenAnswer`, and
  `subscribeToPodcastTurn` fields in `packages/core/hooks/useTopicChat.ts` (now its `onNotice` option alone)
- `useChatRoom`'s `awaitSpokenAnswer` and `speakPendingSpokenAnswer` options in `packages/core/hooks/useChatRoom.ts`
  (now internal, through `useChatRoomSpokenAnswer`)
- `PODCAST_EPISODE_QUESTION_LABEL` (now `PODCAST_EPISODE_QUESTION_BUTTON_LABEL` in
  `packages/core/stores/podcastEpisodeQuestionRules.ts`) and the mic button's `isListeningForNextTurn` (now
  `isListeningForNextQuestion` in `packages/core/lib/voiceRecordingRules.ts`)
- `spokenAnswerQueue.ts`, `streamedSpokenAnswer.ts`, `podcastEpisodeQuestionStore.ts` with `toastSpentBudget`, and
  `podcastEpisodeQuestionTestFixtures.ts` in `apps/web/src/stores/` (now `packages/core/stores/`, with the toast in
  `apps/web/src/components/chat/SpokenAnswerAudio.tsx`)
- `stripeCustomerId` and `stripeSubscriptionId` on `billing_subscriptions` (now `providerCustomerId` and
  `providerSubscriptionId` beside the `provider` column in `packages/db/schema/billing.ts`, mapped to the kept
  `stripe_customer_id` and `stripe_subscription_id` columns),
  `PREMIUM_PLAN_PROMPTS` in `packages/core/lib/spokenQuestionsPaused.ts` (now `NO_UPGRADE_PROMPTS` there), and
  `onPortal` on `packages/core/components/PlanCard.tsx` with `handlePortal` in `apps/web/src/pages/PlansPage.tsx`
  (now the `planManagementAction` prop, a `PlanManagementAction`, and `handlePlanManagement`)
- the web wrappers the dead-code check removed: `useChatConversationLoad.ts`, `useChatRoomLinkPreviews.ts`, and
  `topicToolCalls.ts` with its `toastTopicToolCalls` and `applyTopicEditToolCalls` in
  `apps/web/src/components/chat/` (now core's `hooks/` and `lib/topicToolCalls.ts`), and
  `podcastEpisodeListenStore.ts` and `podcastEpisodePlayActions.ts` in `apps/web/src/stores/` (now
  `packages/core/stores/`, with core's `toPodcastEpisodePlayActions` folded into its three play actions);
  `EmailInviteField.tsx` and `UsernameInviteField.tsx` in `apps/web/src/components/invite/` (removed); and
  `PURCHASE_COPY.manageBilling` in `packages/contracts/plans.ts` (now `PURCHASE_COPY.managePlan`)
- the modules split out to break import cycles: `toScheduledTopicFilter` and `frequencyWindowMs` in
  `worker/schedule.ts` (now `worker/scheduledTopicFilter.ts`), `topicSubscriptionStartDate` and
  `topicSubscriptionStartDates` in `api/topic/helpers.ts` (now
  `loadTopicSubscriptionStartDates` in `db/topicPermissions.ts`), the cache keys
  and clears in `api/topic/feeds.ts` (now `db/topicFeedCaches.ts`), `api/topic/topicIndexing.ts` (now
  `pipeline/topicIndexing.ts`), `releaseHomeOrder` in `api/topic/homeOrder.ts` (now `releaseTopicFeaturedOrders` in
  `db/topicFeaturedOrders.ts`), `ChatPage`, `toChatPageId`, and `toChatKind` in
  `api/chat/chatTurns.ts` (now `api/chat/chatPages.ts`), `teamTopics` in `db/schema/teams.ts` (now
  `db/schema/teamTopics.ts`), and `topicEmailSends` in `db/schema/topics.ts` (now `db/schema/topicEmailSends.ts`)
- `parseParityInventory`, `ParityInventoryEntry`, and `PARITY_INVENTORY_PATH` in `scripts/clientParity.ts` (now
  `parseInventoryTable`, `InventoryRow`, and `PARITY_INVENTORY_PATH` in `scripts/parityInventory.ts`), and
  `checkClientParity`'s `inventoryEntries` option (now `inventoryRows`)
- `apps/web/src/components/search/SearchResults.tsx` (now `SearchResultOptions.tsx`, the typeahead's options).
  `SearchResults` in `apps/mobile/src/components/search/` is the search screen's results and keeps its name
- `apps/web/src/mcpViews/McpViewBrand.tsx` with its story (now `BrandLink.tsx` and its story in
  `apps/web/src/components/common/`), `COVER_PLACEHOLDER_CLASS` in `apps/web/src/lib/styleClasses.ts` (removed:
  `PodcastEpisodeCover.tsx` shows the placeholder image), `packages/db/claim.ts`, `claim.test.ts`, `schema/claims.ts`,
  the `claims` table, `runWithClaim`, `ClaimLostError`, and `claimName` (now `packages/db/jobLease.ts`,
  `jobLease.test.ts`, `schema/jobLeases.ts`, `job_leases`, `runWithJobLease`, `JobLeaseLostError`, and `jobName`),
  `TOPIC_RELEVANCE_FLOOR` and
  `EMAIL_TOPIC_RELEVANCE_FLOOR` in `packages/pipeline/personalSources/matchTopics.ts` (now
  `MIN_SUGGESTED_TOPIC_RELEVANCE` and `MIN_FILED_TOPIC_RELEVANCE` in `topicRelevance.ts`), read mark and the user's
  marks (now consumption and the user's consumed and bookmarked states), `StopScanResult` in
  `apps/api/topic/scans.ts` (now `apps/api/topic/stopManualScan.ts`), `toMcpViewHtmlFromBundle` in
  `apps/api/mcp/uiResources.ts` (now `packages/contracts/mcpViewHtml.ts`), `TopicFindingStats` in
  `TopicResourceInfo.tsx` (now `TopicFindingDetails.tsx`), and web's `ExpanderSkeleton` in `TopicSkeleton.tsx` (now
  `TopicFeedSkeleton.tsx`)
- `receipt` in owned code (now `confirmation`): `packages/db/personalSourcesEmailReceipts.ts` and
  `personalSourcesEmailReceipts` (now `personalSourcesEmailConfirmations`), the
  `personal_source_email_receipts` table and its `receipt_id` columns (now
  `personal_source_email_confirmations` and `confirmation_id`), `personalSourcesReceiptLinks.test.ts` (now
  `personalSourcesConfirmationLinks.test.ts`), `apps/api/topic/topicDraftReceipts.ts` (now
  `topicDraftConfirmationRecords.ts`), `TopicDraftReceipt` and `toTopicDraftReceipt` (now
  `TopicDraftConfirmationRecord` and `toTopicDraftConfirmationRecord`), `claimTopicDraftReceipt` (now
  `claimTopicDraftConfirmation`), a send result's `receipts` (now `confirmations`), `sendReceiptLinks` (now
  `sendConfirmationLinks`), `PersonalSourcesSendReceipt` (now `PersonalSourcesSendConfirmation`),
  `loadPersonalSourcesReceiptLinks` (now `loadPersonalSourcesConfirmationLinks`),
  `finishPersonalSourcesEmailReceipt` and `retryPersonalSourcesEmailReceipt` (now
  `finishPersonalSourcesEmailConfirmation` and `retryPersonalSourcesEmailConfirmation`)
- `packages/contracts/blocks.ts` (now `packages/contracts/userBlocks.ts`)
- `packages/client/blockClient.ts`, `packages/core/hooks/useBlockedUsers.ts`, and `BlockedUsersSection.tsx` and its
  stories (now `userBlockClient.ts`, `useUserBlocks.ts`, and `UserBlocksSection.tsx`), with `BlockedUser` (now
  `UserBlock`), `fetchBlockedUsers` (now `fetchUserBlocks`), `sendBlockUser` and `sendUnblockUser` (now
  `sendUserBlock` and `sendUserUnblock`), `blockUser` and `unblockUser` (now `saveUserBlock` and `deleteUserBlock`),
  `isUserBlocked` (now `hasUserBlock`), and `toUnblockedAuthorFilter` (now `toNotUserBlockedAuthorFilter`)
- `isItemExpanded` and the `ItemExpanded` story (now `isEntryExpanded` and `EntryExpanded`), `openHostLink` in
  `apps/web/src/mcpViews/mcpViewHost.ts` (folded into `openMcpViewLink`)
- `apps/api/note/noteHtml.ts` and `noteHtml.test.ts` (now `apps/api/noteHtml.ts` and `apps/api/noteHtml.test.ts`)
- `apps/api/share/fonts/` (now `packages/pipeline/assets/fonts/`), `CardElement` and `toCardElementPng` in
  `apps/api/share/previewImage.ts` (now `packages/pipeline/cardElementPng.ts`), and `toImageDataUri` there and
  `toDataUrl` in `packages/pipeline/attach.ts` (now `toDataUrl` in `packages/server/dataUrl.ts`)
- `apps/web/src/components/common/HomeRankDialog.tsx` and its story (now `RankDialog.tsx` and its story there, over
  `packages/core/components/RankDialog.tsx`)
- `UpdatesList.tsx` and `UpdatesButton.tsx` with their stories in `apps/web/src/components/topic/` and
  `apps/mobile/src/components/topic/`, `packages/core/components/UpdatesButton.tsx`,
  `packages/core/hooks/useUpdates.ts`, `useHomeUpdates.ts`, `requestUpdates` in `packages/client/updatesClient.ts`,
  and `POST /api/updates` (now `NewsList.tsx` in each app's `components/social/` over
  `packages/core/components/NewsList.tsx`, `packages/core/hooks/useNews.ts`, `useNewsList.ts`, and
  `useUpdatesOpener.ts`, `fetchUpdatesOpener`, and `GET /api/updates/opener`).
  `packages/core/components/UpdatesList.tsx` stays as the updates MCP view's list
- `apps/web/src/components/topic/TopicResourceWithTopicLink.tsx` (removed)
- `packages/core/lib/topicViews.ts` and `topicViews.test.ts` (now `pageViews.ts` and `pageViews.test.ts` there)
- `ModelCallFailure`, `toModelCallFailure`, and `toRetryableModelCallFailure` in `packages/models/speech.ts` (now
  `packages/models/modelCallFailure.ts`), `REPORT_MAX_RETRIES` in `packages/pipeline/review/summarize.ts` (now
  `runModelCall` in `packages/models/modelCallRetry.ts`), and the positional `litellmApiKey` of `embedVector`,
  `embedVectors`, and `embedPrivateVectors` (now an options object with `litellmApiKey` and `maxRetries`)
- a film chapter's one still and its slide, in `packages/pipeline/topicPodcastEpisodeVideo/`: `encodeVideoSegment`,
  `toVideoSegmentArguments`, `VideoSegmentEncode`, `VideoSlideDirection`, and `toSlideDirection` in
  `videoEncode.ts` (now `encodeVideoShot`, `toVideoShotArguments`, and `VideoShotEncode` there, with the shot plan
  in `videoShots.ts`), `SEGMENT_SLIDE_SECONDS` in `videoTimeline.ts` (removed), `videoChapterStills.ts` with
  `prepareChapterFrames` and `loadImaginedChapterStillPngs` (now `videoChapterImages.ts` with `prepareChapterImages`,
  and `loadGeneratedChapterImages` in `generatedChapterImages.ts`), `VideoChapterFrame` in `videoParts.ts` (now
  `VideoChapterImages` there), `loadChapterLinkPreviewStillPng` in
  `topicPodcastEpisodeVideoInputs.ts` (now `loadOrFetchResourceImages` in
  `packages/pipeline/resourceImages/fetchResourceImages.ts`), `loadShownImageStillPng` there (now
  `loadShownImageStill`), and `isTopicPodcastEpisodeVideoReady` in `topicPodcastEpisodeVideoRows.ts` (now
  `loadTopicPodcastEpisodeVideoRenderState`)
- `imaginedChapterImageMinimumSeconds` in `packages/server/podcastEpisodeSettings.ts` and its
  `TOPIC_PODCAST_EPISODE_VIDEO_IMAGINED_CHAPTER_IMAGE_MINIMUM_SECONDS` setting (removed), and the film backfill
  workflow's `afterTopic` input in `apps/worker/workflows/backfillTopicPodcastEpisodeVideos.ts` (now `afterCursor`)
- the film's object keys in `packages/db/store.ts`: `toTopicPodcastEpisodeVideoKeys`,
  `toTopicPodcastEpisodeVideoImageKey`, `toTopicPodcastEpisodeVideoImagePartKey`,
  `toTopicPodcastEpisodeVideoChaptersKey`, `toTopicPodcastEpisodeVideoCaptionsKey`, and
  `toTopicPodcastEpisodeVideoChapterImageKey`, with their tests in `store.test.ts` (now
  `packages/db/topicPodcastEpisodeVideoKeys.ts` and `topicPodcastEpisodeVideoKeys.test.ts`), and
  `BackfillTopicCursor` in `apps/worker/workflows/backfillTopicImagesActivities.ts` (now
  `apps/worker/workflows/backfillTopicCursor.ts`)
- `imagined` for a film chapter's model-drawn image (now `generated`, in identifiers, comments, and specs):
  `imaginedChapterImageLimit` in `packages/server/podcastEpisodeSettings.ts` and its
  `TOPIC_PODCAST_EPISODE_VIDEO_IMAGINED_CHAPTER_IMAGE_LIMIT` setting (now `generatedChapterImageLimit` and
  `TOPIC_PODCAST_EPISODE_VIDEO_GENERATED_CHAPTER_IMAGE_LIMIT`), and the `"imagined"` chapter image kind in
  `apps/web/src/components/podcast/topicPodcastEpisodeVideoChapterImages.ts` (now `"generated"`)
- `isSpokenQuestionsPausedResponse` in `packages/client/voiceClient.ts` (removed: `toChatRejection` in
  `packages/client/chatClient.ts` reads a 429's error message for the chat and voice routes alike)
- the intro's and the sign-off's one push in `packages/pipeline/topicPodcastEpisodeVideo/videoEncode.ts`:
  `encodeVideoImagePart`, `toVideoImagePartArguments`, `VideoImagePartEncode`, and `toImagePartPushSeconds`
  (removed: the parts encode shot by shot through `encodeSegmentShots` in `videoParts.ts`), and
  `renderVideoImageParts` in `videoParts.ts` (now in `videoImageParts.ts`)
- Topic Cinema's saved open or closed choice: the `PUT /api/topics/:id/video-section` route in
  `apps/api/podcast/topicPodcastEpisodeVideoRoutes.ts`, `saveTopicPodcastEpisodeVideoSection` and
  `isTopicPodcastEpisodeVideoSectionOpen` in `topicPodcastEpisodeVideos.ts`, `sendTopicPodcastEpisodeVideoSection` in
  `packages/client/podcastEpisodeClient.ts`, `topicPodcastEpisodeVideoSectionPayload` in
  `packages/contracts/podcast.ts`, and the `topic_podcast_episode_video_sections` table (removed: Topic Cinema
  opens on every page load)
- "draw" for an image model call in `packages/pipeline/topicPodcastEpisodeVideo/`:
  `drawTopicPodcastEpisodeVideoImage`, `DrawTopicPodcastEpisodeVideoImageOptions`, `drawImageOriginal`,
  `spyImageDraw`, `drawnGeneratedChapterImageCount`, `GENERATED_CHAPTER_IMAGE_DRAW_CONCURRENCY`,
  `GeneratedChapterImageDraw`, `loadGeneratedChapterImageDraws`, and `loadOrDrawGeneratedChapterImage` (now
  `generateTopicPodcastEpisodeVideoImage`, `GenerateTopicPodcastEpisodeVideoImageOptions`, `generateImageOriginal`,
  `spyImageGeneration`, `newlyGeneratedChapterImageCount`, `CHAPTER_IMAGE_GENERATION_CONCURRENCY`,
  `ChapterImageGeneration`, `loadChapterImageGenerations`, and `loadOrGenerateChapterImage`). the Temporal activity
  names keep "draw"
- the shared `AccountBudget`'s `planAction` and `PlanRow` (now `packages/core/components/AccountPlan.tsx` at the
  right of the account page's header row), and `apps/mobile/src/components/account/AccountBudget.stories.tsx` (now
  `AccountPlan.stories.tsx`)
- `apps/mobile/src/components/note/NoteManagement.tsx` (now `NoteDetails.tsx`, `NoteNameInput.tsx`, and
  `NoteFooter.tsx` there, over core's `NoteDetails`), `apps/web/src/components/account/monthlyBudgetCutoffCopy.ts`
  (now `packages/core/lib/monthlyBudgetCutoffCopy.ts`), `apps/web/src/components/table/TeamMembershipRows.tsx` and
  its story (now `TeamsMembershipTable.tsx` over core's `TeamsMembershipTable`), and
  `apps/web/src/mcpViews/mcpViewTableElements.tsx` and `mcpViewTopicPostInfoElements.tsx` (now
  `apps/web/src/mcpViews/mcpViewElements.tsx`)
- `apps/web/src/components/table/TeamSubtablesRow.tsx`, its story, its test, and `TeamSubtablesRow` (now
  `TeamSubtables.tsx`, its story, and its test, with `TeamSubtables` alone)
- `useTopicPostSave`'s and the Topic Post editor's `saveDraft`, `sendDraft`, `draftRef`, `savedRef`, and
  `isDraftSaved` (now `saveTopicPostDraft`, `sendTopicPostDraft`, `topicPostDraftRef`, `savedTopicPostDraftRef`, and
  `isTopicPostDraftSaved`)
- `DailySpendCutoffsCard`'s `saveDraft`, `draft`, `savedDraft`, and `savedDraftRef` (now `saveSpendControlDraft`,
  `spendControlDraft`, `savedSpendControlDraft`, and `savedSpendControlDraftRef`)
- `apps/api/sessions.ts` and `sessions.test.ts` (now `packages/db/sessions.ts` and its test), and
  `toAvatarContentType` in `apps/api/avatars.ts` (now in `packages/db/avatars.ts`, beside `replaceAvatar` and
  `replaceTeamAvatar`)
- `fetchMcpClientName` (now `fetchMcpConsentClient` in `packages/client/mcpClient.ts`), `sendEmailBatches` in
  `packages/emails/email.ts` (removed: each account email goes through `sendAccountEmail`), and
  `loadChatSpendRejection` (now `loadChatUserRejection` in `apps/api/chat/chatTurnAuthorization.ts`)
- `packages/pipeline/attachExtractionWatchdog.ts` (now `packages/pipeline/childProcessMemoryWatchdog.ts`, started
  through `childProcessMemory.ts`)
- CI's report-only `bun audit` step in the `gate` job (now `bun run check:advisories` in the `advisories` job)
- `apps/api/chat/attachmentExtractionWorker.ts` (removed: extraction runs in a child process through
  `packages/pipeline/attachExtraction.ts`, with `attachExtractionChild.ts` and `childProcessMemoryWatchdog.ts`), and
  `extractTextInWorker` (now `extractTextInChildProcess` in `apps/api/chat/attachmentExtraction.ts`)
- `ExtractionRequest` and `ExtractionResult` in `apps/api/chat/attachmentExtraction.ts` (now
  `AttachmentExtractionRequest` and `AttachmentExtractionReply` in `packages/pipeline/attachExtraction.ts`),
  `ExtractedAttachment` in `apps/worker/workflows/processAttachmentActivities.ts` (now in
  `packages/pipeline/attachExtraction.ts`), and `toSerializedWorkbook` in `packages/pipeline/attachTable.ts` (now
  `toWorkbookText` in `packages/pipeline/attachWorkbook.ts`)
- the unapplied `split-web-from-api` OpenSpec change (now folded into `launch-hardening`)
- CI's `release` job in `.github/workflows/ci.yml` (now the `start-release` job, which starts Northflank's
  `release-main` once the source reader's jobs have published or skipped), and `release-main`'s `vcs-push` trigger
  (removed)
- the `build-image` step of `infra/northflank/release-main.json` and its `${refs.build-image.*}` references (now
  `build-worker-image`, beside `build-web-image` in the parallel `build-worker-and-web-images` step)
- the updates opener (now the updates recap): `apps/api/topic/updatesOpener.ts`, `packages/pipeline/updatesOpener.ts`,
  `packages/core/hooks/useUpdatesOpener.ts`, `packages/models/prompts/updates-opener.md`, `evals/updates-opener/`,
  and `bun run eval:updates-opener` (now `updatesRecap.ts`, `useUpdatesRecap.ts`, `updates-recap.md`,
  `evals/updates-recap/`, and `bun run eval:updates-recap`). `GET /api/updates/opener` stays for the 0.1.0 app
- every `topicPodcastEpisodeVideo`, `TopicPodcastEpisodeVideo`, and `TOPIC_PODCAST_EPISODE_VIDEO_` name, among them
  `packages/pipeline/topicPodcastEpisodeVideo/`, `TopicPodcastEpisodeVideoSection`, the
  `topic-podcast-episode-video-image-style` prompt, and `scripts/backfill-topic-podcast-episode-videos.ts`
  (now `topicVideo`, `TopicVideo`, and `TOPIC_VIDEO_`: `packages/pipeline/topicVideo/`, `TopicVideoSection`,
  `topic-video-image-style`, and `scripts/backfill-topic-videos.ts`), the `topic_podcast_episode_videos` and
  `topic_podcast_episode_video_sections` tables (now `topic_videos` and `topic_video_sections`, with old-name views
  until a later migration), the `topic-podcast-episode-video-{player,rendering,featuring}` specs (now
  `topic-video-*`), and "Topic Cinema" (now the topic video section in code and Coffee Break Cinema in copy). the
  0.1.0 contract's fields and route keys, the Temporal workflow and activity names, the
  `topic-podcast-episode-video` patch id, the `/api/topic-podcast-episode-video-images/` path, the stored
  `topicPodcastEpisodeVideoImage` value, and the `topic_image_renders.topic_podcast_episode_video_id` and
  `spend_control_settings.is_topic_podcast_episode_video_rendering_paused` columns keep the old name
- pin as the verb for featuring an item on the home or a profile, with `packages/db/pinnedOrder.ts`,
  `apps/web/src/lib/pinnedOrderMoves.ts`, `PinnedOrder`, `PinnedOrderMove`, `pinnedOrderMoves`, `setPinnedOrder`,
  `releasePinnedOrder`, `isHomePinnedOnly`, `toPinnedOnlyFilter`, `isPageTopicPostPinned`, `isTopicPostPinnable`,
  and the `home-pinned-only` element id (now feature: `packages/db/featuredOrder.ts`,
  `apps/web/src/lib/featuredOrderMoves.ts`, `FeaturedOrder`, `FeaturedOrderMove`, `featuredOrderMoves`,
  `setFeaturedOrder`, `releaseFeaturedOrder`, `isHomeFeaturedOnly`, `toFeaturedOnlyFilter`,
  `isPageTopicPostFeatured`, `isTopicPostFeaturable`, and `home-featured-only`). the 0.1.0 contract's `pinned…Count`
  fields and the `spend_control_settings.is_home_pinned_only` column keep the old name
- `packages/core/hooks/useTopicVideoEditableImage.ts` and `useTopicVideoEditableImage` (now `useEditorPage.ts` with
  `usePodcastEpisodeEditorPage` and `useTopicEditorPage`), `toTopicPageEditedPodcastEpisode` (now
  `toTopicPageEditablePodcastEpisodes`), and `toEditTopicVideoOption` in both apps (now `toEditOptions`)
- `packages/core/stores/topicVideoSectionStore.ts` and its test, `toTopicPageTopicVideoSection`, `FILM_SEASON_KEY`,
  `FILMS_NAME`, `PodcastEpisodesCardFilmList`, `PodcastEpisodeRow`'s `filmPlay`, the web route's `filmSeason`, and
  `apps/web/src/components/podcast/PodcastEpisodesCard.films.test.tsx` (now the topic read's
  `topicPodcastEpisodeVideoCards` and `TopicVideoSection`'s `FilmCard`)
- `packages/core/hooks/useYourTopicsPages.ts` and `apps/web/src/hooks/useYourTopicsPages.test.tsx` (now
  `useServerPagedCards.ts` and its test), and the head routes `/api/topics/:id/head`, the podcast episode's,
  `/api/topic-posts/:id/head`, `/api/profiles/:userId/head`, `/api/teams/:teamId/head`, and the Dashboard's, with
  `fetchTopicPageHead`, `fetchPodcastEpisodePageHead`, `fetchTopicPostPageHead`, `fetchProfilePageHead`,
  `fetchTeamPageHead`, and `fetchDashboardPageHead` (now the head inside each page read in
  `packages/client/pageReadClient.ts`). the invite's head route stays
- close-out, close out, and closed out for what the sweep does with a row left in progress (now reaper, reap,
  and reaped), and the `stale-work-close-out` capability folder of the `launch-hardening` change (now
  `stale-work-reaper`), with `failStaleScans` in `packages/pipeline/staleScans.ts` (now `reapStaleScans`) and
  `RECORDING_TASK_QUEUE` in `packages/pipeline/temporalClient.ts` (now `PODCAST_EPISODE_TASK_QUEUE` in
  `packages/contracts/podcastEpisodeWork.ts`, which the recording workflow file no longer exports)
- `apps/api/share/podcastCover.ts`, `podcastCoverBands.ts`, `podcastEpisodeCover.ts`, and their tests (now the
  same names in `packages/pipeline/`), `toPodcastCoverJpeg` (now `toPodcastCoverJpegs`), `loadPodcastCover` in
  `apps/api/podcast/podcastFeeds.ts` (now `packages/pipeline/podcastCoverRows.ts`), and
  `apps/api/share/fixtures/home-espresso-lite.jpg` (now `packages/pipeline/fixtures/`)
- `toScheduledTopicFilter(now)` with its own subquery (now `toScheduledTopicFilter(now, lastCompletedScanStartedAt)`
  over `toLastCompletedScans()` in `apps/worker/scheduledTopicFilter.ts`)
- `loadUpdateCount` (now `loadUpdateCounts` in `packages/db/updateCounts.ts`), `toVisibleTopicMemoryGroupRows` (now
  `toVisibleTopicMemoryGroups` in `packages/db/topicMemories.ts`), `recordTopicMemorySpend` (now
  `newTopicMemorySpend`, `chargeTopicMemorySpend`, and `saveTopicMemorySpend` in
  `packages/pipeline/topicMemorySpend.ts`), `saveTopicMemorySubject` (now `saveTopicMemorySubjects`),
  `ScanQueueDescription` (now `TaskQueueDescription`), `MarkTopicVideoFailedInput` (removed), and
  `findingIdsToFilter` in `packages/pipeline/review/index.ts` (now `packages/pipeline/review/maxTopicFindings.ts`)
- `apps/mobile/src/cardGlowClasses.ts` and `CARD_GLOW_CLASS` (now `useCardGlow` in
  `apps/mobile/src/hooks/useCardGlow.ts`, which `AnchorLink` takes with `hasCardGlow`), and the `image_prompt`
  parameter of the `set_topic_image` MCP tool (removed: a call with no `image_url` names the topic page, where
  Regenerate runs)

- `apps/api/news/newsTopics.ts`, `apps/api/profileReader.ts`, `apps/api/team/memberTeamTopics.ts` and
  `apps/api/team/teamPageAccess.ts` moved to `packages/db/` with the same filenames.
- `apps/mobile/src/components/social/NewsList.tsx`, `apps/web/src/components/social/NewsList.tsx` and
  `packages/core/components/NewsList.tsx` became `TopicUpdatesList.tsx` in each directory.
  `packages/contracts/news.ts`, `packages/core/hooks/useNews.ts`, `packages/core/hooks/useNewsList.ts` and
  `apps/web/src/hooks/useNewsList.test.tsx` became `topicUpdates.ts`, `useTopicUpdates.ts`,
  `useTopicUpdatesList.ts` and `useTopicUpdatesList.test.tsx`. The profile determines its reader's audience
  without the former `packages/core/hooks/useProfileAudience.ts` hook.
- `NewsList.stories.tsx` and the `Social/NewsList` stories in `apps/web/src/components/social/` and
  `apps/mobile/src/components/social/` (now `TopicUpdatesList.stories.tsx` and `Social/TopicUpdatesList` there)

- `apps/api/inspection/topicRepositoryModules.ts`, `apps/api/inspection/topicRepositoryRoute.ts` and its test,
  `packages/core/lib/topicRepositoryActions.ts` and its test, and
  `packages/pipeline/inspections/topicRepositoryPause.ts` and its test now use the `inspectionRepository` prefix.
  The prelaunch mobile contract and both clients use `inspectionRepository`. The database keeps `topic_repositories`.
- `packages/server/stripeClient.ts` is now `packages/server/webBillingClient.ts`. The SDK, webhook, provider ID,
  database columns and environment settings retain their integration names.
- `cappedSeverity` in `packages/pipeline/inspections/verifyInspectionFinding.ts` (now `limitedSeverity` there),
  `NewInspectionKind` in `packages/core/lib/newInspection.ts` (now `InspectionKind`, which includes Security), and
  `plannedInspectionNames` in `packages/core/lib/planCards.ts` (removed: a plan card line reads
  `INSPECTION_KIND_NAMES`)
- `PlannedInspectionKind` in `packages/contracts/plans.ts` (now `InspectionKind`), `SECURITY_INSPECTION_MODEL` in
  `packages/core/lib/inspectionModelOptions.ts` (now in `packages/contracts/inspectionProviders.ts`), and
  `inspectionFindingReport` and `qualityFindingReport` in `packages/pipeline/inspections/verifyInspectionFinding.ts`
  (now private in `inspectionFindingReports.ts`, read through `toFindingReportSchema`)
- `loadRepositoryRefusal` in `apps/api/inspection/checkInspectionTopic.ts` (now `inspectionRepositoryChecks.ts`),
  `toPickerModules`, `toPickerTotal`, `withToggledModule`, `toModulePickTotal`, and `toToggledModulePaths` in
  `packages/core/lib/newInspection.ts` (now `newInspectionModules.ts`), `readRepositoryJournal`,
  `repositoryReadContext`, `repositoryBackground`, `scriptJournalBackground`, and `performanceSites` in
  `packages/pipeline/inspections/repositoryJournal.ts` (now `repositoryJournalReads.ts`), and
  `toInspectionSourceLines` and `InspectionSourceLines` in
  `packages/pipeline/topicVideo/inspectionCodeStills.ts` (now `inspectionSourceLines.ts`)
- `topicFindingLinkPreviewResponse` in `packages/contracts/chat.ts` (now `linkPreviewResponse`), the code block
  languages and the discussion's title, ids, and regenerate payload in `packages/contracts/topicPosts.ts` (now
  `codeBlockLanguages.ts` and `topicPostDiscussions.ts`), and "Coffee Break Recap" in customer copy (now "Coffee
  Break Discussion")
- `readStoredPage` in `packages/pipeline/ingest/url.ts` (now `loadStoredPage`), `scoreResource` and
  `markResourceSafety` in `packages/pipeline/review/score.ts` (now `resourceScoring.ts`), the Resource insert and
  fetched body store in `packages/pipeline/ingest/index.ts` (now `storeResources.ts`), `decryptChatText` in
  `apps/api/chat/encryption.ts` (now `packages/server/privateText.ts`), and the Topic Post card reads in
  `apps/api/topicPost/topicPosts.ts` (now `topicPostCards.ts`)
- `purgeEdgeCacheTagAfterDeletion` in `packages/server/edgePurge.ts` (now `purgeEdgeCacheTagsAndWait`),
  `clearPages` in `apps/api/edgeCache.ts` (now `packages/db/clearPages.ts`), `toUserAvatarCacheTag` and
  `toTeamAvatarCacheTag` there (now `packages/server/edgePurge.ts`), `loadChatAttachmentObjectKeys` in
  `apps/api/chat/chatAttachmentReads.ts` (now `packages/pipeline/chat/chatAttachmentObjectKeys.ts`),
  `apps/api/topicPost/topicPostObjectKeys.ts` and its test (now `packages/pipeline/topicPosts/`), the topic delete
  inside `deleteTopic` in `apps/api/topic/deleteTopic.ts` (now `deleteAllowedTopic` in
  `packages/pipeline/topicDeletion.ts`), and the `/unsubscribe`, `/topic-feed`, and preview image routes in
  `apps/api/api.ts` (now `unsubscribeRoute.ts`, `topic/topicFeedRoute.ts`, and `share/previewCardsRoute.ts`)
- the Inspection Finding exports of `packages/contracts/inspections.ts`: the finding statuses, impacts, severities,
  fix efforts, dismissal reasons, event kinds, field limits, page sizes, `LineRange`, `toShownLines`, `toFileName`,
  `toGitHubPermalink`, the finding schemas, counts, query, response, by-id read, dismissal, update refusal, and
  `toInspectionFilterCounts` (now `packages/contracts/inspectionFindings.ts`), and `inspectionReadFields`,
  `inspectionRepositoryLine`, the module picker shapes, Check again, `SucceededInspectionCost`, and
  `repositoryPicker` there (now `packages/contracts/inspectionRepositories.ts`); `InspectionFindingsOrder` and the
  row select, filters, and finding shape in `apps/api/inspection/inspectionFindingsRead.ts` (now
  `inspectionFindingRows.ts` beside it), and `FixPromptFinding` and `readFixPromptFindings` there (now
  `fixPromptFindingsRead.ts`)
- `loadTeamCards` in `apps/api/profileCards.ts` (now `apps/api/team/teamCards.ts`), and `loadProfileTopicVideoIds`,
  `loadProfilePodcastEpisodeIds`, `toProfileSectionRowIds`, and `toFeaturePosition` there (now
  `apps/api/profilePodcastEpisodeSections.ts`), with their tests in `profileCards.test.ts` (now `teamCards.test.ts`
  and `profilePodcastEpisodeSections.test.ts`), and `toOwnFeaturePosition` there (now `toFeaturePosition` with the
  profile order column)
- `createTopicVideoWorkers`, `createMainWorkers`, `startTopicVideoBackfill`, and `TOPIC_VIDEO_STARTUP` in
  `apps/worker/temporalWorkers.ts` (now `createTopicVideoWorkers` and `startTopicVideoBackfill` in
  `apps/worker/topicVideoWorkers.ts`, `createMainWorkers` in `apps/worker/mainWorkers.ts`, and
  `readTopicVideoStartup()`, read once in `apps/worker/temporal.ts`)
- `ModelTokenPrices` in `packages/models/litellmProxy.ts` (now `packages/contracts/inspectionModelCalls.ts`, beside
  `CallTokenPrices`)
- `toInspectionModelAliases` and `SECURITY_INSPECTION_ALIASES` in `packages/models/models.ts` (now
  `packages/models/inspectionModelAliases.ts`)
- `applyInspectionReceipt` and `toTokenCostDollars` in `packages/models/inspectionModelCalls.ts` (now
  `packages/models/inspectionModelCallUsage.ts`)
- `INSPECTION_SIZE_LIMIT_BYTES` and `toDefaultInspectionEstimateCents` in `packages/contracts/inspectionKinds.ts`
  (now `packages/contracts/inspectionEstimates.ts`)
- `assembleFixPromptExport` in `apps/api/inspection/assembleFixPrompt.ts` (now `assembleFixPromptExport.ts`)
- `hasSharedIssues` and `toFindingText` in `apps/api/inspection/assembleFixPrompt.ts` (now
  `hasSharedInspectionFindings` in `assembleFixPromptExport.ts`, and `toFixPromptFieldText`)
- `INSPECTION_MODEL_COST_RATIO` in `packages/contracts/inspectionKinds.ts` (now `INSPECTION_MODEL_COST_RATIOS` in
  `packages/contracts/inspectionEstimates.ts`)
- `respondToScrape` in `apps/worker/workerDemand.ts` (now `respondToMetricsServerRequest`)
- `buildInspectionOutlinePrompt` and `buildInspectionChapterPrompt` in
  `packages/pipeline/inspections/inspectionPodcastEpisodeScript.ts` (now `inspectionPodcastEpisodePrompts.ts`)
- `CLICK_ID_PARAMETERS`, `redirectClickIdUrl` and `toSameSitePath` in `apps/api/index.ts`
  (now `apps/api/documentVisits.ts`)
- `loadPinnedInspection`, `readInspectionCommit` and `toPinnedCheckpointStore` in
  `packages/pipeline/inspections/inspectionStages.ts` (now `pinnedInspection.ts`)
- The definition of `findInspectionFindingsActivity` in `apps/worker/workflows/runInspectionActivities.ts`
  (now `apps/worker/inspectionFindingActivity.ts`, still exported by `runInspectionActivities.ts`)
- `@babel/parser` and `@babel/traverse` in `packages/pipeline`, with `parseSourceFile` and
  `runPerformanceStaticChecks` in `packages/pipeline/inspections/inspectionStaticChecks.ts` (removed: the source
  reader in `crates/source-reader/` parses each file and returns the static check candidates). The root dev
  dependency on `@babel/parser` stays for `scripts/componentSyntax.ts` and `scripts/commentGroups.ts`
- `buildInspectionMap` and `joinInspectionMaps` in `packages/pipeline/inspections/inspectionRepositoryMap.ts` (now
  `toInspectionMap` there over the source reader's files, and `joinSourceReads` in `inspectionSourceRead.ts`),
  `buildSessionMapIfEnabled` in `inspectionSubjectSessions.ts` (now `limitSessionMapIfEnabled`),
  `readSnapshotMapFiles` in `inspectionGuidanceEvidence.ts` (now `readSnapshotEvidence`), and
  `findInspectionClones` in `inspectionClonePairs.ts` (now `createCloneFinder` and `toCloneSearchOrder`)
- `readAvailableSource`, `toPeakResidentBytes` and `ReaderLimitError` in
  `packages/pipeline/inspections/inspectionSourceReader.ts` (now `readAvailableSource.ts`, `readerTreeMemory.ts` and
  `sourceReader.ts`), and `workspaceForFile` in `packageCallSites.ts` (now `packageManifestPaths.ts`)
- `parseGitHubRepositoryUrl` in `packages/pipeline/inspections/githubRepositoryReader.ts` (now `githubRepositoryUrl.ts`),
  `isPackageReleaseNoteAvailable` in `packageChangeCandidates.ts` (now `packageReleaseNotes.ts`), `readReleasePages` in
  `packageReleaseEvidence.ts` (now `packageUpstreamEvidence.ts`), `incrementalClonePaths` in `inspectionClonePairs.ts`
  (now `incrementalClonePaths.ts`), and `hasRootManifest` in `measureRepository.ts` (now `findRootManifestPaths` in
  `packageManifestPaths.ts`)
- `createEvaluationLedger` in `evals/inspection-findings/inspectionEvalSpend.ts` (now `createEvalSpendRecord`)
- `toRustToolchainViolations` in `scripts/dependencyPins.ts` and the Dockerfile's `rust:` source-reader stage with its
  `RUSTUP_TOOLCHAIN` (now the `oven/bun` source-reader stage, which pulls the binary that CI publishes to GHCR and
  falls back to `scripts/compile-source-reader.sh`), and the Dockerfile's one `runtime` target for every service (now
  the `web`, `worker` and `all-services` targets)
- `isIncrementalReadInterrupted()` in `packages/pipeline/inspections/inspectionReadHistory.ts` (now
  `hasPinnedReadLostBaseline` in `packages/pipeline/inspections/inspectionReadBinding.ts`, and
  `isIncrementalReadInterrupted` a field of `InspectionFindingReadInputs`)
- `pinInspectionRead` in `packages/pipeline/inspections/inspectionReadHistory.ts` (now in
  `packages/pipeline/inspections/inspectionReadBinding.ts`)
- `isBaselineOutdated` in `InspectionReadPlan` and `planInspectionRead` (now `isBaselineUnusable`)
- `limitReportsBySlot` and `decideErrorReport` in `packages/server/monitoring.ts` (now in
  `packages/server/monitoringReportLimits.ts`)
- `TWITTERAPI_IO_API_KEY`, the twitterapi.io endpoints, `X_COST_PER_READ`, `X_COST_MINIMUM_PER_REQUEST`, and
  `toBoundedQuery` in the X ingester (now `X_API_BEARER_TOKEN`, the X API v2 recent search and user lookup,
  `X_COST_PER_POST_READ`, `X_COST_PER_USER_READ`, and `toSearchParameters`)
- the Scan Budget's `Budget`, `newBudget`, `charge`, `canSpend`, `canScoreResource`, `reserveScanSpend`,
  `releaseScanSpend`, `toResumedBudget`, `toCheckpointBudget`, `chargeScoringFailure`, and `toFetchCountField` imported
  from `@carlnotes/models/budget` (now `@carlnotes/models/scanBudget`)
- `group_python_calls` in `crates/source-reader/src/package_call_sites.rs` (now `group_repeated_calls`),
  `needsPythonBaseline` in `packages/pipeline/inspections/inspectionReadHistory.ts` (now `needsSyntaxBaseline`),
  `maskPythonRegistryUrls` and `redactInspectionModelFiles` in `packages/pipeline/inspections/secretValues.ts` (now
  `maskDependencyFiles` and `redactInspectionModelFiles` in `redactInspectionModelFiles.ts`), `requestGitHub` in
  `githubRepositoryReader.ts` (now `githubRequests.ts`), `fetchRegistryResponse` in `packageRegistryFetch.ts` (now
  `readRegistryDocument`), `NpmRegistryError` and `GoModuleProxyError` (now `PackageRegistryError` in
  `packageRegistryFetch.ts`), and `runPythonRelease` and `runReleaseSuites` in
  `evals/inspection-findings/pythonRelease.ts` (now `runRelease` and `runReleasePlan`)
- `selectInspectionFiles`, `selectionPriority`, `supportGroup` and `isInspectionSupportPath` in
  `packages/pipeline/inspections/inspectableFiles.ts` (now `inspectionFilePriority.ts`), `isReadmePath` and
  `isProjectManifest` in `inspectableFiles.ts` (now `inspectionFileRules.ts`), `operationPatternsBySubject`,
  `rustOperationPatternsBySubject` and `rustScreenLibraryPattern` in `inspectionScopes.ts` (now
  `inspectionSubjectPatterns.ts`), `ASSIGNED_LITERAL_PATTERN` and `SETTING_LINE_PATTERN` in `secretValues.ts` (now
  `namedSettings.ts`), `usageReason` in `packageChangeCandidates.ts` (now `packageChangeText.ts`), `parseReleaseNote`
  in `packageReleaseNotes.ts` (now `listReleaseNoteClauses`), and the `StubRepository` type in
  `goModuleTestFixtures.ts` (now `packageRegistryTestFixtures.ts`)
- `maskDependencyAddresses`, `maskAcrossContinuedLines` and `toAddressPattern` in
  `packages/pipeline/inspections/dependencyAddresses.ts` (now `toModelPackageTexts`), `CARGO_PUBLIC_HOSTS` and
  `MAVEN_PUBLIC_HOSTS` (now one list in `packageServerAddress.ts`), and the `isPrivateRepository` option of the finder,
  the guidance, the rechecks and the architecture read (now `repository`)
- `packages/pipeline/inspections/rustPackageChanges.ts` with `loadRustPackageChanges` (now
  `loadRegistryPackageChanges` in `registryPackageChanges.ts`), `jvmReadResume.test.ts` (now
  `inspectionSyntaxBaselineResume.test.ts`), and `MAX_PERFORMANCE_SUBJECT_CANDIDATES` in `performanceCandidates.ts`
  (now `MAX_PROMPT_CANDIDATES` in `inspectionStaticChecks.ts`)
- `names.rs` with `JvmNames`, `packed_facts/packed_numbers.rs` and `linked_rules/operation_lists.rs` in
  `crates/source-reader/src/jvm_syntax/` (now `name_table.rs` with `SharedNames`, `packed_numbers.rs` and
  `linked_checks.rs` in `crates/source-reader/src/`), and `crates/source-reader/tests/jvm_files/support.rs` (now
  `crates/source-reader/tests/common/file_reads.rs`)
- `check_candidates.rs`, `declarations.rs`, `declared_names.rs`, `fact_builder.rs`, `facts.rs`, `file_links.rs`,
  `file_scope.rs`, `link_index.rs`, `linked_rules.rs`, `package_uses.rs`, `packed_facts.rs`, `performance_checks.rs`,
  `project_types.rs`, `security_checks.rs`, `value_types.rs` and `value_typing.rs` in
  `crates/source-reader/src/jvm_syntax/` (now in `crates/source-reader/src/typed_languages/`, which C# shares),
  `file_scope/callable_names.rs`, `file_scope/full_names.rs` and `file_scope/type_names.rs` in `jvm_syntax/` (now
  `callable_names.rs`, `full_names.rs` and `type_names.rs` in `jvm_syntax/`), `repository_map/jvm_references.rs` with
  `add_jvm_references` and `JvmLinkInput` (now `repository_map/typed_references.rs` with `add_typed_references` and
  `TypedLinkInput`), `import_resolver/jvm_builds.rs` with `JvmBuilds`, `JvmWorkspace` and `choose_places` (now
  `import_resolver/workspace_builds.rs` with `WorkspaceBuilds`, `BuildWorkspace` and `choose_indexes`),
  `php_syntax/leading_comments.rs` (now `leading_comments.rs` in `crates/source-reader/src/`), and
  `READING_THREAD_STACK_BYTES` in `snapshot_reader.rs` (now `THREAD_STACK_BYTES`)
- `JvmFileFacts`, `JvmImport`, `JvmType`, `JvmAnnotation`, `JvmFunction`, `JvmField`, `JvmTypeAlias`, `JvmExpression`,
  `JvmContextKind`, `JvmContext`, `JvmUseKind`, `JvmUse` and `to_use_place` in the source reader (now `FileFacts`,
  `ImportFact`, `TypeFact`, `AnnotationFact`, `FunctionFact`, `FieldFact`, `TypeAliasFact`, `Expression`, `ContextKind`,
  `ContextFact`, `OperationKind`, `OperationFact` and `to_operation_index` in `typed_languages/facts.rs`),
  `MAXIMUM_USES` and `USE_RESULT` (now `MAXIMUM_OPERATIONS` and `OPERATION_RESULT` there), `NewUse` and
  `FactBuilder.add_use` (now `NewOperation` and `add_operation` in `typed_languages/fact_builder.rs`), and
  `UseResolution` and `resolve_use` (now `OperationResolution` and `resolve_operation` in
  `typed_languages/value_typing.rs`)
- `packages/pipeline/inspections/jvmReadBaseline.test.ts` (now `inspectionSyntaxBaselineRefresh.test.ts`),
  `listFolderChain` and `isBelowFolder` in `packages/pipeline/inspections/packageManifestPaths.ts` (now in
  `folderChain.ts`), and `groupPackageChanges` in `packages/pipeline/inspections/packageChangeCandidates.ts` (now in
  `groupPackageChanges.ts`)
- `declared_names.rs`, `described_facts.rs`, `fact_builder.rs`, `facts.rs`, `file_links.rs`, `known_values.rs`,
  `link_index.rs`, `linked_rules.rs`, `loaded_relations.rs`, `name_roles.rs`, `packed_facts.rs`, `passed_rows.rs`,
  `performance_checks.rs`, `registered_workers.rs`, `resolved_values.rs`, `rule_files.rs`, `security_checks.rs`,
  `used_operations.rs`, `value_types.rs` and `value_typing.rs` in `crates/source-reader/src/php_syntax/`, each with its
  folder (now in `crates/source-reader/src/untyped_languages/`, which Ruby shares), `file_links/request_lines.rs`,
  `link_index/declared_attributes.rs` and `link_index/named_classes.rs` in `php_syntax/` (now in
  `php_syntax/php_language/`), `performance_checks/database_checks.rs` in `php_syntax/` (now `loop_queries.rs` and
  `unlimited_reads.rs` in `untyped_languages/performance_checks/`), and `repository_map/php_references.rs` with
  `add_php_references` and `PhpLinkInput` (now `repository_map/untyped_references.rs` with `add_untyped_references` and
  `UntypedLinkInput`)
- `PhpFileFacts`, `PhpImport`, `PhpType`, `PhpTypeKind`, `PhpAttribute`, `PhpFunction`, `PhpProperty`, `PhpConstant`,
  `PhpContext`, `PhpOperation` and `PhpExpression` in the source reader (now `FileFacts`, `ImportFact`, `TypeFact`,
  `TypeKind`, `AttributeFact`, `FunctionFact`, `PropertyFact`, `ConstantFact`, `ContextFact`, `OperationFact` and
  `Expression` in `untyped_languages/facts.rs`), `pack_php_facts` and `unpack_php_facts` (now `pack_file_facts` and
  `unpack_file_facts` in `untyped_languages/packed_facts.rs`), `LinkIndex.lower_name` and `LinkIndex.find_lower_name`
  (now `name_key` and `find_name_key` in `untyped_languages/link_index/names.rs`), and `PhpRuleFiles` (now `RuleFiles`
  in `untyped_languages/rule_files.rs`)
- `packages/pipeline/inspections/phpRouteList.ts` (now `routeLists.ts`), and `hasInspectableExtension` in
  `packages/pipeline/inspections/inspectionFileRules.ts` (now `hasInspectableName` in the same module)
- `api/topic/saveTopic.ts` (now `api/topic/createTopic.ts` and `api/topic/updateTopic.ts`); `loadAdminInspectionContext`
  and `loadAdminInspections` in `api/adminInspectionWeeks.ts` (now with `loadAdminInspectionsPage` in
  `api/adminInspections.ts`); `loadAdminUsers` and
  `loadAdminTeams` in `api/adminConsole.ts` (removed)
- `subscribeToChannel` and `addSubscriberReconnectListener` in `packages/db/redis.ts` (now
  `packages/db/redisSubscriptions.ts`); `dailyTopicIdsWithinLimit`, `loadDailyTopicsWithinLimit`,
  `loadDailyTopicsForOwners`, `loadDailyTopicIdsForOwners`, `loadRemainingScansForOwners`, and `toOwnedDailyTopicFilter`
  in `packages/db/quotas.ts` (now `packages/db/dailyTopicLimits.ts`); `setFeaturedOrder` in
  `packages/db/featuredOrder.ts` (now `setFeaturedOrders`)
- `apps/api/inspection/inspectionMonthCost.ts` with `toInspectionCostSince` (now `toTopicCostSince` in
  `packages/db/topicMonthCosts.ts`), `toLastCompletedScans`, `toScheduledTopicFilter` and `frequencyWindowMs` in
  `apps/worker/scheduledTopicFilter.ts` (now `loadScanTopicScheduleRows` and `toScheduledTopicSlots` there),
  `loadScheduledTopicIds` in `apps/worker/scheduledTopicPages.ts` (now `loadScheduledTopicSlots`),
  `INSPECTION_WEEK_OPTIONS` in `packages/core/lib/inspectionScheduleField.ts` (now `WEEK_OF_MONTH_OPTIONS` in
  `packages/core/lib/topicSchedule.ts`), `INSPECTION_DAY_OPTIONS` there (now `DAY_OF_WEEK_OPTIONS` in
  `topicSchedule.ts`), `toScheduledTimeLabel` in `apps/api/topic/helpers.ts` (now `toScheduledTimeWithoutSeconds`),
  `toMonthlyScheduledMoment` in `packages/contracts/inspectionSchedule.ts` (removed), `toScheduleLabel` in
  `packages/core/lib/labels.ts` (now `toScheduleSentence` in `packages/contracts/scheduleLabels.ts`), `toTimeLabel`
  there (now `toTwelveHourTimeLabel` in `packages/contracts/scheduleLabels.ts`),
  `comparableInspections`, `completedInspectionCost`, `completedCostsCents` and `projectInspectionBytes` in
  `packages/contracts/inspectionSchedule.ts` (now `comparableInspectionCosts`, `succeededInspectionCost`,
  `succeededCostsCents` and `toProjectedSubjectBytes` in `packages/contracts/inspectionEstimates.ts`), and `toEstimate`
  in `packages/contracts/inspectionSchedule.test.ts` (now `toTestInspectionEstimateCents` in
  `packages/contracts/inspectionEstimates.test.ts`)
- `isPlaceholder`, `isNamedSecret`, `isNameInCode`, `isAboutPasswords`, `toEntropyBits`, `PLACEHOLDER_PATTERN` and
  `PHP_VARIABLE_PATTERN` in `packages/pipeline/inspections/secretValues.ts` (now `namedSecrets.ts`),
  `toConnectionPassword` in `secretValues.ts` (now `findConnectionPasswords` in `connectionPasswords.ts`), and
  `createLiteralRangeReader` in `namedSettings.ts` (now `literalRanges.ts`), and `JOINED_NAME_SETTING_PATTERN` in
  `fileTypeSettings.ts` (now `PROPERTY_PATTERN` and `YAML_SETTING_PATTERN`)
- `isInspectableFile`, `skipReason`, `isAdditionalPolicyPath` and `isGuideCandidate` in
  `packages/pipeline/inspections/inspectableFiles.ts` (now in `inspectionKindFiles.ts`, where `skipReason` is
  `findSkipReason`), `addChangelog` and `readPublishedChangelog` in `packageUpstreamEvidence.ts` (now
  `packageChangelog.ts`), and `sourceReaderPackageManifest`, `SourceReaderPackageManifest`, `DotnetBuildFile`,
  `GradleBuild` and `MavenPom` in `packages/contracts/sourceReader.ts` (now `sourceReaderManifests.ts`)
- `ListedItems` and `PackageCallSite` in `crates/source-reader/src/read_result.rs` (now `ListedPart` in
  `read_result/listed_parts.rs`, and `read_result/package_call_sites.rs`), and `read_script`, `read_package_manifest`
  and `read_jvm_build_file` in `file_reader.rs` (now `file_reader/script_files.rs` and `file_reader/manifest_files.rs`)
- `packages/pipeline/packageSkills/npmSkillPackage.ts` moved to `packages/pipeline/packageSkills/skillPackageReleases.ts` when other registries joined npm.
- `recoverSkillExtractions` and `collectSkillEvidence` in `packages/pipeline/packageSkills/extractSkillEntries.ts` (now
  in `startSkillExtractions.ts` and `collectSkillEvidence.ts`), and `publicGuideLinks` (now `loadPublicSourceUrls` in
  `loadSkillEvidence.ts`)
- `hasNamedRelease` in `packages/pipeline/packageSkills/` (now `findSectionRelease`), `readSkillEvidence` in
  `skillGuideSources.ts` (now `readGuidePage` in `readGuidePage.ts`), and `reopenSkillGuideJobs.ts` with
  `REOPENED_SKILL_JOB_IDS`, `UNREAD_CHANGELOG_GAP`, `unfinishedSkillJobFilter` and `repeatRefusedSkillRequests` (gone)
- `toArchitectureAndRecheckLimitCents` in `packages/pipeline/inspections/inspectionCost.ts` (now
  `toArchitectureAndCheckLimitCents`), and `architectureAndRecheckCentLimit` in `packages/contracts/inspectionKinds.ts`
  (now `architectureAndCheckMinimumCents`)
- `loadInspectionHistories` in `packages/db/inspectionEstimates.ts` (now in `packages/db/inspectionHistories.ts`)
- `INSPECTION_TOPIC_EDIT_REFUSAL`, `isInspectionTopicSettingsEdit` and `isInspectionTopicUpdateChange` in
  `apps/api/topic/inspectionTopicEdits.ts` (now the kind's `fixedSettings` in `packages/contracts/topicKinds.ts` and
  `toFixedSettingRejection` in `apps/api/topic/fixedTopicSettings.ts`), `checkInspectionTopicEdit` there (now
  `checkInspectionVisibility`), `apps/api/topicPost/linkTopicPostImage.ts` (now
  `packages/pipeline/topicPosts/linkTopicPostImage.ts`), `toStrictImageModeration` in `apps/api/moderation.ts` (now
  `packages/pipeline/strictImageModeration.ts`), and `failingTopicMemoryStartTestFixtures.ts` in
  `apps/worker/workflows/` (now `failingChildStartTestFixtures.ts`)
- `ownerId` of `inspections` and `podcastEpisodes` in `packages/db/schema/` (now `billedUserId`, on the same `owner_id`
  columns)
- `fetchAdminRolePickerUsers` in `packages/client/billingClient.ts` (now `fetchUserSearchPage`), `AdminRolePickerUser`
  and `AdminRolePickerPage` in `packages/contracts/admin.ts` (now `SearchedUser` and `UserSearchPage`), and
  `ROLE_PICKER_PAGE_SIZE` in `apps/api/adminConsoleRoute.ts` (now `USER_SEARCH_PAGE_SIZE`)
- `toTopicBylineLabel`, `toTopicSettingsTitle`, `toTopicOwnerLabel`, `toTopicKindLabel`, `toPodcastEpisodeKindLabel`,
  `toTopicInfoTitle`, `toTopicPostsTitle`, `toTopicPostsEmptyText`, `toInspectionIssueHeading` and
  `opensTopicEditFormDirectly` in `packages/core/lib/inspectionTopicPage.ts`, `toTopicNotesTitle` in
  `packages/contracts/topics.ts`, `toTopicPodcastName`, `TOPIC_VIDEO_SECTION_TITLE`,
  `PODCAST_EPISODE_VIDEO_SECTION_TITLE`, `toTopicVideoSectionTitle` and `toPodcastEpisodeVideoSectionTitle` in
  `podcastEpisodeCopy.ts`, `TOPIC_FINDING_NOTE_TOOLTIP` and `toTopicFindingLabels` in `topicFindingCopy.ts`,
  `STOP_SCAN_LABEL` and `SCAN_RUNNING_LABEL` in `labels.ts`, `toTopicWidgetDialogTitle` in `topicWidget.ts`, and
  `toScanHistoryCopy` in `TopicMemoriesDialog.tsx` (now fields of `TOPIC_KIND_DEFINITIONS` in
  `packages/contracts/topicKinds.ts`)
- `toTopicFeedKind` and `TOPIC_FEED_SELECTIONS` in `packages/contracts/topics.ts` (now the kind's `topicFeedKind`),
  and `toKeptTopicFeedKind` in `packages/core/lib/searchResultKindCards.ts` (now `toTopicFeedKindsQuery`)
- `isInspectionTopic` in `packages/core/lib/inspectionTopicPage.ts` (now in `packages/contracts/topicKinds.ts`), and
  `RepositoryUnavailableRejection` and `SecurityVisibilityRejection` in `apps/api/topic/inspectionTopicEdits.ts` (now
  `InspectionVisibilityRejection`)
- `loadInspectionMediaOwnerId` in `packages/db/inspectionMedia.ts` (now `loadInspectionMediaBilledUserId`),
  `CustomerGrant` in `packages/db/inspectionExecution.ts` (now `CustomerInspectionGrant` in `inspectionBillingPin.ts`),
  `priorInspectionNotes` in `packages/pipeline/inspections/inspectionReadHistory.ts` (now `listPriorModuleNotes` in
  `inspectionModuleNotes.ts`), and `remainingPlatformDollars` in `inspectionProgress.ts` (now
  `lowerInspectionReservation`)
- `incompleteSkillAnswer` in `packages/pipeline/packageSkills/skillGuideReads.ts` (now `isIncompleteSkillResponse`),
  `SearchResult` in `apps/api/mcp/results.ts` (now `SearchFindingsResult` in `findingResults.ts`), `SocialTopic` in
  `apps/api/social/socialTargets.ts` (now `NamedTopic`), and `downloadTextFile` in `apps/web/src/lib/utils.ts` (now
  `downloadMarkdownFile` in `markdownFile.ts`)
- `toInspectionFindingTitle` in `packages/core/lib/inspectionTopicPage.ts` (now `toInspectionIssueTitle` in
  `packages/contracts/inspectionFindings.ts`)
- `isUnknownGoModule` in `packages/pipeline/inspections/goModuleProxy.ts` (now `isUnknownPackageError`
  in `packageRegistryFetch.ts`), `skillReviewIdentity` in `inspectionSkillHistory.ts` (now `loadSkillReviewIdentities`),
  `skillReviewScope` in `reviewInspectionSkills.ts` (now `toSkillReviewScopes`), and `limitVersionNotes` in
  `packageChangelog.ts` (gone)
- `skillGuideBudget` in `packages/pipeline/packageSkills/skillGuideReads.ts` (now `SKILL_GUIDE_BUDGET_DOLLARS` in
  `packages/contracts/packageSkills.ts`)
