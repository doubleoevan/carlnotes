# Approved Weekly and Daily Specials design

## Context

Use a dedicated public platform snapshot builder and the existing Specials chart components. Two windows need two public answers to “what did people read or play?” Neither answer needs a person, a Team, or an access decision for the reader.

At `499e64b3`, 36 TypeScript and TSX files under `apps`, `packages`, `scripts`, `evals`, and `ui-tests` mention the exact identifier `teamDashboard`, excluding generated files. Removing test and story files leaves **24**. That count includes route declarations, icon maps, fixtures, and scripts. In app and package sources, **15** non-test, non-story files directly compare `dashboardKind` with a kind literal, including one MCP smoke helper. **Nine** compare it directly with `teamDashboard`. The contracts, worker, API, MCP, and menu all interpret kinds.

The web charts load after hydration. Rendering the existing Dashboard body on the server supplies placeholders where a crawler needs links. The existing Brews News picker is defined in `packages/contracts/topicUpdates.ts` and exposed through each platform's `TOPIC_UPDATES_LIST_ELEMENTS`.

## Goals and boundaries

The platform Dashboard has its own page and screen, URL-driven window, and public data. On existing Brews News and Specials pages, CSS controls the pending note's space from first paint according to the browser's scripting mode. Hour, additional ranking signals, new chart designs, and an MCP extension are outside this change.

## Decisions

### Build and publish two platform snapshots

A fourth `DashboardKind` with a fixed subject would enter `dashboardKinds.map` in the user menu. It would also require handling in subject identity, public/full access, personal paths, the DB enum, paragraph inputs, and MCP. It would still need a window dimension. Choose a separate `platformDashboard` builder. Keep the three existing kinds, their subject-specific branches, their frozen responses, and both existing page components intact.

Add `platform_dashboard_snapshots` beside the subject snapshot schema. Keep one durable row per window, keyed by `week` or `day`. Store the last completed date, generation, summary, five selection series, content hash, and nullable paragraph with its input hash. A public read projects the requested selection. A missing or withdrawn body reads as empty. The database retains the generation across withdrawals.

Anchor both windows once with `toLastCompletedUtcDay`. Read eligible rows over fourteen completed UTC days for Week and its previous week. Day and its preceding day are subsets. Filter the rows **before** unioning viewer sketches or summing plays for each window. Reuse `toCountedItems`, `countRowGroups`, `toDashboardSeries`, `toRangeFirstDay`, and `toShownPlaces`. Give the series builder an optional list of trend ranges, defaulting to its current four. Pass just `[7]` or `[1]` for the platform Dashboard. Keep series bodies out of Temporal history.

Read the Topic's visibility and owning Team together. Require a public Topic and either a null owning Team ID or an owning Team with `isPublic`. A private owning Team excludes the Topic even when a public Team also holds it. A secondary holding relationship never multiplies rows or grants eligibility. Require the published Topic Post, published episode, and playable film as applicable. Reuse the same predicates for both windows and their comparison periods. The subject loader's current `isPublic` flag tests Topic visibility alone. The home page's minimum Findings count serves a different purpose. Neither is the platform Dashboard’s eligibility test.

Build once nightly, even on a quiet day, and coalesce change signals into one platform rebuild on the existing Dashboard queue. Reuse the worker's nightly start and rebuild entry points. Lock both rows in a fixed order and publish both windows in one transaction. Check the captured generation and last day under the lock. A withdrawal advances the generation and clears both bodies and paragraphs before regeneration. A publication advances the generation while keeping the last safe bodies readable. Guard paragraph writes by generation, window, date, and input hash. A late model response cannot restore withdrawn content.

Use the existing Dashboard cache-tag format with platform keys `dashboard:platformDashboard:week` and `dashboard:platformDashboard:day`. Match the two HTML paths and corresponding API reads explicitly. Clear the per-window visitor copy and purge the tag after a snapshot or paragraph publishes. Immediately clear and purge both on withdrawal using the existing deletion path. Include Topic visibility, moves and deletions, Team visibility and deletion, account deletion, publication and removal of descendants, and film availability. Team visibility edits currently clear the Team page and Team Dashboard directly. They require both platform Dashboard windows to be invalidated.

