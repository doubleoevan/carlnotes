# Platform Dashboard delta

## ADDED Requirements

### Requirement: The platform Dashboard has two public windows

Web and mobile SHALL open Week at `/specials` and Day at `/specials/day` for visitors and users. Week SHALL cover the last seven completed UTC days and Day the last completed UTC day. The Weekly and Daily dropdown SHALL navigate to the selected URL. The URL SHALL determine the window on first load, reload, deep link, and back navigation.

#### Scenario: The UTC week crosses a year

- **WHEN** the build runs at 00:01 UTC on January 2
- **THEN** Week counts December 26 through January 1 inclusive, Day counts January 1, and both exclude January 2.

#### Scenario: A visitor shares Day

- **WHEN** a visitor picks Daily and another reader follows the resulting URL in either app
- **THEN** Daily is selected and shows the Day snapshot. Selecting Weekly opens `/specials`. The picker offers exactly Weekly and Daily.

### Requirement: All platform Dashboard counts use publicly available content

Weekly and Daily Specials SHALL include Topics with public visibility and either a public owning Team or no owning Team. Findings and published Topic Posts SHALL inherit that eligibility. Audio requires a public, published Podcast Episode and film requires a publicly playable film on such an episode. The same rule SHALL cover rankings, words, places, trends, summary, paragraph inputs, links, and structured data, regardless of the reader's account.

#### Scenario: A private Team owns a public Topic

- **GIVEN** a public Topic owned by a private Team, an invite Topic owned by a public Team, and a private Topic with recorded visits and plays
- **WHEN** a visitor, Team leader, or admin reads either window
- **THEN** all three Topics and their descendants contribute zero to every count and appear nowhere in the response.

#### Scenario: A publication is unavailable

- **WHEN** an eligible Topic has a draft Topic Post, an unpublished Podcast Episode, or a removed film with historical counts
- **THEN** the corresponding selection omits it, including from its summary inputs and map.

### Requirement: Five choices rank the selected window

Each chart SHALL open on Topics and offer its own picker listing Topics, Findings, Posts, Films, Podcast episodes in order. Changing a picker SHALL update only its chart. Each Topic, Finding, and Topic Post SHALL rank by distinct visitors across the window. Films and Podcast Episodes SHALL rank by accepted starts of the selected format. The top ten SHALL show at most ten positive counts, descending, with stable ties and working public links.

#### Scenario: A repeat visitor counts once in Week

- **WHEN** one person opens a Topic on two completed days and in two places, and a second person opens it once
- **THEN** Week ranks it with two visitors, and each daily trend point counts the people who opened it that day.

#### Scenario: Both media formats played

- **WHEN** one published episode has three audio starts and two film starts in the selected window
- **THEN** selecting Films in Popular shows two plays for the film. Selecting Podcast episodes in Slices shows three plays for the episode. Popular keeps Films and Poetry, Performance, and Locations keep Topics.

### Requirement: The summary counts the platform audience for the window

The platform Dashboard summary strip SHALL show distinct visitors across eligible Topics, Findings, and Topic Posts together, followed by film plays and podcast plays from the same window. Counts SHALL include the whole eligible set and be independent of every chart's item choice.

#### Scenario: One person reads several pages

- **WHEN** the same person opens a Topic, two Findings, and a Topic Post, and the episode records two film starts and three audio starts
- **THEN** the strip reads “1 visitor · 2 film plays · 3 podcast plays” across every choice.

### Requirement: Weekly and Daily Specials use the Specials layout

Both apps SHALL use the Specials reading column, summary strip, cards, and chart renderers. The solid, neutral period dropdown SHALL form the first word of “Weekly Specials” or “Daily Specials” at top left. New Topic SHALL align right. Popular SHALL follow the header with the Topics page’s spacing and show the paragraph above its chart. The five chart sections SHALL open expanded in Topic Specials order.

#### Scenario: The header fits the screen

- **WHEN** a reader opens either window at 640 pixels wide or more
- **THEN** the counts sit immediately to the right of the heading. Below 640 pixels they start on their own line, flush with the period picker.

#### Scenario: The same page at two widths

- **WHEN** either app shows Weekly and Daily Specials at 375 pixels wide or at desktop width
- **THEN** it shows Popular 🔥, Slices, Poetry, Performance, and Locations in order. Slices and Poetry stack at 375 and share a row at the existing wide breakpoint. Controls, counts, and links fit in both color modes.

#### Scenario: The selected window is loading

- **WHEN** the app is waiting for the selected window
- **THEN** the header reserves the three counts in their responsive position and the first chart reserves the note. Each chart placeholder follows its content and dimensions. The public HTML shows ranked links without scripting.

#### Scenario: A window has no activity

- **WHEN** a choice has no counts in the window
- **THEN** its charts show the existing empty cards with “No visitors yet.” or “No plays yet.” as appropriate. The map shows its existing empty map.

### Requirement: Platform Dashboard charts use the same selected window

The bar, share, title word cloud, trend, and place map SHALL each use their own item choice and the window selected in the page header. Week's trend SHALL show seven daily positions. Day's trend SHALL show a visible, inspectable point for each counted series at the single completed date. The map SHALL retain the existing postal-code, city, and country handling with the same minimums.

