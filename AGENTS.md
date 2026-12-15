# CarlNotes agent guide

## Module map

Workspaces are `apps/*` and `packages/*`. An app imports packages and never another app, except that `@carlnotes/client`
and `apps/web` import `AppType` and the auth type from `@carlnotes/api` as types only. A package imports only the
packages before it in its chain: `contracts` → `client` → `core` (universal, with `nightshift` standing apart as the
design system) and `server` → `db` → `emails` → `models` → `pipeline` (server). A server package may import a universal
one.
`scripts/check-package-boundaries.ts` enforces the order in preflight.

Apps, the deployable entry points:

- `apps/web/` — the TanStack Start app: the file routes under `apps/web/src/routes/`, the pages they render, components,
  providers, and the DOM-bound hooks, lib, and stores. A public page renders on the server for a visitor and a crawler.
  The sign-in pages, a route behind sign-in, and every route when the request brings a session cookie render in the
  browser. Its Storybook, the Nightshift component browser, builds to static files the api serves at `/nightshift`,
  and its MCP Apps views build to two scripts and one stylesheet, which the api writes into each MCP view's html.
- `apps/api/` — the Hono server: routes, authorization, billing, chat rooms, tasting notes, teams, invites, share cards,
	  sender-only Personal sources and account-scoped agent routes under `personalSources/`, Topic Posts under
	  `topicPost/`, the Topic Widget's page and resize script under `topicWidget/`, the news under `news/`, a podcast
	  episode's film beside it under `podcast/`, the Dashboard pages' reads under `dashboard/`, inspection Topics, their
	  Inspection Findings, and Fix Prompts under `inspection/`, the site search, page head data, viewer and listener
	  counts, the MCP server and its MCP Apps views, and the document routes (public inspection badges, the sitemap, the
	  feeds, the llms files, the IndexNow key, and security.txt). Two services start its one entry: `app`, and `web` under
	  the process name `web` (`bun run web`), which the public domain's path routes send the pages, documents, and public
	  images to.
- `apps/worker/` — the Temporal worker, its workflows and their activities under `workflows/`, an Inspection's
  among them, the scheduled sweep, the monthly budget reset, the docs embed, the nightly dashboard
  snapshots, and the modules only the sweep reads.
- `apps/docs/` — the Starlight docs site, built to static files the api serves at `/docs`, with the architecture, development services, deployment, design, and release notes guides beside it.
- `apps/mobile/` — the Expo app: CarlNotes for iOS and Android on a development build, with the routes under
  `apps/mobile/app/`, the Nightshift theme through Uniwind, its implementations of the Nightshift component contracts
  with an on-device Storybook in development builds, and EAS Build and Update. It depends on the universal packages
  alone, stays out of the production image, and its native Topic-note routes and account-owned drafts, and its accessibility bar live in its AGENTS.md.

Packages, private `@carlnotes/<name>` workspaces that export source, in dependency order:

- `packages/contracts/` — the zod contracts and request payloads, enums, plans, Source definitions, and the other
  universal modules every workspace may import.
- `packages/client/` — the typed api clients. An app configures the base url and how an error shows.
- `packages/core/` — the DOM-free lib, stores, hooks, and React components that web and mobile share. Portable
  components compose platform adapters; DOM elements and native controls stay in their apps.
- `packages/nightshift/` — Nightshift, the design system: every color token, the radius scale, the elevation, the
  fonts, and the type roles in TypeScript, the email values, the `cn` class merge, Carl and Vienna's shared portraits,
  the coffee mug and the sign-in
  providers' icons both apps draw, the component contracts under `components/` that each app's implementation builds
  on, and the `tokens.css`, `mcpViewTokens.css`, `uniwind.css`, and Figma files written from the tokens.
- `packages/server/` — env settings, monitoring, analytics, hmac, retry, concurrency, and the public fetch: everything
  that reads `Bun.env` or a server SDK.
- `packages/db/` — Drizzle schema, migrations, quotas, the Redis store, object storage, and the job lease. Neon
  Postgres, Redis, and R2.
- `packages/emails/` — the react-email templates, the send every email goes through, and unsubscribe.
- `packages/models/` — LiteLLM, the model roles, budgets, moderation, telemetry, speech, transcription,
  ffmpeg, and the prompts under `prompts/`.
- `packages/pipeline/` — the scan pipeline: ingesters, review, chat replies and retrieval, attachments, link previews,
	  private Personal sources confirmation and Topic matching under `personalSources/`,
  the podcast episode, its film render, offline video scenes and fixed-input benchmark under `topicVideo/`, the images of a Resource's page that its
  films show under `resourceImages/`, what follows a Topic Post's publish under
  `topicPosts/`, an Inspection's repository reader, snapshot, finder, rechecks, and comparison under `inspections/`,
  the topic image render, the card and cover drawing with its fonts under `assets/fonts/`, and the
  Temporal client.