### Give each chart its own item picker

Use the existing Dashboard select in the controls row of each chart on web and mobile. Name each control for its chart, as Topic Specials does. Popular's picker sits beside the Brews News heading. Track the five choices by chart name using the existing Dashboard pattern. For example, a reader can compare Films in Popular with Podcast episodes in Slices while the other three charts still show Topics. Changing a picker refreshes only its chart. Each chart starts on Topics when a window opens. The Week/Day URL sets the window for the five charts, summary strip, and paragraph.

| Copy, in display order | Stored selection | Rank and destination |
| --- | --- | --- |
| Topics | `topic` | Distinct visitors to the Topic. Open its canonical page. |
| Findings | `finding` | Distinct visitors to the Finding. Keep the Finding ID in the Topic URL. |
| Posts | `topicPost` | Distinct visitors to the published Topic Post. Open the post. |
| Films | `video` | Film starts per published episode with a publicly playable film. Use its episode or film player destination. |
| Podcast episodes | `audio` | Audio starts per published Podcast Episode. Use its episode or audio player destination. |

Keep the ranked unit for media consistent with Podcast Specials. Split formats before counting. For stable ties, supply a deterministic item-ID input order to the existing count-descending, title-ascending sorter. The pie and trend retain Findings' top ten plus Other and the existing treatment for other selections. The map keeps postal-code precision, city and country fallback, and the existing behavior for one person and unknown places.

The strip reads **visitors · film plays · podcast plays** for the window. Union the eligible view sketches across all three kinds, places, and days. One person who reads five pages counts once in the strip. Each page still receives its own visitor in rankings. Sum accepted starts separately by format. Inventory totals would describe the catalog even on a day with no readers.

On Daily Specials, **Performance** shows one point per series with yesterday's UTC date and its count. Web ECharts currently hides symbols and native Victory draws a line. Enable a visible marker and one date tick for this case on both platforms. Hover, pinned detail, and the native sheet use the existing day detail. Week keeps seven daily positions and existing line styling.

### Write at most two nightly paragraphs

Use one versioned platform Dashboard prompt, the Carl written-voice fragment, and the existing Dashboard paragraph generator, cheap model, low reasoning, 30-second timeout, 480-character limit, and platform allowance. Compare Week with the preceding seven days and Day with the preceding day. Supply current totals, positive changes, ranked public titles with counts, and aggregate audience cities or countries. Keep titles and places inside the prompt’s untrusted-data block. Resolve returned sentence numbers against the verified facts. If nothing rose, Carl can state the totals warmly. Reject unsupported numbers or decline copy and use the fallback.

Write at most one paragraph per window each night, independent of chart choice. Deduplicate matching inputs, skip the model on a zero window, and serve the current fallback after a rebuild changes the inputs until the next nightly write. A read never spends model budget. At the repo's budget rate of $0.20 per million tokens, the 1,500-input estimate plus the 4,096-output cap budgets **$0.0011192 per call**, **$0.0022384 per night**, or **about $0.067 per 30 nights**. These are budget estimates. The two calls share the existing $2 daily platform ceiling and one platform Dashboard allowance under the existing six-call subject limit.

For a Week with counts of 12, 3, and 5, the fallback reads “Over the last seven days, 12 visitors stopped by. Films had 3 plays and podcasts had 5.” Day starts with “Yesterday”. Use the same formatter for singulars and zero. The head uses the exact resolved paragraph displayed by the page.

### Compose the pages from existing pieces

Use `platformDashboard` in data, contracts, storage helpers, API code, hooks, and prompts. The window headings are **Weekly Specials** and **Daily Specials** and the nav label is **Specials**. The domain-model skill reserves Specials for copy. The web page and native screen use the same platform Dashboard term.

