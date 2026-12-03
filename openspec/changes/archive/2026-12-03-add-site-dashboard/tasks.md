# Weekly and Daily Specials implementation tasks

## 1. Vocabulary and public contracts

- [x] 1.1 Record the platform Dashboard, its snapshot, customer names, and the approved page and screen names in the domain-model skill. Verify the shared data identifiers use `platformDashboard` and both apps use the same choice order.
- [x] 1.2 Define the two paths, completed UTC window bounds, five selections, metrics, summary, and additive page and series contracts. Test path round trips, year and month rollovers, leap day, the midnight cutoff, missing snapshots, and rejection of Hour.
- [x] 1.3 Register the new typed reads, document the workspace entry points in their AGENTS.md files and the root routing table, and run the contract-freeze and package-boundary checks.

## 2. Public platform snapshots

- [x] 2.1 Add the window-keyed schema and durable generation. Run `bun run db:generate`. Verify uniqueness per window and that withdrawing a body preserves the generation used to reject stale writes.
- [x] 2.2 Build the public row queries and reuse the Dashboard count and series builders. Test a public Topic on a public Team, a teamless public Topic, a public Topic on a private owning Team with a second holding Team, invite/private Topics, draft Topic Posts, unpublished episodes, and unavailable films.
- [x] 2.3 Implement the three strip counts, stable top ten, share, words, day positions, and map for each selection. Test cross-page and cross-day deduplication, separate audio and film starts, tied titles, a single-person postal code, and unknown location. Run the existing worker Dashboard tests unchanged.
- [x] 2.4 Register the nightly platform Dashboard build and coalesced rebuild. Commit both windows atomically and guard writes by generation and last completed date. Test repeated signals, an older day finishing late, a failed publication rebuild, and a withdrawal racing a build.
- [x] 2.5 Connect privacy, ownership, Team, account, publication, deletion, and film availability changes to invalidation or refresh as designed. Verify both windows, including non-chart data, drop withdrawn content even if the replacement build fails. Update worker, DB, and pipeline guides.

## 3. Carl's paragraph and public reads

- [x] 3.1 Add the versioned platform Dashboard prompt, thin builder, and deterministic count formatter. Test growth, flat and declining windows, singulars, zero, and unsupported model output. Add platform Dashboard cases to the Dashboard paragraph eval while preserving its subject cases.
- [x] 3.2 Use the Dashboard cheap-model call and allowances once per eligible window nightly. Test a denied allowance, timeout, unchanged input, a publication-only rebuild, and a stale model result after a withdrawal. Verify requests make zero model calls.
- [x] 3.3 Implement the public page and selection reads. Build the single-version head, summary, paragraph or fallback, default Topics bars and ordered ItemList from the snapshot. Test both windows, absolute escaped URLs, distinct canonical URLs, zero data, and identical visibility for a visitor, owner, and admin.
- [x] 3.4 Tag each window's visitor HTML and public reads. Purge its origin copy and edge tag on nightly publication, paragraph attachment, and rebuild. Test distinct cache keys, immediate withdrawal purge, signed-in cache policy, and the two sitemap URLs.

- [x] 3.5 Supply ranked titles and aggregate audience places to all four note writers at the reader’s existing access level. Verify units, punctuation, missing facts, and regeneration when visible titles change.

## 4. Web composition and navigation

- [x] 4.1 Check the Nightshift Storybook catalog and use the component inventory in the approved design. Expose the existing chart renderer in its card and add the optional strip details, bar fallback, and Day markers. Verify the old props still render through the existing Dashboard tests and stories without changing their assertions.
- [x] 4.2 Add the two public route leaves and independent web page. Compose the header, strip, first-card paragraph, and five charts with a named item picker in each card. With JS disabled, verify both URLs return visible text and ten real title links with counts when ten Topics qualify. With JS enabled, verify all five pickers start on Topics. Set Popular to Films and Slices to Podcast episodes and assert each chart's metric and selection, including the three still showing Topics.
- [x] 4.3 Add Specials after Topics in the web header, narrow menu, and shared signed-in destinations. Exercise both paths' active states, all existing Dashboard links, signed-in creation, and signed-out sign-up followed by one automatic opening of the existing creation choice.
- [x] 4.4 Add full-page web stories adjacent to the Topic Specials story. Compare Week and Day at 375 and 1024 pixels, light and dark. Check the card order, column breakpoint, equal parent gaps, chart details, empty and pending states, and keyboard access. Record the route and renderer references in the web guide.

## 5. Summary notes before and after hydration