Beside them at the root:

- `scripts/prepare-smoke-database.ts` — `bun run db:prepare:smoke` migrates the Smoke workflow's isolated database
  and seeds the Topic Findings and vectors used by chat and search checks.
- `server.json` — the remote MCP Registry manifest for `com.carlnotes/carlnotes` at `https://carlnotes.com/mcp`.
  Validate it with the official `mcp-publisher validate server.json`. Namespace proof and publication stay manual.
- `infra/` — the service configs the app runs beside: litellm, the Northflank pipelines, and the cloudflared
  dev tunnel for Sign in with Apple's callback and Resend's inbound webhook.
- `content/blog/` — the blog posts `apps/api/content.ts` serves.
- `dependency-advisories.json` — the reviewed allowlist of high and critical advisories that do not apply, each with
  its GHSA id, package, reason, and review date. `bun run check:advisories` reads it in CI's `advisories` job.
- `patches/` — the dependency patches `bun install` applies, named in the root package.json's `patchedDependencies`.
- `evals/` — the evals that measure the model-facing prompts, their graders, and the review pipeline, one folder each,
  the inspection findings eval under `inspection-findings/` with its fixture repositories, including `model-calls` and `worker-deploys`, and its pinned `--dogfood-carlnotes` check,
  and `evalHarness.ts`, which the promptfoo evals share. They make real model calls, so no eval runs in `bun test`.
  The Evals workflow runs the promptfoo evals in CI, report-only.
- `contracts/` — the frozen api contracts: `<app-version>.json`, every route the mobile app reaches at that version as
  standalone JSON Schema, written by `bun run contract:freeze`, and `releases.json`, the app versions submitted,
  released, or retired. `scripts/check-contract-freeze.ts` fails preflight on an api change an unretired snapshot
  could not read or send.
- `ui-tests/` — the visual UI checks: the selection of the stories that a push reaches, the web stories' image captures
  in the pinned capture container, their comparison with the approved baselines, the report, and the approval command,
  which writes the baselines to `ui-tests/baselines/`. The UI tests workflow runs them after a push, nightly, and by
  hand, report-only. Its unit tests run in `bun test`, and none of them captures a story.

Each app and package has its own AGENTS.md with entry points, layout, and commands.

## Routing table