| Planned composition | Existing source and what to reuse or copy |
| --- | --- |
| Web reading column | Copy `<main className={PAGE_CLASS}>` from `apps/web/src/pages/DashboardPage.tsx`. Keep the period picker and Specials title together. Place the counts immediately to their right and align New Topic at the right edge. Below 640 pixels, keep New Topic at the right of the title and put the counts on a new line aligned with the picker. Match the gap above Popular to the Topics page. |
| Mobile reading column | Copy the `PageScreen` slot arrangement, refresh behavior, and existing Specials content spacing from `DashboardScreen.tsx`. Use its header slot for the period picker, title, adjacent counts, and New Topic. The platform Dashboard has no person avatar or Team dropdown. |
| Window picker | Place the Specials select in the solid, neutral page-button style directly before “Specials” in the heading. Its choices are Weekly and Daily. Without scripting, the web dropdown opens a list of real window links. Both apps navigate to the selected window. |
| Summary and chart controls | Use `DashboardSummaryStrip` with each app's `DetailsLine`. Put a `Select` in each chart card's controls. Use `UpdatesTitle` in the first card and `Paragraph` between its controls and bars, as on Topic Specials. |
| Chart rows | Copy the four-row composition from core's `DashboardBody`: bar, `PairRow` with pie and word cloud, trend, then map. Use its existing `Rows`, `Section`, five renderers, empty/loading cards and point detail. While loading, reserve the three count labels and note and show the shape and dimensions of each chart. Titles come from `DASHBOARD_CHART_TITLES` and its emoji map. This yields Popular 🔥, Slices, Poetry, Performance, Locations. |
| Server rankings | In the existing bar card, use web `TitleAndDetailsRow` with rank, `AnchorLink` containing the title, and the formatted count. Keep the ranked links in server HTML. Browsers with scripting enabled show a bar outline at the chart’s height while its code loads. Readers without scripting see the links. |

The web page and its pending state share `PlatformDashboardLayout`. Web and native use `PlatformDashboardCharts` to compose the five existing chart cards. The web page and native screen own their navigation and period changes.

### Approved shared presentation changes

| File | Change and compatibility |
| --- | --- |
| `packages/core/components/Dashboard.tsx` | Expose the existing private `DashboardChart` as a data-driven chart in its card. Move its private subject-prop unpacking to its existing caller. Give the renderer just the fields it consumes, including the metric's empty text. Existing exported `Dashboard` keeps its props and hook ownership. The platform Dashboard composes the lower-level chart and section directly. |
| `packages/core/components/DashboardSummaryStrip.tsx` | Accept optional preformatted `details` from the platform Dashboard. Type the props so a caller supplies details or the existing summary. Existing summary callers use the existing formatter. |
| `packages/core/lib/dashboardCharts.ts`, web `components/dashboard/webDashboardChartRenderers.tsx` | Accept an optional `rankedLinks` for the existing post-hydration renderer. The default remains `ChartPlaceholder`. Only the platform Dashboard’s top ten supplies the server-rendered rows. |
| `packages/core/lib/dashboardCharts.ts`, both apps' `components/dashboard/DashboardTrendChart.tsx` | Optional `showPointMarkers`, default false. Day sets it for the single position, including the axis tick and usable tap target. |
| `packages/core/components/TopicUpdatesList.tsx`, web `components/social/TopicUpdatesList.tsx` | Reserve the same space above the updates for the pending recap and the completed text. The heading dropdown in `PlatformDashboardLayout` supplies real links to both public windows without scripting. |
| Web `components/social/TopicUpdatesList.tsx`, `components/dashboard/dashboardElements.tsx`, and `components/dashboard/dashboardNotes.css` | Use the existing `RecapSkeleton` and `ParagraphShape` slots for an empty, decorative pending-note marker. CSS draws the existing two- or three-line shape with the Nightshift sizing and colors. The stylesheet's `@media (scripting: none)` rule sets the marker to `display: none`, collapsing its entire box. |
| `packages/core/components/UserMenuItems.tsx`, web `components/layout/{Header,HeaderMenu,UserMenu}.tsx`, native `components/layout/{UserMenu,MenuLink}.tsx` | Add the requested destination and icon mapping using each existing Topics entry. Match both public window paths for active state. Place the signed-in row before the existing divider. |
| Native `components/topic/TopicHomeActions.tsx` | Optional `signupReturnPath` on the existing button and hook defaults to the current path. Web already accepts an action callback on `NewTopicButton` and supplies `toSignupHref`. Both can send the visitor back with a one-use creation intent. |