#### Scenario: A single day has counts

- **WHEN** a reader hovers, clicks, or taps yesterday's trend point using the platform's chart interaction
- **THEN** the detail gives the date and the series counts on that day. The axis has one date and offers no independent range picker.

#### Scenario: Two postal codes share a city

- **WHEN** each postal code records one visitor and a third visitor has no known place
- **THEN** both postal codes qualify for their own pins. The unknown place contributes to the rankings and summary only where location is unnecessary.

### Requirement: Carl's lead describes the selected window

Weekly and Daily Specials SHALL show one short, positive paragraph for each window. It SHALL use only supplied public counts, ranked titles and aggregate audience places, celebrate a rise only when supported by the comparison, and omit declines. A missing, rejected, or unavailable paragraph SHALL yield a count-based sentence for that window, including when every count is zero. Page requests SHALL read the stored result or fallback.

#### Scenario: Activity went down

- **WHEN** the current window has fewer visitors and plays than its previous equal-length window
- **THEN** the lead describes the current counts without mentioning losses or claiming growth.

#### Scenario: The model did not return usable copy

- **WHEN** a visitor opens Day before a paragraph exists or after the data changes
- **THEN** the initial page and its description use the same Day fallback, with counts from the current snapshot.

### Requirement: Both windows offer a readable and indexable web page

Each window SHALL provide an indexable public HTML response, a window-specific title, the lead as its description, a self-canonical URL, and ItemList JSON-LD for that window's top Topics. The initial HTML SHALL visibly provide the paragraph and each ranked Topic's linked title and visitor count with scripting disabled. The chart may replace the ranked rows after hydration.

#### Scenario: Day has a different leader than Week

- **WHEN** a crawler fetches both pages without executing JavaScript
- **THEN** each returns its own ordered anchor links and counts, title, and canonical URL. The absolute URLs, titles, and one-based positions in each ItemList match that page's ranking.

#### Scenario: The first build has not finished

- **WHEN** either window has no published snapshot yet
- **THEN** its page returns the zero-count fallback and an empty ItemList with its own canonical URL and remains indexable.

### Requirement: Platform snapshots and cached pages publish together

The nightly build and content rebuilds SHALL refresh both platform windows, clear their visitor copies, and purge affected Dashboard edge tags for HTML and public reads. An access withdrawal SHALL invalidate affected public output before a stale build can republish it. A failed publication-only rebuild SHALL preserve the last safe snapshot. A credentialed response SHALL follow the existing Dashboard cache policy.

#### Scenario: A Team changes from public to private during a build

- **WHEN** a Team's change invalidates both windows while a build or a paragraph write still holds its earlier inputs
- **THEN** the old generation cannot restore that Team's counts or text. Both public reads and cached pages drop the old content.

#### Scenario: The nightly build rolls the day forward

- **WHEN** the new snapshots publish
- **THEN** a visitor following either URL receives the corresponding window's current data and head, including a newly written paragraph after its own purge.

### Requirement: Specials follows Topics in navigation

The signed-out web header, narrow web menu, signed-in user menu, and corresponding native menus SHALL place Specials immediately after Topics, using the same menu or link presentation. Its destination SHALL be Week and it SHALL be active on either platform window. The existing three personal and Team Specials rows SHALL retain their order and destinations in their own menu section.

#### Scenario: A user opens the avatar menu from Day

- **WHEN** a user opens the menu on either platform from `/specials/day`
- **THEN** Specials follows Topics and has the current-page treatment. Wherever the menu shows icons, Specials uses the same bar chart as Topic Specials. The separate Dashboard section still lists Topic Specials, Podcast Specials, and Team Specials.

#### Scenario: A visitor opens navigation

- **WHEN** a visitor reads the wide web header or opens the narrow web or native menu
- **THEN** the next link or row after Topics is Specials and opens Week.

### Requirement: New Topic resumes creation after sign-up

The existing New Topic action SHALL be available on both windows on web and mobile. A user SHALL enter the usual Topic creation flow. A visitor SHALL first receive the new-topic sign-up prompt and enter creation on successful return without pressing New Topic again.

#### Scenario: A visitor starts from Day

- **WHEN** a visitor presses New Topic on Day and completes sign-up
- **THEN** the normal Topic creation choice opens once. A later reload or navigation back to Day does not reopen it.

### Requirement: Carl describes the titles and places visible on each Specials page

Carl SHALL receive ranked titles, their counts and aggregate places from the same selection, time window and access level as the charts. Geography SHALL describe the chart audience independently of each title. Missing details SHALL be omitted.

#### Scenario: A published title and aggregate place are available

- **WHEN** a platform window, Topic, Podcast or Team Dashboard has a ranked title and known audience places
- **THEN** the writer receives the visible title and its correct visitor or play count, with city or country names and without postal codes, visitor identifiers or coordinates.

#### Scenario: A title changes with the same totals

- **WHEN** a title changes or is withdrawn and its summary counts hold steady
- **THEN** a rebuilt summary discards its previous paragraph and rejects late writes for the old inputs. Public readers receive only public titles and places.