| Task | Open | Skill | Skip |
|---|---|---|---|
| New or changed ingester | `packages/pipeline/ingest/` (`ingester.ts` is the interface) | ingester-authoring | `apps/api/`, `apps/web/` |
| Model-facing prompt | `packages/models/prompts/*.md` + its thin builder | prompt-authoring | everything outside `packages/models/prompts/` and the builder's own folder |
| Schema or migration | `packages/db/schema/<domain>.ts`, then `bun run db:generate` | domain-model | `packages/db/migrations/` (generated) |
| UI screen or component | `apps/web/src/routes/` for the route and its head, `apps/web/src/pages/`, `apps/web/src/components/<area>/`; the Storybook MCP server's catalog (`bun run dev:storybook`) before writing a component; a story beside every primitive and shared component | jsx-conventions | `apps/api/`; the request and response types are in `packages/contracts/` (`payloads.ts`, `topicPayloads.ts`, and the contracts) |
| Topic image, home card, home topic, or home podcast episode | `packages/contracts/topicImages.ts`, `packages/contracts/home.ts`, `packages/pipeline/topicImages/`, `apps/worker/workflows/renderTopicImage.ts`, `apps/api/topic/topicImagesRoute.ts`, `apps/api/home/`, `packages/core/components/TopicImage.tsx`, `TopicImageLink.tsx`, `TopicCard.tsx`, `PodcastEpisodeCard.tsx`, `TopicImageEditor.tsx` with both apps' adapters | domain-model, jsx-conventions | `packages/db/migrations/`; the podcast cover beyond `packages/pipeline/podcastCover.ts` |
| Design token, type role, or email color | `packages/nightshift/` (`colors.ts`, `radius.ts`, `elevation.ts`, `typography.ts`, `email.ts`), then `bun run nightshift:write` | — | `packages/nightshift/tokens.css`, `packages/nightshift/mcpViewTokens.css`, and `packages/nightshift/figma/` (generated) |
| Shared component contract, or a variant of one | `packages/nightshift/components/<name>.ts`, then both implementations at `apps/web/src/components/primitives/<name>.tsx` and `apps/mobile/src/components/primitives/<name>.tsx` with their stories | jsx-conventions | every other component; `bun scripts/check-component-parity.ts` names a missing implementation |
| Unchecked image, image moderation, or an admin's Reset avatar and Regenerate | `packages/pipeline/uncheckedImages.ts`, `uncheckedImageChecks.ts`, `publishedUncheckedImages.ts`, `packages/db/uncheckedImages.ts`, `packages/db/schema/uncheckedImages.ts`, `packages/db/avatars.ts`, `packages/models/moderation.ts`, `apps/api/moderation.ts`, `apps/api/uncheckedImageOverlays.ts`, `apps/api/topic/serveImageFile.ts`, `apps/api/avatarsRoute.ts`, `apps/api/report/`, `packages/contracts/uncheckedImages.ts`, `packages/core/lib/uncheckedImageCopy.ts`, `packages/core/components/UncheckedAvatarLine.tsx`, `apps/mobile/src/apiImages.ts`, `apps/worker/schedule.ts` | domain-model, jsx-conventions | `packages/db/migrations/` |
| Reaction, comment thread, or admin block | `apps/api/social/`, `apps/api/adminBlocks.ts`, `packages/contracts/social.ts`, `packages/contracts/socialText.ts`, `packages/db/schema/social.ts`, `packages/db/socialLimits.ts`, `packages/db/sharedComments.ts` | domain-model | `apps/worker/` except the notifications email step; `packages/pipeline/` beyond `review/`, `podcast/podcastEpisodeSharedComments.ts`, and `personalSources/linkQueue.ts` |
| Topic Post, a link Topic Post, its editor, its image, or the Topic Posts section | `apps/api/topicPost/`, `packages/contracts/topicPosts.ts`, `packages/core/components/TopicPost*.tsx`, `LinkPreviewCard.tsx`, `packages/core/hooks/useTopicPostSave.ts`, `useTopicPostLink.ts`, `useNewTopicPost.ts`, `packages/core/lib/topicPosts.ts`, `linkTopicPosts.ts`, `topicPostTakes.ts`, `topicPostWriteFailures.ts`, `packages/core/stores/createdTopicPostStore.ts`, `openedTopicPostStore.ts`, `packages/pipeline/topicPosts/`, the page screen and safety judgment in `packages/pipeline/review/resourceScoring.ts`, `apps/worker/workflows/publishTopicPost.ts`, `apps/web/src/components/topicPost/`, `apps/web/src/pages/TopicPostPage.tsx`, `apps/mobile/src/components/topicPost/` | domain-model, jsx-conventions, prompt-authoring | `packages/db/migrations/`; `apps/api/note/` beyond the shared `apps/api/noteHtml.ts` |
| Topic Post Discussion, or a question asked from a Topic Post's page | `packages/contracts/topicPostDiscussions.ts`, `apps/api/topicPost/topicPostDiscussionsRoute.ts`, `packages/pipeline/topicPosts/topicPostDiscussions.ts`, `topicPostDiscussionAudio.ts`, `topicPostDiscussionScript.ts`, `apps/worker/workflows/recordTopicPostDiscussion.ts`, `packages/core/components/TopicPostDiscussionCard.tsx`, `packages/pipeline/chat/retrieveTopicPost.ts`, `topicPostQuestionPrompt.ts`, `apps/api/chat/chatTurnAnswer.ts`, `packages/core/stores/topicPostChatStore.ts`, `packages/core/components/TopicPostTag.tsx` | domain-model, prompt-authoring, jsx-conventions | `packages/db/migrations/`; the podcast episode's own recording beyond `packages/pipeline/podcast/podcastEpisodeAudio.ts` and the shared player |
| Suggested Reply, the line an empty private chat box suggests | `packages/pipeline/chat/suggestedReply.ts`, `packages/models/prompts/suggest-reply.md`, `packages/contracts/suggestedReplies.ts`, `apps/api/chat/chatTurnStream.ts`, `packages/server/suggestedReplySettings.ts`, `packages/client/chatClient.ts`, `packages/core/hooks/useSuggestedReply.ts`, `packages/core/lib/chatCopy.ts`, `apps/web/src/components/chat/ChatComposer.tsx`, `useComposerSuggestedReply.ts`, `apps/mobile/src/components/chat/ChatComposer.tsx`, `suggestedReplySwipe.ts`, `evals/suggested-replies/` | domain-model, prompt-authoring, jsx-conventions | `packages/db/migrations/`: nothing about a suggestion is stored |
| News, the day's recap, or a Comment Mention | `apps/api/news/`, `packages/db/topicUpdatesScope.ts`, `packages/db/recentUpdatesVideo.ts`, `packages/pipeline/podcast/recentUpdatesVideoRecording.ts`, `packages/contracts/topicUpdates.ts`, `packages/client/topicUpdatesClient.ts`, `packages/core/hooks/useTopicUpdates.ts`, `useTopicUpdatesList.ts`, `packages/core/lib/newsEvents.ts`, `packages/core/components/TopicUpdatesList.tsx` with both apps' `components/social/TopicUpdatesList.tsx`, `apps/api/topic/updatesRecap.ts`, `apps/api/social/commentMentions.ts`, `commentMentionsRoute.ts`, `packages/db/unseenCommentMentions.ts`, `packages/contracts/commentMentions.ts`, `packages/core/stores/commentMentionStore.ts`, `packages/core/components/CommentMentionBadge.tsx`, `CommentMentionList.tsx` | domain-model, jsx-conventions | `packages/db/migrations/` |
| A Dashboard, which copy calls Specials, its charts, daily counts, snapshots, AI summary, or share image | `packages/contracts/dashboards.ts`, `packages/core/components/Dashboard.tsx`, `packages/core/lib/dashboardCharts.ts`, `dashboardMapPins.ts`, `wordCloud.ts`, `apps/web/src/components/dashboard/`, `apps/web/src/pages/DashboardPage.tsx`, `apps/api/dashboard/`, `apps/api/requestPlace.ts`, `packages/db/dailyCountBuffer.ts`, `packages/db/schema/dailyCounts.ts`, `dashboards.ts`, `apps/worker/saveDailyCounts.ts`, `apps/worker/workflows/buildDashboardSnapshots.ts`, `apps/worker/dashboards/`, `packages/pipeline/dashboardAiSummary.ts`, `dashboardShareImage.ts`, `dashboardRebuild.ts`, `apps/api/mcp/dashboardTool.ts`, `apps/web/src/mcpViews/DashboardMcpView.tsx`, `apps/mobile/src/components/dashboard/` | domain-model, jsx-conventions, prompt-authoring | `packages/db/migrations/` |
| Weekly and Daily Specials at `/specials` and `/specials/day` | `packages/contracts/platformDashboard.ts`, `apps/worker/dashboards/platformDashboard.ts`, `apps/api/dashboard/platformDashboardRoute.ts`, `packages/core/hooks/usePlatformDashboard.tsx`, `apps/web/src/pages/PlatformDashboardPage.tsx`, the Expo `PlatformDashboardScreen` | domain-model, jsx-conventions, prompt-authoring | `packages/db/migrations/` |
| A page read or its visitor copy | `packages/contracts/pageReads.ts`, `packages/client/pageReadClient.ts`, the page read beside each page's route in `apps/api/` (`profilePageRead.ts`, `topic/topicPageRead.ts`, `podcast/podcastEpisodePageRead.ts`, `topicPost/topicPostPageRead.ts`, `team/teamPageRead.ts`, `dashboard/dashboardPageRead.ts`), `packages/db/visitorPageCaches.ts` | domain-model | `packages/db/migrations/` |
| Tasting note or sync change | `apps/api/note/`, `apps/web/src/components/note/`, `packages/core/hooks/` | domain-model | `apps/worker/`, `packages/pipeline/` |
| API route or permission | `apps/api/<domain>/`, `apps/api/authorization.ts` | domain-model | `apps/worker/`; `packages/pipeline/` and `packages/models/` beyond the modules the route imports |
| Temporal workflow change | `apps/worker/workflows/`, `apps/worker/temporal.ts`, `apps/worker/temporalWorkers.ts`, the queue group's `apps/worker/mainWorkers.ts`, `topicVideoWorkers.ts`, or `inspectionWorkers.ts` | — | `apps/web/`, `apps/api/` route files |
| Email template or send | `packages/emails/*.tsx`, `packages/emails/email.ts`, `packages/pipeline/notify.ts` | — | `apps/web/` |
| Release notes | `apps/api/releases.ts`, the convention in `apps/docs/release-notes.md` | domain-model, write-docs | `apps/web/` except the footer link |
| Docs page | `apps/docs/src/content/`, its shared pieces in `apps/docs/src/components/`, the video plugin `apps/docs/src/topicTutorialVideoPlugin.ts`, then `bun run docs:embed` | write-docs | `apps/docs/dist/` (built) |
| Eval work | `evals/README.md`, `evals/evalHarness.ts`, `evals/evalChecks.ts`, `evals/<eval>/`, `.github/workflows/evals.yml` | prompt-authoring | app modules except the function the eval calls |
| Podcast episode, player, feed, or cover | `packages/pipeline/podcast/`, `apps/worker/workflows/recordPodcastEpisode.ts`, `apps/api/podcast/`, `apps/api/share/podcastFeed.ts`, `packages/pipeline/podcastCover.ts`, `packages/pipeline/podcastCoverRows.ts`, `packages/pipeline/cardElementPngProcess.ts`, `packages/models/speech.ts`, `packages/contracts/podcastEpisodes.ts`, `packages/server/podcastEpisodeSettings.ts`, `packages/server/podcastCoverPaths.ts`, `apps/web/src/components/podcast/`, `apps/web/src/pages/PodcastEpisodePage.tsx` | domain-model, prompt-authoring | `packages/db/migrations/` |
| Film (a Topic Video), its render, player, or backfill | `packages/pipeline/topicVideo/`, `packages/pipeline/resourceImages/` for the Resource Images a chapter shows, `packages/pipeline/cardElementPng.ts`, `apps/worker/workflows/renderTopicVideo.ts`, `backfillTopicVideos.ts`, `scripts/backfill-topic-videos.ts` (`bun run films:backfill`), `scripts/backfill-topic-video-image-sizes.ts` (`bun run films:backfill-image-sizes`), `apps/api/podcast/topicVideoRoutes.ts`, `topicVideos.ts`, `packages/contracts/topicVideoWork.ts`, `packages/core/components/TopicVideoPlayer.tsx`, `TopicVideoSection.tsx`, `TopicVideoDialog.tsx`, `UnpublishedPodcastEpisodeCard.tsx` for the card while a film renders, `packages/core/lib/topicVideoDisplay.ts`, `packages/core/hooks/useTopicVideoRenderingPoll.ts`, `apps/web/src/stores/topicVideoElement.ts`, `apps/mobile/src/topicVideoAdapter.ts` | domain-model, prompt-authoring, jsx-conventions | `packages/db/migrations/`; the podcast episode's recording beyond the audio and script the film reads |
| Mobile screen or setup | `apps/mobile/app/` for the routes, `apps/mobile/src/` for the app's own logic, `packages/nightshift/uniwindCss.ts` for the theme, the accessibility bar in `apps/mobile/AGENTS.md` | jsx-conventions | `apps/api/`; every `@carlnotes` package outside the universal four — the boundary check enforces it |
| Push notification, push device, or the Notifications section | `packages/pipeline/pushNotify.ts`, `pushDelivery.ts`, `pushReceipts.ts`, `pushWorkflows.ts`, `packages/server/expoPush.ts`, `apps/worker/workflows/sendPushNotifications.ts`, `apps/api/pushDevices.ts`, `packages/db/schema/pushDevices.ts`, `apps/mobile/src/push*.ts`, `apps/mobile/src/components/push/`, `packages/core/components/NotificationsSection.tsx` | domain-model | `apps/web/` beyond the `Switch` account field element |
| MCP tool, MCP view, Topic Tool, or the Add to AI dialog | `apps/api/mcp/`, `apps/api/tool/`, `apps/web/src/mcpViews/`, `packages/contracts/mcpViews.ts`, `apps/web/src/components/common/AddToAiDialog.tsx` | domain-model | `apps/worker/`; `packages/pipeline/` and `packages/models/` beyond `budget.ts` and the modules the tool imports |
| Inspection, Inspection Finding, or Fix Prompt | `packages/contracts/inspections.ts`, `inspectionFindings.ts`, `inspectionRepositories.ts`, `fixPrompts.ts`, `inspectionWork.ts`, `packages/db/schema/inspections.ts`, `packages/db/schema/fixPrompts.ts`, `packages/pipeline/inspections/` with its field notes in `updateInspectionFieldNotes.ts`, its Quality rulebook in `inspectionRulebook.ts`, its isolated Quality reader in `qualityReaderChild.ts`, its isolated Security reader in `securityReaderChild.ts` with the sink checks in `securityStaticChecks.ts` and the secret redaction in `secretValues.ts`, its finding titles in `writeInspectionFindingTitles.ts`, the shared finding pass in `inspectionFinder.ts` with its prompts in `inspectionFindingPrompts.ts` and each subject session's whole-scope read in `inspectionSubjectContinuation.ts`, and Carl's ordering of up to 30 Performance issues and the code's ordering of all eligible Quality and Security issues in `rankInspectionFindings.ts`, `packages/models/prompts/inspection-field-notes.md`, `inspection-field-notes-background.md`, `inspection-finding-titles.md`, `inspection-finding-ranks.md`, `continue-inspection-subject.md`, `inspection-session-end.md`, the Security prompts `inspection-security-*.md`, `read-security-subject.md`, and `prepare-security-guidance.md`, `packages/pipeline/topicVideo/inspectionDiagrams.ts`, `inspectionCodeStills.ts`, `apps/api/inspection/` with the Audit log in `inspectionLog.ts`, the Binder in `inspectionFieldNotesPage.ts`, the findings reads in `inspectionFindingsRead.ts` over `inspectionFindingRows.ts`, and the Fix Prompt in `assembleFixPrompt.ts`, `assembleFixPromptExport.ts`, `fixPromptRead.ts`, `fixPromptFindingsRead.ts`, and `fixPromptRoute.ts`, `apps/api/mcp/inspectionTools.ts`, `fixPromptResults.ts`, `apps/worker/workflows/runInspection.ts`, `runInspectionActivities.ts`, `recordInspectionPodcastEpisode.ts`, the inspection service's `apps/worker/inspectionWorkers.ts`, `inspectionWorkerHash.ts`, and `inspectionsRelease.ts`, `packages/emails/inspection-email.tsx`, `inspection-notice-email.tsx`, `packages/client/inspectionClient.ts`, `fixPromptClient.ts`, `packages/core/components/NewInspectionDialog.tsx`, `InspectionFindingsList.tsx`, `InspectionTopicFindings.tsx`, `FixPromptDialog.tsx`, `evals/inspection-findings/`. Start `bun run eval:inspection-findings` before a change to an inspection prompt, the finding pass, or the model an inspection kind calls, and commit its score in that change | domain-model, prompt-authoring, jsx-conventions | `packages/db/migrations/`; the Scan pipeline's ingesters and review |
| Topic Widget, its embed route, resize script, or copy dialog | `packages/contracts/topicWidgets.ts`, `packages/core/lib/topicWidget.ts`, `packages/core/components/TopicWidgetDialog.tsx`, `CopyFormatsDialog.tsx`, `apps/api/topicWidget/`, the embed route in `apps/api/index.ts` and `apps/api/topic/topicPageRead.ts`, `apps/web/src/routes/embed.topics.$topicId.tsx`, `apps/web/src/pages/TopicWidgetPage.tsx`, `apps/web/src/components/share/TopicWidgetShareDialog.tsx`, `TopicShareOptions.tsx`, `apps/mobile/src/components/share/ShareTopic.tsx` | jsx-conventions, domain-model | `apps/worker/`, `packages/pipeline/` |
| UI test, image capture, or baseline approval | `ui-tests/AGENTS.md`, `ui-tests/<step>/`, `.github/workflows/ui-tests.yml` | — | `ui-tests/baselines/` images, `ui-tests/output/`; `apps/api/`, `apps/worker/` |