Unlisted Nightshift components, page shells, and chart implementations are consumed through their current APIs. Recheck the Nightshift Storybook catalog before writing UI. Put any proposed additional UI component back through design review.

### Serve readable HTML, then hydrate

Use additive contracts in `packages/contracts/platformDashboard.ts`. Export the existing series schema from `dashboards.ts` for composition. Register new client reads in `pageReadRouteContracts.ts` and `dashboardRouteContracts.ts`. Mount the platform Dashboard routes from `apps/api/api.ts`, with distinct paths such as `/api/platform-dashboard/:window/page` and `/api/platform-dashboard/:window/:selection`. Validate both path segments. The page read returns head, summary, resolved paragraph and the Topics series from one published version. Seed all five charts with that series. Charts with the same selection share one read keyed by window, selection and snapshot version. Each chart renders the result for its current choice. A version mismatch refreshes the page read.

Use the public TanStack layout and the existing server-loader and head pipeline. The two literal paths have independent indexable heads, including before the first build. Use titles such as “Weekly Specials” and “Daily Specials” through the normal site title formatter. Build an ItemList with one-based positions and escaped names and absolute canonical Topic links from the same ten bars as the HTML. Include both paths in the static sitemap entries in `apps/api/seo.ts`. Keep the normal credentialed-render policy.

The Brews News web adapter currently returns null during hydration. Remove that guard. When a note request is pending or will start on hydration, render the same inert marker in the server HTML and the first browser render. This includes a profile with initial news rows whose eligible recap query has yet to start fetching. Fully resolved empty, failed, and access-restricted reads have no pending marker.

Use CSS-generated decoration on the marker so the HTML contains no loading bars. With scripting enabled the stylesheet reserves the note's space on first paint. Use the same responsive block size and outer spacing for the pending state and the arriving text so the rows stay in place through the reveal. Verify wrapped notes at phone width with their full text readable. With scripting disabled the marker has no layout box, margin, or generated decoration. Scope the rule to the pending note. Available text and Weekly and Daily Specials' count fallback render in their usual paragraph, and a summary-only Team read keeps its access rule.

Register both native routes in `apps/mobile/app/_layout.tsx` with the other public screens, plus `src/platformPath.ts` and `packages/contracts/appLinkPaths.ts` for both exact destinations. Keep Finding query strings and existing player links. On a visitor's New Topic press, use the existing new-topic sign-up CTA and safe internal return path with a creation intent. After sign-up, consume it once, replace the URL with the clean window URL, and open the existing Topic creation choice. Test an ordinary revisit separately.

### Shared server and worker integration