- [x] 5.1 Remove the Brews News web adapter's hydration guard and use a pending-note marker in both web adapters. Reserve its space from first paint and draw the existing skeleton with CSS. Hide the entire marker under `@media (scripting: none)`. Verify matching SSR and hydration markup, ordinary no-script spacing, and no placeholder for a resolved empty or restricted note.
- [x] 5.2 Add a real-route browser check with JavaScript disabled for the profile-with-rows case shown in the screenshot, public Team news, and the existing Brews News entry points. Exercise available and missing notes where applicable. Assert full permitted text, visible event rows, and no summary-placeholder spacing. Keep the existing profile SSR assertion.
- [x] 5.3 Exercise both Weekly and Daily Specials windows and the three subject Specials pages with JavaScript disabled. Assert complete available copy, the count fallback for the platform Dashboard, and no paragraph or note skeleton for a summary-only Team read.
- [x] 5.4 Add the JavaScript-enabled browser regression. Hold hydration on a profile with server-rendered news rows, record their positions at first paint, then hydrate with the recap response delayed. Verify those positions while the skeleton shows and again after releasing the response and displaying the note. Include a wrapped note at 375 pixels and a desktop viewport.

## 6. Mobile composition and navigation

- [x] 6.1 Bind the two Expo routes to the independent screen in the public navigator. Add exact app-link paths and platform routing. Test cold links, return navigation, both windows, the visitor menu, and the signed-in Specials row immediately after Topics.
- [x] 6.2 Compose the screen from the existing shell, window dropdown in the solid, neutral page-button style in its heading, New Topic button, summary, chart elements, and detail sheet. Reuse the shared per-chart choice state. Change two native chart pickers independently and verify all five selections and their units. Test Day's single point, pull-to-refresh, film and Finding destinations, and the one-use sign-up return into Topic creation.
- [x] 6.3 Add full-screen native stories beside Topic Specials. Capture the 375- and 1024-wide layouts in light and dark, compare with both the native Topic story and the new web page, and record native adaptations. Verify text scaling, touch targets, no horizontal overflow, and existing Dashboard stories without updating their baselines.

## 7. Copy and integration

- [x] 7.1 Append the approved platform Dashboard rows to the Specials table on Persona & Voice. Re-read the table and compare its labels and fictional fallback examples with the shipping strings.
- [x] 7.2 Run the cross-platform route, server-HTML, cache, and visual acceptance cases. Check a build against a representative platform-wide week and record query time and the largest single-selection response. Verify the Dashboard MCP tool and its three subject views with their existing tests.
- [x] 7.3 Run `openspec validate add-site-dashboard --strict` and `bun run check`. Verify that changes to existing Specials tests, story assertions, and approved snapshots were unnecessary. Record the gate result and compared widths and themes.

## Verification record

Chrome exercised the real routes with and without JavaScript. At 375 and 1024 pixels, in light and dark mode, the period dropdown changed the heading and URL. Slices and Poetry stacked or shared a row at the expected breakpoint. The profile news row kept the same vertical position before hydration, while waiting, and after the wrapped recap appeared. Both platform windows exposed ten linked rankings without scripting.

The worker fixture with 100 additional public Topics and seven days of traffic took 0.66 ms across five SQLite queries and 10.62 ms for the build. Its largest selection was 22,647 bytes. In a separate local run with PostgreSQL and Redis, the actual worker published both windows in 214 ms. The largest API response on that fixture was 18,345 bytes.

The Persona & Voice table received the six initially approved rows. The approved navigation and window rows now read Specials, Weekly Specials / Daily Specials, and Weekly / Daily. The map heading is Locations. The public picker and Podcast Specials format control say Podcast episodes. Posts appears in the public, Topic and Team pickers. The corresponding labels were verified in Persona & Voice.


The iPhone and iPad stories showed both windows in light and dark at 375 and 1024 points. Both devices changed Popular and Slices independently. The iPhone also verified the audio selection in Slices. The iPad also showed the period control and New Topic at the extra-extra-large text size. The existing subject Dashboard story provided the chart layout comparison.

Strict OpenSpec validation and the repository gate passed. The gate ran 6,330 tests plus 137 MCP view tests. Thirteen additional Chrome cases exercised the production renderer, including a return to Weekly after the visitor count changed. The navigation test's main-links expectation now includes Specials after Topics. The assertions for the three subject Specials links, their stories, and their visual baselines are unchanged.


The Pixel 10a emulator showed both native windows in light and dark, changed Popular to Films independently of the audio selection in Slices, and returned its fictional signed-in reader to Daily Specials. The creation choice opened once and stayed closed on a clean revisit. An Android build without its Maps SDK key shows the place counts and their detail sheets. iPhone Safari opened the public Week page and switched to Day. Android Chrome switched to Day in a fresh tab and the document fit the viewport.

All seven fictional Dashboard paragraph evals passed, including a platform note with a ranked title and an aggregate audience location. Regression tests cover ranked titles for all four Dashboards, aggregate places, the units used for episodes and Topics, and a private title change with unchanged totals. The development table rename preserved both published windows. The subsequent migration for snapshot revisions and transactional withdrawal passed on the isolated PostgreSQL fixture.