Domain vocabulary is canonical and enforced, so grepping a domain noun reliably finds its code.

## Never read

Generated or archived paths that burn context:

- `packages/db/migrations/` — generated SQL and snapshots; the schema is `packages/db/schema/`
- `apps/web/src/routeTree.gen.ts` — the route tree Vite generates from `apps/web/src/routes/`; the routes are the files
- `apps/web/dist/`, `apps/docs/dist/` — built web app, component browser, and docs output
- `packages/nightshift/tokens.css`, `packages/nightshift/mcpViewTokens.css`, `packages/nightshift/uniwind.css`,
  `packages/nightshift/figma/` — generated from the Nightshift TypeScript source
- `apps/mobile/uniwind-types.d.ts` — the class-name declarations Uniwind generates from the theme; the source is
  `packages/nightshift/uniwindCss.ts`
- `apps/mobile/.rnstorybook/storybook.requires.ts` — the stories index Storybook's Metro wrapper writes; the sources are
  the `*.stories.tsx` files
- `coverage/` — test coverage output
- `ui-tests/baselines/` — approved image captures, stored in Git LFS, and their manifests; `ui-tests/AGENTS.md`
  describes them
- `ui-tests/output/` — a UI test run's image captures, diffs, and reports
- `openspec/changes/archive/` — archived OpenSpec changes
- `.agents/skills/{ai-sdk,vercel-react-best-practices,web-design-guidelines,impeccable,ponytail}/` — vendored skills,
  loaded on demand