| File | Reason to touch it |
| --- | --- |
| `packages/db/schema/dashboards.ts` | Declare the additive two-window table in the schema module the DB already registers. Generate its migration with the repo command. |
| `apps/worker/dashboards/dashboardDailyCountRows.ts` and `dashboardSeries.ts` | Expose the existing row projection and query joins behind explicit caller-supplied eligibility, with a public platform filter where needed. Let the platform Dashboard supply a one-element trend-range list. Subject callers keep the same filters and defaults. |
| `apps/worker/workflows/buildDashboardSnapshots.ts`, `buildDashboardSnapshotsActivities.ts`, `packages/pipeline/dashboardWorkflowClient.ts`, `apps/worker/schedule.ts` | Register a separate platform Dashboard workflow and activities on the Dashboard queue and start it beside the nightly subject workflow. Preserve replay of existing subject workflows. |
| `packages/pipeline/dashboardRebuild.ts`, `apps/api/team/teams.ts`, `apps/api/team/deleteTeam.ts`, `apps/api/users.ts` | Wire the platform Dashboard generation to the existing Topic, Topic Post and episode rebuild entry points and direct Team or account mutations that bypass them. |
| `packages/pipeline/podcast/publishPodcastEpisode.ts`, `packages/pipeline/topicVideo/topicVideoRows.ts` | Signal a platform rebuild after the committed transition makes an episode or film newly playable. The episode removal path already calls the common Dashboard rebuild. |
| `packages/pipeline/dashboardParagraph.ts` | Share the allowance and bounded model call. The dedicated platform Dashboard prompt builds from its two windows’ public counts, ranked titles and aggregate places. The subject writer receives up to two ranked titles and aggregate places from the default series at the summary’s access level. Hash those inputs with the summary so renamed or withdrawn titles expire. |
| `packages/server/edgePurge.ts`, `packages/db/visitorPageCaches.ts`, `apps/api/edgeCache.ts` | Add per-window cache tag and cache helpers using existing formats and purge functions. Match both public HTML and API paths. |

### Vocabulary, copy, and MCP

Defer adding the platform Dashboard to `read_dashboard`. Its public contract resolves a caller, user, or Team, and its MCP view expects a subject. An MCP extension needs its own request and acceptance criteria. The website and installed app can both open a shared window URL now under this design.

Add these approved lines to the existing Specials table on [Persona & Voice](https://app.notion.com/p/39562400378d81ad9a59ed050d7dd0a2?pvs=204) during implementation. Keep the other rows intact.

| Location | Approved copy |
| --- | --- |
| Navigation / page name | Specials / Weekly Specials / Daily Specials |
| Window picker | Weekly / Daily |
| Item picker on each chart | Topics / Findings / Posts / Films / Podcast episodes |
| Summary strip, fictional example | 12 visitors · 3 film plays · 5 podcast plays |
| Day fallback, fictional example | Yesterday, 12 visitors stopped by. Films had 3 plays and podcasts had 5. |
| Week fallback, fictional example | Over the last seven days, 12 visitors stopped by. Films had 3 plays and podcasts had 5. |

## Risks and verification

- A stale model response or cache entry could disclose a withdrawn title or count. Race the nightly build, paragraph write and privacy rebuild in tests. Inspect both page heads, HTML, maps, and public JSON after the purge.
- Platform-wide series can be larger than a person's. Project one selection per response, stage only what charts draw, and measure query cost and payload size on a representative seven-day fixture.
- Test the profile-with-rows route with scripting disabled and check that the first row follows the heading at ordinary spacing. With scripting enabled, hold the hydration bundle until first paint, measure the first row's top, then allow hydration while holding the recap response. At the same viewport, font metrics, and scroll position, assert the same row position while the request is pending and after the response displays the note.
- Compare the full web page and Expo screen beside the existing Topic Specials story at 375 and 1024 pixels in light and dark. Check both window states, loading, quiet windows, chart details, and keyboard or screen-reader access. Add separate stories and tests. Preserve all existing Specials assertions and snapshots.

## Migration and rollback

Deploy the additive schema and reader, then the writer. Build both windows before exposing the navigation links. Verify production-style HTML, public cache tags, native deep links, and the first successful privacy purge. A rollback removes the new entry points and stops the platform Dashboard build. Existing subject snapshots and released clients retain their contracts. The additive platform Dashboard rows can remain through rollback.

Source-table triggers withdraw both platform windows before changes to public eligibility commit. The edge revalidates these two pages and their reads before reuse. A changed subject increments its Postgres generation even with no existing snapshots. Writers compare that generation again under the subject lock. A nightly run retries a lost generation, while an unchanged rebuild keeps the stored chart bodies.