- `bun.lock`, `skills-lock.json` — lockfiles
- `node_modules/`

## Verification

`.codex/hooks.json`, `.claude/settings.json` and `.opencode/plugin/guardrails.mjs` share one check.
The [agent edit hooks](apps/docs/ai-scaffolding.md#edit-checks-for-coding-agents) and preflight run
`bash scripts/check-edits.sh`. Git selects tracked changes since the merge base with `origin/main` or local
`main` when no remote ref exists. The command includes untracked files that Git has not ignored.
CI supplies the pull request base or the commit before the push.

`bun run check` is the gate: Biome, adopted component conventions, the package boundary check, the dependency pin
check (`scripts/check-dependency-pins.ts`), the dead-code check (`bunx knip`), the component parity check against the
contracts and `apps/mobile/parity.md`, the client parity check against `apps/mobile/parity.md`, the purchase path
check (`scripts/check-purchase-paths.ts`) that keeps checkout and the portal out of the mobile app's reach, the
contract freeze check against `contracts/`, `tsc -b`, the Temporal workflow bundle check, the test suite, and the MCP
view tests, which run each MCP view in this machine's Chrome under the test host. Green before any hand-off.

The dependency pin check fails if `.bun-version` differs from the tag of the Dockerfile's `oven/bun` stages, or if a
root `patchedDependencies` key names a package version the lockfile does not install. It also fails if
`docker-compose.yml` runs another LiteLLM image, by tag or digest, than `infra/litellm/Dockerfile` starts from.
`bun run check:advisories` is not part of the gate: it asks the registry, so CI runs it in the `advisories` job. Its
rules are in `scripts/dependencyAdvisories.ts`, the pin check's are in `scripts/dependencyPins.ts`, and both checks
read the lockfile through `scripts/lockfile.ts`.

`scripts/check-component-conventions.ts` runs the focused convention in
[jsx-conventions](.agents/skills/jsx-conventions/SKILL.md). `componentConventionFiles.ts` owns the feature roots,
Nightshift mapping, exact compound exceptions, and six adopted files. `componentSyntax.ts` parses module-local TSX;
`componentConventions.ts` checks primary count/name and local props names. `componentConventionReport.ts` delegates
export purity, filename matching, and stable nested component identities to Biome through `biome.components.json`.
This syntax check does not resolve project types or arbitrary wrappers: unresolved identities require review and
fail strict selection. `bun run report:components` inventories legacy files without failing on findings;
`bun run check:components` enforces only the adopted set in preflight. Both fail on operational errors. Fixtures in
`componentConventions.test.ts` and `componentConventionsCli.test.ts` exercise syntax, real Biome rules, and exit codes.

Knip fails on a file, an export, a type, or a declared dependency that nothing uses. A file that only a script, a
`new URL(...)`, or a string loads is an entry point in `knip.jsonc`, with a comment that names its loader. An exception
names one item, never a glob, and an exception that matches nothing fails the check.

The component parity check also fails when both apps define a component file of one name, outside their primitives,
and either file does not import from `packages/core/components/<Name>.tsx` a value it renders or an `…Elements` adapter
type it implements. It fails on a primitive both apps keep without a Nightshift contract too. Either passes once the
`## Separately built components` table in `apps/mobile/parity.md` lists it with a kind (`platform API`,
`platform difference`, or `not yet shared`) and a reason, and a row fails once its pair is shared or its name is gone.

The package boundary check also fails on a third-party import its workspace does not declare, a value import of a dev
dependency in code the production image runs, and a package that the web app's `@carlnotes` packages import but
`apps/web` does not declare. The Docker build runs `bun run check:built-dependencies` after `build:ui`. It fails on a
package that the web server build leaves external but `apps/web` does not declare in `dependencies`.

## Rules (always-on)

- Mobile changes start with the matching web implementation and its Nightshift components. Reuse the existing
  component first; matching its appearance with separately maintained code is not component reuse. Extract portable
  components into universal packages so both apps consume one implementation; app-to-app imports remain forbidden.
  Before adding a mobile renderer, identify the concrete platform dependency that prevents reuse and check whether
  a small platform adapter resolves it. When a mobile renderer is necessary, keep it thin, compose existing mobile
  Nightshift components, and share the data, formatting, visibility rules, and state logic. Preserve the web's
  structure, controls, and behavior. Record actual component reuse separately from shared logic and platform replacements.
  A component both apps define under one name renders or adapts its same-name component in
  `packages/core/components/`, or `apps/mobile/parity.md` lists it under Separately built components with its kind and
  reason.
- Use the same domain terminology, component names, and filenames for corresponding web and mobile concerns.
  Keep framework-required routes and genuine platform differences. Document the reason when a counterpart needs
  a different name; avoid mobile-only synonyms for the same component or action.
- Mobile parity includes formatting, visibility, and styling. Compare rendered web and mobile states before hand-off.
  Check every section, action, badge, count, permission gate, and loading/empty/error state, plus typography, spacing,
  colors, icons, button variants, dividers, truncation, and overflow. Fix omissions without waiting for the user to
  identify them. A platform convention or accessibility need can justify an adaptation; implementation convenience
  cannot. Record the web references, necessary adaptations, and unverified gaps. Follow `apps/mobile/AGENTS.md`.
- Put a single-line `//` comment in imperative voice above each logical group of two or more statements.
  Every `.ts` file you add or change must pass `scripts/check-comment-groups.sh`. Keep consecutive statement
  lines without a comment to eight or fewer. Run `bash scripts/check-edits.sh` to check comments and workspace
  structure. The edit hooks and `bun run check` run this same command.
- A `package.json` lives at the root, in `apps/<name>/`, or in `packages/<name>/`, and in the inspection eval's fixture
  trees under `evals/inspection-findings/repositories/`, which no workspace reads. The module map above has the import
  order. A universal package (`contracts`, `client`, `core`, `nightshift`) depends only on universal packages and holds
  no Bun, Node, or DOM global. A module goes to the lowest package whose dependencies it needs, among the packages that
  import it. `scripts/check-structure.sh` and `scripts/check-package-boundaries.ts` enforce it.
- State lives in module scope behind exported functions, in a `packages/core/stores/` or `apps/web/src/stores/` module,
  or in a hook. Author a class only for an `Error` subclass, or for many instances with their own lifecycle that
  something outside holds. A single-instance class is a singleton, which is a module with extra steps.
- Domain nouns and rejected terms: the `domain-model` skill is the single source.
- Use `frequency` for how often a task runs. `scripts/scheduleTerminology.test.ts` checks source files, mobile contracts,
  docs, prompts and active OpenSpec changes in the test suite.
- Follow vs subscribe: the domain-model skill owns the rule. Copy says follow, identifiers say subscribe.
- Bash runs from the repo root: relative paths only, never prefix commands with cd. Scripts and hooks assume repo-root cwd.
- Diagnostic and probe commands must be static: never `$(...)`, backticks, `${...}` expansion, or `find -exec` —
  permission rules cannot auto-allow these, so every use prompts. Read files with the Read tool; extract JSON with `jq`,
  preferred over `python3 -c`.
- Never print secret values. Check presence with `grep -c '^NAME=' .env`; the agent shell has no Doppler-injected
  secrets, so verify env wiring by running the real command under `doppler run` and reading its output.
- Check `package.json` scripts before opening the README; the README's Development section explains them.
- Per-process scripts are `dev:<module>` / `build:<module>`; bare `dev` is the multi-process orchestrator, and no bare
  `build` exists — the Dockerfile runs the `build:<module>` scripts itself. When adding or changing package.json
  scripts, update the README Development section in the same change.
- A process started from outside the repo, a Northflank service, job, or cron, runs through a root script, never a
  file path, so moving a file changes only the script. Add the script in the same change as the process. The
  exceptions are the image's `CMD`, which the `app` service starts from and `bun run api` matches, and the worker in
  `smoke.yml`, whose env override has to follow `doppler run`. The `web` service starts through `bun run web`.
- Structure changes update the docs in the same change: a new, moved, renamed, or deleted folder, entry point, or script
  is included in the workspace's AGENTS.md, and in the root module map or routing table when it changes what they say.
- Thorough beats narrow scope. A fix, a split, or a follow-up the change can do now is done in the change, never
  deferred to "its own change" or a recommendation. Only work that needs the user's decision is left out, and it is
  named with the reason.
- Commits: ask first. "go ahead" at session start pre-approves commits for that session. Never push unless explicitly asked to.
  When asked to push, push to `main` unless the user names another destination. Fetch first and preserve existing
  remote commits; never force-push `main`.
- Ship via /ship. Archive OpenSpec changes with the CLI (`openspec archive <name> --yes`), never /opsx:archive.
  Claude Code's built-in ship skill shares the name, so `.claude/settings.json` turns it off under `skillOverrides`.
- Before any main-spec read, creation, update, or deletion, resolve the candidate path and every existing parent
  against the selected planning root's real `openspec/specs/` directory. Reject traversal and symlinks that escape
  that directory. Apply this check to generated OpenSpec workflows as well as direct file operations.

## Skills

Rules agents and reviewers must honor, source copies at `.agents/skills/`:

- domain-model: the canonical domain vocabulary and its rejected terms
- ingester-authoring: ingesters return Resources only, never Findings; idempotent by canonical URL; one failing Source
  never aborts a Scan batch
- prompt-authoring: model-facing prompts live as versioned markdown under `packages/models/prompts/` with frontmatter
  and `{{variable}}` bodies, loaded by thin builders; never inline string literals; Carl addresses a "reader" where the
  app's code says "user"
- code-style, jsx-conventions, git-discipline: shared readability and git rules
- write-docs: clear, persuasive prose for READMEs, design docs, proposals, PR descriptions, and release notes
- vendored guidance: vercel-react-best-practices, web-design-guidelines, ai-sdk, impeccable, ponytail
- generated OpenSpec planning: openspec-new-change, openspec-propose, openspec-ff-change,
  openspec-continue-change, openspec-update-change, openspec-explore, openspec-onboard
- generated OpenSpec delivery: openspec-apply-change, openspec-verify-change, openspec-sync-specs,
  openspec-archive-change, openspec-bulk-archive-change. The CLI owns these files; archive through `/ship`.

Personal sources items, private summaries, and annotations have no automatic expiry. Their content remains encrypted until explicit deletion. Released read contracts retain nullable expiry fields as null. Optional conversation URLs survive the MCP picker outside matching and open from the shared AI sender label; missing references remain plain labels.

Topic Memories use `packages/contracts/topicMemories.ts`, `packages/db/schema/topicMemories.ts`, and
`packages/pipeline/updateTopicMemories.ts`. The worker's `topicMemories.ts` runs the scan child and historical
backfill. The Brew diary opens the shared Journal through web and Expo adapters. The root commands are
`topic-memories:backfill`, `topic-memories:repair-dev`, `eval:topic-memories`, and `smoke:topic-memories`.

Run `bun run litellm:restart` to recreate the local model proxy after a configuration change.
`scripts/rotate-encryption-keys.ts` rotates encrypted records through `bun run encryption:rotate` in the selected
environment or `bun run encryption:rotate:prd` in production.

Every feature change updates [telemetry coverage](apps/docs/telemetry-coverage.md) with its PostHog events, error handling, traces, logs and measurements. Test each action on every supported client and its server outcome.
