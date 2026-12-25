# Design: Carl's Calendar

## Context

Three facts shape this design.

- **The scan sweep ignores the schedule it shows.** `toScheduledTopicFilter` in `apps/worker/scheduledTopicFilter.ts`
  selects a Topic if it has no completed Scan inside a rolling window, 24 hours or 7 days, after the last one.
  `topics.scheduled_time` and `scheduled_day_of_week` are written by the editor and read by the inspection sweep
  alone. A weekdays Topic skips UTC weekends by a rule that lives in code and in no spec.
- **Inspections already run at a slot**, derived from history by `toNextScheduledInspectionAt` in
  `packages/contracts/inspectionSchedule.ts`, in UTC only. That function is the model for scans.
- **No time zone is stored anywhere.** No user, Topic or schedule holds one, and no helper converts a local time
  in a time zone to an instant.

Constraints: slot rules must run in the worker, the api, the web app and the mobile app, so they live in a universal
package and use `Intl` alone. One mobile contract snapshot exists, `contracts/0.1.0.json`, frozen on 2026-12-09 and
not yet in `contracts/releases.json`. The mobile app has no calendar, no date library and no toast.

## Goals / Non-Goals

**Goals:**

- A scheduled Scan starts at the time the Topic's page names, in the Topic's time zone, across daylight saving.
- One implementation of the slot rules, read by the sweep, the inspection schedule, the calendar, the feed, the
  tools and both apps' drop checks, so the calendar cannot disagree with the sweep.
- A calendar on web and mobile built from existing components, with one new Nightshift component.
- Moves and skips that never put two scheduled Scans in one period and never overwrite another person's change.
- A month's estimate that one function computes for the schedule card, each write's toast and the tool, from the
  same read of a Topic's cost that the Topic page uses.

**Non-Goals:**

- Import, two-way sync, a Year view, "This and following", and changing a frequency by drag.
- An MCP view for the calendar, and calendar tools in the in-app chat. The three MCP tools cover "Carl, skip my AI
  News brew Friday" from an assistant.
- A new limit of any kind. A shared slot is met by the sweep's capacity.
- A scheduling cursor column. Whether a Topic is scheduled stays derived, as `scheduled-scans` requires.
- Retries for failed Scans. Only Inspections have one, so only they show a dashed entry.

## Already built

What exists and how this change uses it. Nothing in this list is rebuilt.

| Area | Where | Use |
|---|---|---|
| Schedule columns | `packages/db/schema/topics.ts` (`frequency`, `scheduledTime`, `scheduledDayOfWeek`), `packages/db/schema/columns.ts` (the `frequency`, `day_of_week`, `week_of_month` enums) | Read by the slot rules. Gain a time zone, a week, a save time, a version and a pause time. |
| Inspection schedule columns | `packages/db/schema/inspections.ts` (`scheduledFrequency`, `scheduledWeekOfMonth`, `pausedAt`) | Unchanged. An inspection Topic keeps its week here. |
| Enums | `packages/contracts/enums.ts` (`frequencies`, `daysOfWeek`, `weeksOfMonth`, `dailyFrequencies`, `toScanFrequenciesSentence`) | Gain `monthly` and `fourth`. Every list that reads them follows. |
| Inspection slot math | `packages/contracts/inspectionSchedule.ts` (`toNextScheduledInspectionAt`, `toMonthlyScheduledMoment`, `toScheduledInspectionCount`, `toInspectionEstimateCents`) | `toMonthlyScheduledMoment` moves to the shared schedule module and takes a time zone. The others read it and Schedule Changes. |
| Scan sweep | `apps/worker/schedule.ts`, `scheduledTopicFilter.ts`, `scheduledTopicPages.ts`, `scheduledTopicLimits.ts`, `scheduledTopicScans.ts`, `scanQueue.ts`, `sweepReportSlots.ts` | The filter and the order change. Pages, limits, the job lease, the summary and the report slots stay. |
| Inspection sweep | `apps/worker/scheduledInspections.ts` (`loadScheduledInspectionRepositories`) | Also loads the time zone and the Topic's Schedule Changes. |
| Starting a Scan | `packages/pipeline/scan.ts` (`startTopicScan`, `scanTopic`), `packages/pipeline/scanWorkflowClient.ts` (`ScanTrigger`), `packages/db/schema/scans.ts` | `startTopicScan` records the slot on a scheduled Scan. |
| Limits and cutoffs | `packages/db/quotas.ts`, `apps/api/topic/helpers.ts` (`toDailyFrequencyPaused`), `apps/api/topic/saveHelpers.ts` (`authorizeNewDailyTopic`), `packages/db/monthlyBudgetCutoffs.ts`, `packages/db/dailySpendCutoffs.ts`, `packages/server/scanSettings.ts` (`scanDispatchLimit`) | Unchanged. The calendar read calls them to show what will really start. |
| Topic editor schedule | `packages/core/hooks/useTopicFields.ts`, `packages/core/lib/topicSchedule.ts`, web `apps/web/src/components/topic/EditTopicFields.tsx` (`ScheduleFields`) and `TimePicker.tsx`, mobile `apps/mobile/src/components/topic/EditTopicFields.tsx` (`ScheduleFields`, `ScheduleRow`) | Reused in the Edit Carl's Schedule card. Gain the week select and the time zone line. |
| Inspection schedule field | `packages/core/lib/inspectionScheduleField.ts`, `InspectionScheduleField` on web and mobile | Gains `fourth` and the time zone line. |
| Schedule sentence | `packages/core/lib/labels.ts` (`toTwelveHourTimeLabel`, `toScheduleSentence`) | Gains monthly and the time zone name, and moves to `packages/contracts/scheduleLabels.ts` so the api's tool results and news rows read the same sentence. The inspection sentence's fixed " UTC" becomes the Topic's time zone. |
| Scan history | `TopicScanHistory` on web and mobile, `TopicScan` in `packages/contracts/topics.ts`, `GET /api/scans/:id`, `useScanNote` | A past Scan's entry opens the same scan note. |
| Inspection history | `InspectionLog` in `packages/core/components/` | A past Inspection's entry opens the Topic's page, where the log is. |
| Topic search result row | `ResultTitleLink`, `TopicNotePopover`, `TopicImageLink` and `TopicSearchResultDetails` on web and mobile | The schedule card's Topic row, unchanged. |
| Topic image | `packages/nightshift/components/topic-image.ts` (the `thumbnail` size), `packages/core/components/TopicImage.tsx`, `TopicImageLink.tsx` | Each entry's image, with its inspection badge and placeholder. |
| User menu | `packages/core/components/UserMenuItems.tsx`, web `apps/web/src/components/layout/UserMenu.tsx` (`MENU_ICONS`), mobile `apps/mobile/src/components/layout/MenuLink.tsx` | One new row and icon. |
| Dialog and toast | web and mobile `components/common/ConfirmDialog.tsx`, web `sonner` with `apps/web/src/lib/toastActions.ts` | The feed's reset confirmation and the web toasts. Mobile has no toast, see Decide first 6. |
| View switcher and filters | the `WindowPicker` and `WindowOption` elements of `packages/core/components/TopicUpdatesList.tsx` that Specials reuses, `MultiCombobox`, `RadioGroup`, web `Switch`, mobile `PreferenceSwitch` | Day, Week and Month, the Topic and Team filters, the kind filter and the Followed topics switch. |
| Polls | `packages/core/lib/statusPoll.ts`, `apps/web/src/lib/visiblePoll.ts`, mobile `useIsScreenActive`, `useTopicScanStatusPoll`, `useInspectionStatusPoll` | Live refresh. |
| Who may edit | `packages/db/authorization.ts`, `topicPermissions.ts` (`toTopicEditRole`), `packages/db/topicUpdatesScope.ts` (`loadTopicIdsByUpdatesGroup`) | Which Topics show, and which are read-only. |
| Conflict pattern | the Topic Post save: an update guarded by `version`, a 409 with `{ error: "conflict", version }` | Copied for the schedule version. |
| Private feed url | `apps/api/podcast/podcastFeedTokens.ts`, `apps/api/documents.ts` (`/podcast-feeds/:tokenFile`), `apps/api/rateLimit.ts`, `packages/contracts/reportedPath.ts`, `packages/core/components/PodcastFeedDialog.tsx` | The feed token table, route, rate limit rule, path redaction and dialog elements follow it. |
| News | `packages/contracts/topicUpdates.ts` (`newsEventKinds`), `apps/api/news/`, `packages/core/lib/newsEvents.ts`, both apps' `TopicUpdatesList.tsx` | A sixth kind. |
| MCP | `apps/api/mcp/scanTools.ts`, `tools.ts`, `mcpContractTestFixtures.ts`, `apps/api/mcp/topicEditTools.ts` | Three tools registered last, and the schedule arguments. |
| Contract freeze | `scripts/check-contract-freeze.ts`, `scripts/contractCompatibility.ts`, `contracts/0.1.0.json`, `contracts/releases.json` | See Decide first 8. |
| A Topic's cost this month | `monthCostDollars` in `packages/contracts/topics.ts`, computed in three places: `loadMonthCostRows` in `apps/api/topic/feedData.ts`, `monthCost` in `apps/api/topic/topicScanRows.ts` and `monthCostCents` in `apps/api/activityTopics.ts`, with `toInspectionCostSince` for Inspections | Folded into one read that the calendar also calls. See Decide first 10. |
| Cost columns | `scans.cost` in `packages/db/schema/scans.ts`, and `podcast_episodes.cost` and `topic_videos.cost` in `packages/db/schema/podcast.ts`, each Podcast Episode linked to its Scan | The average for one Scan. |
| Inspection estimates | `packages/db/inspectionEstimates.ts` (`loadInspectionEstimateCents`, `loadScheduledInspectionCentsLeft`, `loadSucceededInspectionCosts`), and `toInspectionEstimateCents` and `toScheduledInspectionCount` in `packages/contracts/inspectionSchedule.ts` | Reused as they are for an inspection Topic. `loadSucceededInspectionCosts` already sums an Inspection with its Podcast Episode and film, and is the pattern for Scans. |
| Who sees a cost | the `topic:viewOwnerDetails` permission that `apps/api/topic/topicScanRows.ts` and `feeds.ts` check before they return `monthCostDollars` | The same permission hides the calendar's dollars. |
| Daily limit, overage and budget | `dailyScanLimit` and `isOverageBillable` in `packages/contracts/plans.ts`, `authorizeManualScan` in `packages/db/topicScanAuthorization.ts`, `AccountBudget` in `packages/core/components/`, `SCAN_BUDGET_USD` in `packages/models/budget.ts` | See Decide first 11 and 12. |
| Tables and money labels | `DataTable` and `OwnerTopicsTable` in `packages/core/components/`, `toDollarLabel` and `toCentsLabel` in `packages/core/lib/labels.ts` | The breakdown's rows. |

## Decide first

Approved on 2026-12-10. Each item opens with its answer, and the reasoning that led to it follows.

- Items 1 to 4 and 6 to 8 as leaned: migration B, a first Scan records no slot, selection in TypeScript, `fourth`, the
  `schedule_changes` table, the news row, `sonner-native`, and 0.1.0 frozen again.
- Libraries as proposed, with no rrule plugin. After task 8.1 you chose `@super-calendar/native` for the app's
  Day, Week and Month views in place of Calendar Kit and Flash Calendar, as item 5 records.
- Item 9 as leaned, and the estimate's copy names "your topics".
- Item 10 as leaned, and any label that says scan cost changes.
- Item 11 as leaned. The user runs task 7.3's read-only query on production. The agent does not read production.
- Item 12: no overage line and no budget line.
- The UTC month for the count and the estimate.
- The feed leaves out followed Topics, as leaned.

### 1. From the rolling window to slots

**The rule.** A Topic's slots come from its schedule in its time zone. The sweep starts a scheduled Scan for a Topic
if all four hold:

1. a slot has come,
2. the slot is no earlier than the last save of the Topic's schedule,
3. the slot's period has not ended: its day for daily and weekdays, its Sunday to Saturday week for weekly, its month
   for monthly,
4. no completed scheduled Scan has recorded a slot in that period.

A Topic with no completed Scan at all is still scheduled at once for its first Scan, as today.

**New state, and no cursor.** `scans.scheduled_slot_at`, a nullable instant, is set on a Scan the sweep starts for a
slot and on the failed row a spent key budget writes. `topics.schedule_set_at` is written at creation and on every
save of the schedule. Both are facts about what happened, not a pointer to what is next, so the rule stays derived
from the schedule and the Scans, as the existing requirement demands.

**What each part of today's sweep does after the change.**

| Today | After |
|---|---|
| A manual Scan resets the window | A manual Scan has no `scheduled_slot_at`, so it records no slot and moves nothing |
| A failed Scan records the window | A failed scheduled Scan records its slot. One that failed before pickup records nothing |
| The dispatch limit, 100 a run less the backlog | Unchanged. A Topic it leaves waiting stays scheduled until its period ends |
| Owner quota, daily topic limit, key budget, spend cutoffs, Waiting Scans, the First Scan Dispatch Limit | Unchanged, in the same order in `startScheduledTopicPage` |
| The daily Scans cutoff skips a daily Topic that succeeded in the past seven days | Unchanged. The slot stays unrecorded, so the Topic starts at the first slot after the seven days |
| Oldest last completed Scan first, never scanned before all | Earliest slot first, Topics that share a slot by Topic id, a first Scan before all. No plan is read, so no paid Topic moves ahead |
| A missed window is caught up whenever the sweep next runs | One slot, the current period's, and only until that period ends. A three day outage starts one Scan, not three |
| Selection in SQL | One narrow schedule row for each scan Topic, filtered by the shared rule. Full rows and owner limits load for scheduled Topics alone |

The last row weakens one existing scenario, "Only scheduled Topics are loaded", from no row at all to one narrow row.
The alternative is to write the slot rule a second time in SQL with `AT TIME ZONE`, including the monthly week and
the Schedule Changes join. I would not: two implementations of the rule is how the calendar and the sweep come to
disagree. The ceiling is one narrow row for each scan Topic every 15 minutes. If that read ever matters, an SQL
filter on `scheduled_slot_at` can cut the candidates without restating the rule.

**A first Scan records no slot.** A Topic created at 8:00 AM with a 9:00 AM slot scans at creation and again at 9:00.
This matches Inspections, where a creation Inspection does not count against the month, and it matches the manual
Scan rule. The alternative, the first Scan records its period, never doubles but makes a weekly or a monthly Topic
wait up to a whole extra period, and makes scans differ from Inspections. I lean no slot. The owner sees the 9:00 AM
entry on the calendar and can skip it.

**Bunching.** Popular times will share a slot. The sweep starts up to `SCAN_DISPATCH_LIMIT` Scans every 15 minutes
in production, and two `temporal-worker` instances run eight scheduled Scans each at a time. No new limit is added.
The sweep's summary gains the count of Topics left waiting and the longest wait, and it reports once a sweep through
the existing report slots if the wait passes `SCAN_LATE_REPORT_MINUTES`, 60 by default. The answer to a report is
capacity: a higher dispatch limit, more scheduled slots, or another worker instance.

**The 09:00 UTC bunch is the one I want your call on.** Every existing Topic holds the default `09:00`, which was
never read. Backfilled as UTC, they all share 09:00 UTC from the first day, and each Topic's scan time jumps from
whenever it has been running to 09:00 UTC, which is 1:00 AM in Los Angeles. Two ways to migrate scan Topics:

- **A, as you wrote it:** keep each stored time and set the time zone to `UTC`. One bunch at 09:00 UTC every day until
  owners set their own times. Size it first with one read of production: scan Topics by frequency and stored time.
- **B, my lean:** set the time zone to `UTC`, and set each scan Topic's time, and a weekly Topic's day, from the start
  of its last completed Scan, rounded down to the quarter hour. A Topic with no Scan keeps `09:00`. Nothing moves, which
  is what the UTC backfill was for, no bunch forms, and the sentence starts telling the truth: "Daily at 3:45 PM UTC".
  The cost is a data update in the migration, and a Topic page that shows a time its owner did not pick.

Inspection Topics take A either way, because their stored time is already the time they run at.

### 2. Where the time zone lives, and the migration

**Where.** One column, `topics.scheduled_time_zone`, text, not null, default `'UTC'`. An inspection Topic's time and day
already live on `topics`, so its time zone does too. No time zone is stored on a user: a schedule belongs to a Topic
that a Team may share across time zones.

**Who writes it.** The device of whoever last set the schedule. A client sends its time zone only with a save that
changes a schedule field or after the user presses the time zone button, and the server stores a time zone only if one
is sent. So a rename from Los Angeles leaves a UTC Topic in UTC. A move of one Scan stores an instant and leaves the
time zone alone. A move of them all stores the mover's time zone.

**How it reads.**

- The sweep and every slot rule judge the day, the weekday, the week and the month in the Topic's time zone.
- Local time to instant goes through one helper over `Intl.DateTimeFormat`. A time the clocks skip takes the offset
  before the change, so 2:30 AM becomes 3:30 AM. A time the clocks repeat takes the first one. Both match RFC 5545,
  so the feed agrees.
- The calendar grid shows instants in the device's time zone, and the header names it with the time zone's long generic
  name, "Pacific Time".
- The schedule sentence always names the Topic's time zone with the short generic name: "Daily at 9:00 AM PT". It reads
  the same for every viewer because a public Topic page renders on the server, and an email and a tool result have
  no device. This also keeps every existing inspection sentence, which already ends in "UTC".
- The schedule fields show the Topic's local time. If the Topic's time zone is not the device's, a line names it
  and a Button offers the device's time zone: "Times are in UTC." and "Use Pacific Time".

**The migration.** One generated migration: the four `topics` columns, `scans.scheduled_slot_at` with a partial index
on `(topic_id, scheduled_slot_at)`, the two tables, and the two enum values. `schedule_set_at` defaults to the
migration's time, so no slot before the deploy starts a Scan. With B above the migration ends with one update of
`scheduled_time` and `scheduled_day_of_week` for scan Topics.

**One more value: `fourth`.** You asked for the first, second, third or last weekday, and for a drop to become "the Nth
weekday of the drop date, where the 29th to 31st become last". A drop on the 22nd to the 28th is the fourth, and it is
the last only in a month with no fifth. Without `fourth`, a move of them all to Wednesday December 23 would have to
store `last`, and the Scan just dropped on the 23rd would jump to the 30th. I lean adding `fourth` to `weeksOfMonth` for
Topics and Inspections alike, because they share the code. The alternative is to block a move of them all on the 22nd to
the 28th of a month that has a fifth such weekday.

**The inspection week stays where it is.** `topic_repositories.scheduled_week_of_month` keeps an inspection Topic's
week, and `topics.scheduled_week_of_month` holds a scan Topic's. One reader, `toScanSchedule`, picks the right one.
Moving the inspection column onto `topics` is a two deploy column move that the calendar does not need.

### 3. The table for moves and skips, and who reads it

**Schedule Change** is the new domain noun, and **Scheduled Slot** names the instant a schedule gives one Scan.
Code says `scheduledSlot` in full, because "slot" alone already means a plan's daily Topic and a task queue's
capacity.

`schedule_changes`:

| Column | Holds |
|---|---|
| `id` | the id Undo and turning Skip off name |
| `topic_id` | the Topic, deleted with it |
| `user_id` | who made it, null once that user is deleted |
| `kind` | `move`, `skip` or `moveAll` |
| `scheduled_slot_date` | the date of the slot it changes, in the Topic's time zone. Null for `moveAll` |
| `moved_to` | the new instant. Null for a skip |
| `previous` | what Undo restores: the change this one replaced, or for `moveAll` the earlier schedule and the moves it cleared |
| `created_at` | the time the news row shows |

One `move` or `skip` exists for a Topic and a slot date, by a partial unique index. A `moveAll` row is a record for
Undo and the news. The schedule itself lives on `topics`.

**One write path.** `saveTopicSchedule` is the only function that writes a schedule: the Topic's edit, the schedule
card's fields, a move of them all and the tools all call it. It checks `topic:edit` and the daily topic limit, bumps
`topics.schedule_version`, sets `schedule_set_at`, and deletes the Topic's moves whose new time has yet to come. Skips
stay. Each calendar or tool write names the version it read, and the update is guarded by it, so the second of two
writers gets a conflict, as a Topic Post save does. The version is one number for a Topic, so two people who move
different Scans of one Topic at the same moment also conflict. That is stricter than needed and rare, and the
calendar's refresh every minute keeps versions fresh.

**One rule for a drop.** `toScheduleChangeRefusal` returns why a move is refused, or nothing. Both apps call it on a
drop through core's `toDropDecision`, and the server calls it again before it saves.

**Readers.** All four read through the same module, `packages/contracts/scanSchedule.ts`:

- the scan sweep, which loads the Schedule Changes of its candidate Topics for the current period,
- `toNextScheduledInspectionAt`, where a move replaces the period's moment and a skip removes it,
- the calendar read, for its entries and its count of Scans left this month,
- `toScheduledInspectionCount` and the estimate, which leave a skipped Inspection out.

### 4. Where a teammate's move shows

Three places, in the order you would meet them:

- **On the calendar.** A skipped Scan stays in view, struck through. The schedule card's "Next brew" section of a
  moved or a skipped slot reads "Moved by maria" or "Skipped by maria", and turning Skip off restores a skip. Without
  this a skipped Scan is invisible and nothing but Undo can restore it.
- **In Brews News, as you lean.** A sixth News Event kind, `scheduleChange`, derived from `schedule_changes` like the
  other five are derived from their tables. It shows only to people who may edit the Topic, on their home, their own
  profile and the Team's news. An undone change leaves the news because its row is deleted.
- **Not in an email or a push.** A move is small, and the news is where the Team already looks.

The cost of the news row is the twelve files a kind passes through, and item 8.

### 5. The mobile calendar library

**Answer:** `@super-calendar/native` 2.23.1 for the app's Day, Week and Month views, one engine in place of Calendar
Kit and Flash Calendar. You chose it on 2026-12-10 after Calendar Kit failed task 8.1. A long press drags in every
view, as a drag does on the web. The schedule card's Day and Time move the next slot from any view, and a press on a
day's number opens the Day view.

**Why Calendar Kit went.** On the iPhone 17 simulator with React Native 0.88.1, Reanimated 4.7.1 and Gesture Handler
3.4.0, a long press put a Calendar Kit 2.5.6 entry into its drag state, but the entry never moved and
`onDragEventEnd` never fired. A plain Gesture Handler pan in the same story moved 128 points, so the simulator and
the gesture stack worked. Flash Calendar went with it, because super-calendar has its own Month view.

**What task 8.1 proved on the simulator**, iPhone 17, on 2026-12-10:

- A long press and a drag moved an entry to a new time in the Day view, to the next day in the Week view, and to the
  next week in the Month view, which keeps the time of day.
- `draggable: false` kept one entry in place while the others dragged. A long press on it scrolled the grid.
- `onDragEvent` returning `false` refused a drop, and the entry went back to where it was.
- At the largest text size the Month view's day cell held three entries with their titles. A day with more shows
  super-calendar's `+N more` line, and `moreLabel` sets its copy.
- `sonner-native` showed a toast whose "Undo" action fired.

**How the wrapper uses it.** A controlled `Calendar` with `mode` of `day`, `week` or `month`, `date` and `onChangeDate`,
and `events` from the read with `draggable: false` on a locked entry. `eventDurationEditable={false}` keeps a drag from
resizing a Scan, and `dragStepMinutes` is 15. It also sets `timeZone`, `weekStartsOn`, a `theme` from Nightshift and
`renderEvent` for the image and title, which spreads the accessibility actions it receives. `onPressEvent` loads the
Topic into the schedule card and `onPressDay` opens the Day view. Every drop returns `false` and tells core, which moves
the entry or shows the refusal's toast. The built-in accessibility actions give VoiceOver and TalkBack a way to move an
entry earlier or later without a drag.

Neither app marks a drop slot as not allowed during a drag. Both outline the entry where it lands, the web's Month view
fills that day, and a refused drop returns with a toast that says why.

Considered:

- React Native Calendar Kit (`@howljs/calendar-kit`, MIT, 2.5.6) for the Day and Week views, with Flash Calendar
  (`@marceloterreiro/flash-calendar`, MIT, 2.0.0) for the Month grid. Calendar Kit's drag failed on React Native
  0.88, as above.
- `react-native-calendars` (Wix, MIT, 1.1314.0): a month grid with no time grid, so it covers one view of three.
- A Nightshift `MonthGrid` built by hand: no longer needed, because super-calendar's Month view holds the entries.

### 6. Components

**New: the two wrappers, under one Nightshift contract.**

| Component | Considered | Why a prop cannot cover it |
|---|---|---|
| The FullCalendar wrapper, `apps/web/src/components/primitives/calendar.tsx` | The Specials charts and the Topics table | Neither lays out time. A time grid with drag is the thing being added |
| The super-calendar wrapper, `apps/mobile/src/components/primitives/calendar.tsx`, for all three views | The web wrapper | FullCalendar draws to the DOM and does not run on React Native |

Both implement the contract `packages/nightshift/components/calendar.ts`, which the component parity check asks of
a primitive both apps keep.

The web wrapper uses FullCalendar Standard at 7.1.5: `@fullcalendar/react`, which in version 7 carries the day grid,
time grid and interaction plugins as its own subpaths, with `@fullcalendar/core` and the `temporal-polyfill` peer. All
are MIT, it supports React 17 to 19, and no Premium package is installed. If version 7 fails task 8.2, version 6.1.22
has the same plugins as separate MIT packages. The wrapper is loaded only by the calendar page. Version 7's skeleton
stylesheet draws no grid lines, so the wrapper imports it with the classic theme's stylesheet, and `calendar.css` sets
the classic palette's variables from Nightshift tokens in place of its palette stylesheet. It uses `eventDrop` with
`revert`, `snapDuration` of 15 minutes, `eventContent` for the entry, `navLinks` with `navLinkDayClick` for a day's
number, and a `longPressDelay` of 500 milliseconds for touch. A memory note keeps `components/primitives/` on the web
for shadcn. AGENTS.md puts a contract's two implementations there, as `topic-image.tsx` is, and this follows AGENTS.md.

**The month above the view is the same `Calendar`, compact.** You first asked for Google Calendar's layout, a month on
the left with the filters under it, and on 2026-12-11 for the month in a card above the view, with the filters in a
menu. The card is a phone's month wide and centered over the view, with Today, the arrows and the month's title at its
top. On the web the month is a second instance of the FullCalendar wrapper in its day grid with `isCompact`: no entries,
a day's number in a small round cell, `dateClick` to move the view, and a class on the dates in view. In the app it is
the same wrapper with `isCompact`, super-calendar's month with no entries. Both apps show the month at every width, as
you asked on 2026-12-11, instead of collapsing it behind the month's title on a phone. So it adds a prop to the contract
and no component and no dependency. If the day grid cannot shrink to a 32 pixel cell, task 8.3 reports it before the
page is built.

**The wrapper does not load the rrule plugin, which you listed.** The server places every entry with the module the
sweep uses, so the cutoffs, the limits, the moves and the skips are already applied. A rule expanded in the browser
would be a second copy of the slot rules that knows none of them. The plugin is MIT and its `rrule` peer is
BSD-3-Clause, so it is free to add if a later view needs it. Say so if you want it loaded now.

**New feature components, each composed from existing primitives.** They are the page itself, not shared building
blocks, and each lives once in `packages/core/components/` with element adapters in both apps:

- `ScanCalendar`: the page body, its header and its filters.
- `ScanCalendarEntry`: the image, the title and the state, drawn inside the `Calendar`.
- `ScanCalendarScheduleCard`: the "Edit Carl's Schedule" card, with the count, the estimate, the loaded Topic's
  row, and `ScanCalendarScheduleForm`, which holds the schedule fields, Pause and `ScanCalendarScheduledSlotFields`, the
  "Next brew" section's Day, Time and Skip.
- `ScanCalendarMonthCard` and `ScanCalendarViewRow`: the compact month's card, and the row over the view with
  Filters, the date and time zone, and the view select.
- `ScanCalendarEstimate`: the schedule card's estimate and its breakdown, whose rows are the existing `DataTable` that
  `OwnerTopicsTable` draws with.
- `ScanCalendarFeedDialog`: the copy and reset dialog. I considered a prop on `PodcastFeedDialog`. Its copy, its
  format switch and its open-in-app button are the podcast's, so covering both would take six copy props and two
  optional sections. The new dialog reuses its element adapters and its reset confirmation instead.

**Changed, each with an optional prop that leaves today's screens as they are.**

| Component | Change | Default |
|---|---|---|
| `ConfirmDialog` on web, `ConfirmDialog` and `showConfirmAlert` on mobile | optional `alternateLabel` with `onAlternate`, optional `confirmVariant`, and optional `isCancelAtStart`, which an alternate turns on | one confirm button, destructive, Cancel beside it |
| `ScheduleFields` in both `EditTopicFields` | exported for the schedule card. Shows the week select for monthly and the time zone line | the week select and the line show only if they apply |
| `InspectionScheduleField` | the `fourth` option and the time zone line | as above |
| web `TimePicker` | lists a scheduled time that is off the half hour as one more row | half hour rows only |
| `UserMenuItems`, `UserMenuIcon`, both icon maps | the "Calendar" row after Account, with lucide's `CalendarDays` | none |
| `toScheduleSentence` | monthly, and the time zone name | none |

**One more new thing on mobile: a toast.** You asked for a success toast with Undo on every move and skip. The web
has `sonner`. Mobile has no toast: its screens use `Alert`. Two ways:

- **`sonner-native` (MIT, 0.27.0), my lean:** the React Native port of the web's library with the same `action`
  shape, mounted once in the root layout with a `toastActions.ts` that mirrors the web's. It is a library, not a
  component we build. Its peers ask for Reanimated 4.1 or later, Worklets, Gesture Handler, Screens, SVG and Safe
  Area Context, and the app has each at a version they accept.
- **`Alert` with Undo and OK:** no new dependency, and every move then needs a tap to dismiss.

### 7. The final copy

Carl's voice, brew where the app already says brew, and inspection for an inspection Topic.

| Where | Copy |
|---|---|
| Menu row | "Calendar", right below "Account" |
| Page title | "Calendar" |
| Views and controls | "Day" / "Week" / "Month" / "Today", with "Previous" and "Next" as the arrow labels |
| Time zone in the header | the time zone's name: "Pacific Time" |
| Schedule card | heading "Edit Carl's Schedule", count "· 12 brews" / "· 1 brew" / "· 0 brews" with "· 1 inspection" after it, estimate "$10.85 this month" |
| Breakdown | title "Your topics this month", columns "Topic" / "Spent" / "Brews left" / "Estimate", and "Total" |
| Toast's estimate line | "About $0.35 less this month." / "About $0.35 more this month." |
| Filters | "Brews" / "Inspections" / "Followed topics", the group "Frequency" with "Daily" / "Weekly" / "Monthly", and the group "Topics" |
| Entry states, as labels | "Brewed" / "Failed" / "Carl is Brewing…" / "Upcoming" / "Retry" / "Skipped" |
| Schedule card's fields | "Pause" with "Carl won't start a brew until you turn this off.", the section "Next brew" with "Day", "Time" and "Skip", and "Open brew" on a past brew's row |
| Who changed it | "Moved by" / "Skipped by" with the author's avatar and username |
| For an inspection Topic | "Next inspection", "Carl won't start an inspection until you turn this off.", and "inspection" for "brew" in the dialog and the toasts |
| Drop dialog | title "Update the schedule", "Move the next brew to Friday at 2:00 PM or all brews for this topic?" ("this brew" for a later slot), "Cancel" / "Next brew" or "This brew" / "All brews" |
| Drop on a passed time | "That time has passed. Move all future brews for this topic to Tuesday at 12:30 PM?" with "Cancel" / "All brews" |
| Zone line in the fields | "Times are in UTC." with the button "Use Pacific Time" |
| New field and options | "Every 2 weeks" and "Monthly", and "Scheduled week" with "First" / "Second" / "Third" / "Fourth" / "Last" |
| Sentence | "Every 2 weeks on Monday at 9:00 AM PT" / "Monthly on the second Wednesday at 9:00 AM PT" |
| Toasts | "Moved to Friday at 2:00 PM." / "Moved future brews." / "Skipped Friday's brew." / "Friday's brew is back." each with "Undo", and "Undone." A schedule field's save shows its new sentence, such as "Weekly on Monday at 9:00 AM PT.", and a pause "Paused brews." |
| Blocked, by frequency | "A daily brew can't be moved to a different day." / "That day already has a brew for this topic." / "A weekly brew can't be moved to a different week." / "A brew every 2 weeks can't be moved to a different two weeks." / "A monthly brew can't be moved to a different month." |
| Blocked, other | "That time has passed. Pick a later one." / "This one is brewing right now." / "This one is running right now." / "That brew already ran." / "Carl retries this inspection on his own, so it stays put." / "This inspection starts on a push, so it has no time to move." / "This brew is skipped. Turn off Skip to move it." / "Only the topic's owner and its team can change its schedule." |
| Conflict | "Someone else just changed this schedule. Carl refreshed the calendar." |
| Any other failure | "Carl couldn't save that. Try again in a moment." |
| News rows | "maria moved AI News's brew to Friday at 2:00 PM" / "maria skipped AI News's Friday brew" / "maria rescheduled AI News: Daily at 2:00 PM PT" |
| Feed | button "Subscribe", title "Add Carl to your Calendar", "Add this link to Google Calendar, Apple Calendar or Outlook and your brews show up there.", "Copy link", which reads "Link copied" after a copy, "The link couldn't be copied. Try again.", "Reset link" |
| Feed reset | "Reset this link?" / "The old link stops working, and any calendar using it stops updating." / "Reset link" / "Keep it" |
| Loading, empty, failed | "Carl is checking his calendar…" / "Nothing on the calendar yet. Give Carl a topic and he'll pencil it in." / "Carl couldn't open his calendar." with a "Try again" button |


### 8. The frozen 0.1.0 contract

`monthly`, `fourth` and the sixth News Event kind each add a value to an enum that `contracts/0.1.0.json` holds as
closed and required: the frequency on the activity, profile, profile page and chat reads, and the News Event kind on
six routes. `scripts/check-contract-freeze.ts` fails on each one, because a 0.1.0 app would fail to parse the
response.

- **My lean: land this before 0.1.0 is submitted, and freeze 0.1.0 again.** `contracts/releases.json` is empty
  today, so no released app holds the old contract. `bun run contract:freeze` writes the snapshot with the new values,
  and the 0.1.0 build knows them. The submit path already stops a version whose snapshot differs from a fresh freeze.
- **If 0.1.0 is submitted first:** ship an app version that knows the new values, raise the minimum app version
  above 0.1.0, mark 0.1.0 retired once its traffic drains, and only then deploy the new values. The apply stops at
  its first task if it finds a 0.1.0 entry in `releases.json`.

Not in this change, because it needs your call: making these enums display enums so the next new value needs no
forced update. The five frequency reads may be closed on purpose, because they fill the edit form and the chat's draft.
Also, `api-contract-freeze` says a display enum is "not permission to extend a frozen enum" while
`acceptsDisplayLabels` in `scripts/contractCompatibility.ts` accepts exactly that. One of them is stale.

### 9. Who sees dollars

**Answer:** the payer alone, through `topic:viewOwnerDetails`. The schedule card's estimate reads "$10.85 this
month", and its breakdown lists the Topics it holds, so it does not look wrong beside a count that holds a teammate's
Topics.

**Your lean: only the person who pays for the Topic.** The permission `topic:viewOwnerDetails` already hides
`monthCostDollars` from everyone but the Topic's owner, and the calendar reuses it for the schedule card's estimate, the
breakdown, the toast's line and the loaded Topic's row. A teammate who moves another member's Scan gets the plain toast
and sees that Topic in the count alone.

One consequence: the schedule card's two numbers can cover different Topics. A Team member's count holds every Topic
they may edit, and their estimate holds the Topics they pay for. The breakdown's rows show which.

The alternative is to show a Team's members the dollars of the Team's Topics. The owner's budget pays for them, so I
would not.

### 10. What a Scan's cost includes

**Answer:** the Scan, its Podcast Episode and its film, through one shared read. The Topic page's, the settings
card's and the activity page's cost this month show that full cost, and a label that says scan cost changes: the
activity page's "Brew costs" drill-down lists each Scan with what it led to.

`monthCostDollars` today sums `scans.cost` alone for a scan Topic. The Podcast Episode's cost and the film's cost
sit on their own rows, each linked to its Scan. The inspection estimate already counts all three.

**Your lean: everything a Scan leads to, the Scan, its Podcast Episode and its film.** You also asked for no second
cost path. Both hold only if the one shared read changes, so:

- `packages/db/topicMonthCosts.ts` becomes the one read of a Topic's cost this month: its Scans with their Podcast
  Episodes and films, and its Inspections through `toInspectionCostSince`. It replaces the three copies in
  `feedData.ts`, `topicScanRows.ts` and `activityTopics.ts`, and the calendar calls it.
- **The Topic page's and the activity page's cost this month rise** for a Topic that records Podcast Episodes,
  because they read the same function. That is a visible change outside the calendar, and it is the honest number.

The alternative keeps a Scan's cost as `scans.cost`. Nothing changes outside the calendar, the three copies still
fold into one, and every estimate runs low by the Podcast Episode and the film.

### 11. The default estimate

**Answer:** as leaned. Task 7.3 gives the user a read-only query, the user runs it on production and returns the
median, and the agent never reads production.

A scheduled Scan's estimate is the first of these that exists:

1. the Topic's own average over its last ten succeeded Scans that were not stopped,
2. its owner's average over their other Topics' Scans, by the same rule,
3. `DEFAULT_SCAN_ESTIMATE_CENTS`, a constant in `packages/contracts/scanEstimates.ts`: **138 cents**, production's
   median from 395 succeeded Scans in the 30 days before 2026-12-10, with their Podcast Episodes and films (25th
   percentile 16 cents, 75th 228, mean 129).

**My lean for the constant: production's median cost of a succeeded Scan over the last 30 days, with what it led
to.** I have no production read in this workflow, so task 7.3 reads it and shows you the number before it is
committed. It is not the per-Scan Budget, `SCAN_BUDGET_USD` at 50 cents: that is the most one Scan may spend, and
it would overstate every new Topic.

The alternative is the per-Scan Budget as a default that is high on purpose, so a new Topic never costs more than
its estimate.

### 12. The overage line

**Answer:** no overage line and no budget line. The monthly budget is an internal ceiling and never shows to a
customer, and the app shows no warning. The breakdown holds the cost so far, the Scans left and the estimate, and
the forecast counts the upcoming entries the calendar shows, so a cutoff in force is already in it.

You asked for an estimated overage line if the forecast passes the plan's included Scans and
`isOverageBillable` holds. The code does not bill that way, so the line as described would always be empty:

- The plan includes Scans by the day, `dailyScanLimit`, not by the month.
- Only a manual Scan past that day's limit bills as overage, in `authorizeManualScan`. A scheduled Scan past the
  limit is skipped by the sweep and waits. A schedule alone never bills overage.
- The overage price lives in Stripe. No dollar amount for it is in the code.

What a schedule can pass is the monthly budget, which is also what turns daily Scans weekly. So:

- **My lean: a budget line.** The breakdown shows the monthly budget, and if the account's spend this month plus the
  forecast passes it, the amount over as its own line. It reads the budget and the spend the account page reads.
- **Alternative: the overage billed so far.** The count of this month's manual Scans that billed as overage, times
  the price, shown only if `isOverageBillable`. It needs a column that records that a Scan billed as overage and a
  setting that mirrors Stripe's price, and it is a fact about manual Scans that no move or skip changes.
- **Alternative: no line.**

## Decisions

Choices that follow from the items above and need no approval of their own.

**One schedule module.** `packages/contracts/scanSchedule.ts` holds every rule, with `Intl` alone:

- `toScanSchedule(topic, inspectionRepository)`: the rule, the time zone and the save time of any Topic.
- `toInstantFromLocalTime` and `toLocalDateTime`: local in a time zone to an instant, and back.
- `toScheduledSlots({ schedule, scheduleChanges, from, to })`: each slot in a range with its date, its instant, and
  whether it is moved or skipped.
- `toScheduledSlotPeriod`: the start and the end of a slot's day, week or month.
- `toCurrentScheduledSlot({ schedule, scheduleChanges, recordedScheduledSlotAts, now })`: the slot the sweep starts, or
  none. It takes each slot a completed scheduled Scan recorded in the last period and a day, not the latest alone,
  because a weekdays slot moved past a later weekday runs after that weekday's Scan.
- `toScheduleChangeRefusal`: why a move is refused, or nothing.
- `toMovedSchedule` and `toWeekOfMonth`: the schedule a move of them all saves.

`toTimeZoneLabel` in `packages/contracts/time.ts` names a time zone, short or long, with `UTC` as itself and a fallback
to the specific name and then the IANA id on a runtime that lacks the generic styles. The device's time zone is
`Intl.DateTimeFormat().resolvedOptions().timeZone` in both apps, with the installed `expo-localization` as the fallback
if Hermes returns none.

**The calendar read.** `GET /api/scan-calendar` takes `from`, `to`, the device's `timeZone` and whether followed
Topics are shown, for at most 62 days. It returns the entries, the Topics with their schedule, version, `canEdit` and
`canScan`, the Teams, and the two counts. An entry is a past Scan or Inspection by its id, or a Scheduled Slot by
its Topic and date, with a state: `succeeded`, `failed`, `running`, `scheduled`, `retry` or `skipped`. The server
places upcoming entries with the same module the sweep uses and applies the two standing rules the sweep applies: no
upcoming entry for a Topic paused by the daily topic limit, and the seven day spacing of the daily Scans cutoff until
the UTC month turns. Filters run in the app. The count and the estimate cover the rest of the UTC month, the month
the budget and `monthCostDollars` follow, and ignore the range. A device's month would give the header two months
for a few hours at each month's end.

**The estimate.** Three small modules, none a second cost path:

- `packages/db/topicMonthCosts.ts`: the one read of a Topic's cost this month, from item 10.
- `packages/db/scanEstimates.ts`, beside `inspectionEstimates.ts`: each Topic's estimate for one Scan, from item 11.
- `packages/contracts/scanEstimates.ts`: `toMonthEstimateCents` over the cost so far, the estimate for one Scan and
  the slots left from `toScheduledSlots`. The calendar read, each write and the tool all call it, so they agree.

An inspection Topic goes through `loadInspectionEstimateCents` and `toScheduledInspectionCount`, as
`loadScheduledInspectionCentsLeft` does today. The calendar read returns the estimate with one row for each Topic
the user pays for. Each write returns the Topic's new estimate,
and the toast's line is the difference from the one the app held.

**Libraries and licenses.** Read from the package registry on 2026-12-10. The repository is AGPL-3.0.

| Library | Version | License | Used for |
|---|---|---|---|
| `@fullcalendar/react`, with `@fullcalendar/core` and `@full-ui/headless-calendar` | 7.1.5 | MIT | the web wrapper |
| `temporal-polyfill` | 1.0.9 | MIT | FullCalendar's peer. Brings `temporal-spec` (Apache-2.0) and `temporal-utils` (MIT) |
| `@super-calendar/native`, with `@super-calendar/core` | 2.23.1 | MIT | the app's Day, Week and Month views |
| `@legendapp/list` | 3.9.3 | MIT | super-calendar's list peer |
| `date-fns` | 4.4.0 | MIT | super-calendar's date peer |
| `sonner-native` | 0.27.0 | MIT | the app's toast |
| `timezones-ical-library` | 3.1.0 | Apache-2.0 | the feed's `VTIMEZONE` |
| `ical.js` | 2.2.1 | MPL-2.0 | a dev dependency that parses the feed in one test |
| Not installed: `@fullcalendar/rrule` | 7.1.5 | MIT, with `rrule` BSD-3-Clause | see item 6 |
| Never installed: FullCalendar Premium, such as `@fullcalendar/resource-timeline` | | its own terms, not MIT | |

MIT, BSD-3-Clause and Apache-2.0 are permissive licenses that an AGPL-3.0 work may include with their notices
kept. MPL-2.0 names the AGPL as a license its files may be combined under, and `ical.js` runs in one test and does
not ship. This is a reading of the license texts and not legal advice. Each mobile package is pinned to the
newest version the three day release age in `bunfig.toml` allowed on 2026-12-10: `sonner-native` 0.28.0 and
`@legendapp/list` 3.9.4 were too new.

**The writes.** All in `apps/api/scanCalendar/`:

- `POST /api/topics/:id/schedule-changes` with `kind`, `scheduledSlotDate`, `movedTo`, `timeZone` and
  `scheduleVersion`. For `moveAll` the server derives the schedule from `movedTo` and `timeZone`.
- `DELETE /api/topics/:id/schedule-changes/:scheduleChangeId` with `scheduleVersion`, for Undo and turning Skip off.
- `PATCH /api/topics/:id/schedule` for the schedule card's fields, so the card does not need the whole edit payload. It
  and `PATCH /api/topics/:id` both call `saveTopicSchedule`, which is where the daily topic limit is checked.
- A refusal is a 409 with `{ error: "conflict", scheduleVersion }`, a 403, or a 422 with a `reason` the app maps to
  its copy.

`createTopicPayload`, `updateTopicPayload` and the chat turn payload gain an optional `scheduledTimeZone`, and
`updateTopicPayload` an optional `scheduleVersion`. Optional request fields pass the contract freeze.

**Live refresh.** The page reads its range again every 60 seconds while it is in view, through each app's existing
visibility check. A running entry reuses the existing scan and inspection status polls and reads the range once it
finishes.

**The feed.** `scan_calendar_feed_tokens` holds one random token for a user, created on the first read like the
podcast feed's. `GET /api/scan-calendar/feed` returns the url and `POST /api/scan-calendar/feed/reset` replaces the
token. The document is `/api/calendar-feeds/<token>.ics` beside the podcast feed's route, so it stays on the `app`
service with no new public route, and it joins the rate limit rule and the path redaction that name the podcast
feed. The serializer is written by hand in `apps/api/scanCalendar/scanCalendarFeed.ts`: escape, fold at 75 bytes,
CRLF. One event for a Topic with `UID` from the Topic id, `SEQUENCE` from the schedule version, `DTSTART` at the
first slot after the last schedule save, and 15 minutes long. `timezones-ical-library`, Apache-2.0, supplies each
`VTIMEZONE`. I considered `ical-generator`: it writes less by hand and still needs the same time zone package, and the
feed is five properties and two rules. The test reads the feed through `ical.js` as a dev dependency.

**MCP.** `apps/api/mcp/scanCalendarTools.ts` registers `read_scan_calendar`, `move_scan` and `skip_scan` after the
inspection tools, so every earlier tool keeps its place. `move_scan` takes `topic_id`, `date`, `to`, `all` and
`time_zone`. `skip_scan` takes `topic_id`, `date` and `restore`. They call the same functions the routes call and
read the schedule version themselves. The frequency list in `topicEditTools.ts` reads `toScanFrequenciesSentence`.

**Names for the domain-model skill.** Schedule Change (`ScheduleChange`, `schedule_changes`), Scheduled Slot
(`scheduledSlot`, derived), Scan Calendar (`scanCalendar`, copy says Carl's Calendar), Scan Calendar Entry
(`ScanCalendarEntry`, derived), Scan Calendar Feed (`scan_calendar_feed_tokens`), and schedule time zone
(`scheduledTimeZone`).

**Made during the apply.** You asked on 2026-12-10 that the apply run without a pause and record each choice here.

- The app's Month view drags. Calendar Kit had none, so the design kept the Month view still. super-calendar's Month
  view drags by whole days and keeps the time of day, so the app now matches the web, and the spec's app scenario
  says so.
- A drag never resizes a Scan. The wrapper sets `eventDurationEditable={false}`, because an entry's length is a fixed
  15 minutes and only its start means anything.
- Task 8.2 checked FullCalendar 7.1.5 in the Calendar story at desktop width, light and dark. A drop moved an entry
  across days and snapped it to 15 minutes, landing at 4:45. A drop into the past returned with its toast. In the Month
  view a mouse drag and a touch drag after a long press each moved an entry by days. `navLinkDayClick` replaced
  FullCalendar's own switch to the Day view. Two things differ from what the design read: `dayMinWidth` needs a Premium
  plugin, so the compact month takes its width from its container, and `eventColor` is transparent so the entry's own
  box draws its look.
- The wrapper always calls `revert` on a drop and tells the caller, which moves the entry by passing new events. The
  entries stay controlled, so the dialog, a refusal and a conflict all start from the same place.
- An entry is drawn 30 minutes long in the Day and Week views, so its image and title fit. Its start alone means
  anything, and the feed's event stays 15 minutes long.
- The compact month marks the days in view with the secondary fill. In dark mode the accent fill matches the page
  color, so it would not show.
- Task 8.4 checked the mobile wrapper's stories on the iPhone 17 simulator. A long press dragged Coffee Roasting from
  3 PM to 4 PM. A drop into the past came back, and the locked running entry stayed put while the same gesture
  scrolled the grid. The Month and compact month stories match the web, light and dark. Both apps draw only the weeks
  a month needs, so the web sets `fixedWeekCount` to false. The compact month in the app sets its own size, because
  a header or a sheet gives it no height.
- The app's toast host is a `sonner` primitive over sonner-native, mounted once at the root with the web's top-center
  position, close button, and rich colors. Its story uses the root's host, because a second host shows each toast
  twice. The app's other notices keep `Alert.alert` until they move to toasts.
- The calendar's Topic carries `slotFrequency`: the frequency the sweep will really run once a budget cutoff turns
  daily into weekly, and null for a Topic that only runs on push. The calendar draws slots from it, never from the
  saved frequency.
- `GET /api/scans/:id` now returns the Scan's own row beside its note: its times, counts, cost and summary. The
  calendar's scan note then shows the Scan history's recap with no second read. A visitor still sees no cost.
- `toNextUtcMonthStart` moved to `packages/contracts/`, because the estimates and the calendar read both need it.
- A 403 on a schedule write shows "Only the topic's owner and its team can change its schedule."
- One read covers the weeks that hold the date's month, so moving between Day, Week and Month inside a month reads
  nothing new.
- The filters are one Filters menu, as you asked on 2026-12-11: Brews, Inspections and Followed topics, then a divider
  and the listed Topics in name order. Each choice shows or hides its entries, and every Topic starts checked. The menu
  reuses the inspection page's checklist menu, the `InspectionFilterElements` popover on the web and sheet in the app,
  with the same Filters button. The Team filter is gone because the menu you described has none, so the calendar read
  no longer returns the Teams.
- The Filters menu also has a Frequency group, as you asked on 2026-12-24, between Followed topics and the Topics:
  Daily covers Daily and Weekdays, Weekly covers Weekly and Every 2 weeks, and Monthly covers Monthly, so every Topic
  falls under one choice. An inspection Topic goes by its plan's frequency. Each choice has an icon: Brews the Topics
  menu's coffee cup, Inspections the inspection icon, Followed topics the follow action's paw print, Daily lucide's
  `Clock`, Weekly `CalendarDays`, and Monthly `CalendarClock`.
- A Topic's schedule can be paused, as you asked on 2026-12-24. The schedule card's "Pause" switch saves
  `topics.schedule_paused_at` through the same version guard as a move, and it bumps `scheduleVersion`. While it is
  set the scan sweep and the scheduled Inspections skip the Topic, and the calendar, the feed, the count and the
  estimate hold no upcoming slot for it. A manual Scan or Inspection still starts. Turning it off keeps the schedule,
  its moves and its skips. The pause is a column on the Topic and not a frequency, so the Topic edit and its daily
  topic limit stay as they are.
- A user with Inspections and no scan Topics reads "· 0 brews · 2 inspections", so the count always names brews.
- `offQuarterHour` and `noScheduledSlot` show the generic failure text, because the calendar never sends either.
- The schedule card's frequency select leaves the daily topic limit to the server. A save past the limit shows the
  Topic editor's own words in a toast and puts the field back, so the card has no quota line.
- Every entry drags, and core decides each drop with `toDropDecision`: refused, a move of one at once, the scope
  dialog, or the passed-time move of them all. A refusal returns the entry with a toast that says why, so the
  calendar contract needs no `eventAllow` and no `onDropRefused`.
- The web passes `canPurchase` as true, and the app passes the store's own answer from `usePurchaseOffers`. The
  daily-limit toast names the plans in words and, where the user can buy one, has a "See plans" action that opens the
  plans page on both apps.
- The Skip switch works only on the Topic's next slot, which is still ahead. A skip in the past has nothing to restore.
- `ScanCalendar` is split into `useScanCalendarActions` and the Header, FilterMenu, MonthCard, ViewRow,
  ScheduleCard, Status and Overlays parts, because Biome refuses a function more complex than 15.
- Today, the arrows and the month's title sit at the top of the month's card, and the row over the view holds the
  Filters menu at the left and a select of the views at the right, as you asked on 2026-12-11. Today, Filters and the
  view select are plain page buttons, the card's fill with a border, because the field fill and the outline fill
  disappeared against the dark page. Subscribe is the title row's highlighted button. The page keeps the other pages'
  gutters, and the Day and Week views fill the window under the header, never shorter than eight hours.
- The date in view and the time zone's name sit centered between Filters and the view select in the display font, as you
  asked on 2026-12-11: "Friday, December 11, 2026 · Pacific Time", or "12/11/26 · Pacific Time" on a phone. The time
  zone left the header so it shows once. Non-breaking spaces keep each half whole, so a 375 pixel row wraps the label
  only after the dot.
- The month's card sits at the left, and a card headed "Edit Carl's Schedule" fills the rest of its row with the count
  and the estimate, as you asked on 2026-12-12. The header keeps the title and Subscribe. The row wraps, so the
  schedule card drops under the month once both no longer fit, at phone width among others.
- A valid drop opens "Update the schedule", which asks whether to move the next Scan, or this Scan for a later slot,
  or all Scans, with Cancel at the left and All brews highlighted. A drop on a passed time asks only the move of them
  all, and a weekdays Scan dropped on another day of its week moves at once. A refused drop goes back with a toast
  that says why. The ConfirmDialog's `alternateLabel`, `onAlternate`, `confirmVariant` and `isCancelAtStart`
  serve the dialog.
- A press or a drop on an entry loads its Topic into the "Edit Carl's Schedule" card and never opens the Topic's page,
  on the web and in the app. The card shows the Topic's search result row, its schedule fields with Pause, and the
  "Next brew" section with Day, Time and Skip. Each field saves as soon as it changes with a toast, and a failed save
  puts it back, so the card has no Save or Cancel. The dashed line under the heading shows only while a Topic is
  loaded. A past Scan's note opens from "Open brew" on its row.
- An entry's thumbnail shows no inspection badge, and an hour takes 96 pixels in the Day and Week views, so an
  entry's 30 minutes show its whole thumbnail.
- "Followed topics" is checked when the page opens, and on the web every entry shows the move cursor through
  FullCalendar's `eventClass` callback, as you asked on 2026-12-11 in a fork of this session.
- A Topic still in UTC, which the backfill gave every Topic, reads in the browser's or the device's time zone at the
  same moment, as you asked on 2026-12-12: its sentence, the schedule card, the Clipboard and both edit forms show "9:00
  AM PT" for a 17:00 UTC slot in winter, and a save from either form stores that time zone. The client reads it, because
  the api has no time zone on a read. A weekdays or monthly schedule whose time crosses midnight keeps UTC, because its
  days would change, and a Topic that chose UTC can't be told from the backfill, so a viewer in UTC is the only one who
  still sees UTC. The inspection Clipboard now passes the Topic's time zone, which it had left out.
- `biweekly`, which copy calls "Every 2 weeks", joins the frequencies between `weekly` and `monthly`, as you asked on
  2026-12-13, folded into this change rather than built on the rolling window, so the sweep, the calendar, the feed and
  the tools read it as a slot. Monthly stays the Nth weekday of the month. A biweekly Topic stores `scheduledWeekStart`,
  the Sunday of a week it runs in, because every other week needs a fixed start: deriving it from `scheduleSetAt` would
  shift the weeks on a save that changes only the time. A save that sets biweekly takes the week of the first slot on or
  after the save, a save that keeps biweekly and its day keeps the week, and a move of them all takes the week of the
  drop. Its period, for the sweep and for a drop, is its two weeks. It counts against no daily topic limit, and no
  budget cutoff touches it, because the cutoffs read `isDailyFrequency` alone. The feed writes `FREQ=WEEKLY;INTERVAL=2`
  from a `DTSTART` in a week it runs in. Every plan offers it, as every plan offers monthly. Shown in another time zone,
  a biweekly schedule whose time crosses midnight keeps UTC, as weekdays and monthly do, because its weeks would change.
  The web frequency select widened from `w-32` to `w-36`, because "Every 2 weeks" was cut off at 375 pixels.
- A failed read reads "Carl couldn't open his calendar." centered above the month, with Try again as a plain page
  button with the refresh icon the chat's retry uses. Its icon is highlighted, and the Filters icon is not.
- The checklist menu's `Menu` element gained an optional `triggerVariant`, the one Specials' select takes, so the
  calendar's Filters button is a plain page button and the inspection page's menus keep the field.
- The app's compact month takes its container's width, as the web's does, so it fills its card instead of sitting at
  the card's left at a fixed 288 points.
- The component tests for the drag and the toasts run the pure functions the hook calls: `toDropDecision` and
  `runScheduleWrite`. Core has no renderer, and adding one for these tests alone would be a
  new dev dependency. The drag itself was checked in the browser at desktop and phone width.
- Both component browsers read one fixed week from `packages/core/lib/scanCalendarStories.ts`: Wednesday, December 9
  2026, with an owned daily Topic, a Team's weekdays Topic that maria moved, a followed weekly Topic and a failed
  Inspection with its retry. The tests read the same week.
- A past Scan's note reads the Topic's page beside the Scan's note, as the Scan history does, because the Scan's
  Findings and the links the note may show come from the page read. The note shows once both reads are in.
- The app's `ScheduleFields` takes only the schedule's fields of `useTopicFields`, and gains `shouldShowQuota`, so the
  schedule card builds that shape from its draft without the daily allowance line. The Topic edit renders it unchanged.
- `toSeeAccountToastAction` left the app because nothing used it once the calendar's toast took "See plans".
- The app's screen uses `PageScreen` with `header={false}`, because the shared header draws the title row with its
  `PageHeading`, so the title shows once. Pull to refresh is left out because the calendar polls every minute.
- The app's Day, Week and Month views take a fixed 34rem height inside the scrolling screen, and the web's take the
  window's height less the header, so the grid scrolls inside the view on both.
- The schedule card's Day select lists the days a move of the next slot may pick, and its Time select every half hour
  and the slot's own time, so neither app needs a date or time picker.
- `/calendar` joins the app's signed-in deep links, so a visitor's link opens sign-in first.
- The schedule card has no estimate preview. Each save returns the Topic's new estimate, and the toast's line says
  how much it changed.
- The feed is served at `/api/calendar-feeds/<token>.ics` from `scanCalendarRoute.ts`, as this design says, not from
  `documents.ts` at the root as task 10.1 named it. The root's documents go to `web`, and `/api` keeps the feed on
  `app` with no new public route. The general limit skips it on a read beside the podcast feed, because a calendar
  service fetches many users' feeds from shared addresses. `toReportedPath` reports any path after
  `/api/calendar-feeds/` as `/api/calendar-feeds/:tokenFile`.
- The feed answers with `Cache-Control: private, no-store` and no ETag. Calendar apps fetch it on their own schedule,
  about hourly, and the document is a few kilobytes.
- A feed event's `DESCRIPTION` is the Topic's url, and every event of a Topic shares its `UID`, `SEQUENCE` and
  `DURATION`. A moved slot's event starts at the move's instant in UTC. A Topic whose time zone `timezones-ical-library`
  does not know is left out of the feed rather than written with a time zone no app can read.
- `timezones-ical-library` 3.1.0 and `ical.js` 2.2.1 use the api's caret ranges, like its other dependencies.
- The feed dialog reuses each app's podcast feed dialog elements, and each app's `ScanCalendarFeedDialog.tsx` also
  exports the header's `ScanCalendarFeedButton`. It has no button that opens a calendar app, because Google, Apple and
  Outlook each subscribe from a pasted url. A feed read or reset that throws counts as a failure, so the dialog shows
  its failed line instead of loading forever, as it did in Storybook, which has no api client.
- The refusal lines and the noun moved from core's `scanCalendarCopy.ts` to
  `packages/contracts/scanCalendarRefusals.ts`, and the schedule sentence to `packages/contracts/scheduleLabels.ts`, so
  the MCP tools and both apps say the same words. The tools word three lines of their own: a date with no slot, a time
  off the quarter hour, and a stale read. The page's pickers never send the first two, and the page's line for them says
  to try again, which would mislead a caller.
- `move_scan`'s `to` is a date and time read in `time_zone` or the Topic's time zone, or an ISO instant with its offset.
  `read_scan_calendar` reads its dates in `time_zone` or UTC, and with no dates covers now to seven days on. It returns
  at most 200 entries and says to name fewer dates past that, which a week of every Topic fits.
- `skip_scan` with `restore` finds the slot's skip by its date through `loadSkipScheduleChangeId` in
  `scheduleChangeSaves.ts` and undoes it under the version it read. A Topic the caller may not see gets the same line as
  a follower, so a private Topic's existence stays hidden. On a server bound to a Topic, the read shows that Topic
  alone, and the month's counts and totals stay the account's.
- `move_scan` with `all` says that every Scan moved from the new start on, not the new schedule sentence, so the tool
  needs no second read.
- A Schedule Change's news row is a seventh arm of the news union, last in `newsEventKinds`, so it sorts last among
  rows of one time. Its editor rule is `toOwningTeamEditFilter` in SQL, applied only to a reader's home, own profile
  or a Team's news; another person's profile and a visitor read none.
- The row's change is read per page by `loadNewsScheduleChanges`, not stored on the row. A move of them all keeps its
  frequency, so its sentence is the Topic's current frequency at the moved start in the Topic's time zone. If the owner
  later changes the frequency in the editor, an older row names the new one. A frequency change through the editor is
  rare and makes no row of its own, so I took that over a stored copy.
- A move's line reads the reader's clock with no time zone ("to Friday at 2:00 PM"), a skip names its slot's weekday
  from the slot date, and a move of them all ends with the schedule sentence and its time zone. A change by a deleted
  account reads "Someone". The row's icon is the menu's lucide `CalendarDays`, and `read_news` returns the change object
  as is.
- The Schedule Change news checks live in `apps/api/news/scheduleChangeNewsSmoke.ts` with their own people and Topic,
  run at the end of `bun run smoke:news`, because the news smoke's other checks count exact rows. The news story's
  week ends on a Schedule Change, a move of them all that reads the same in every time zone, so the five kinds before it
  keep the pages that the MCP view tests and the UI captures read.
- The calendar's client calls are registered in a new `packages/contracts/scanCalendarRouteContracts.ts`, and the
  device time zone's two exports join `API_ROUTE_HELPERS` because they call no route. `contracts/releases.json` is
  empty, so no submitted app reads 0.1.0, and I froze 0.1.0 again instead of adding a version. The new news kind and
  the monthly frequency would otherwise fail it.
- The Carl's Calendar docs page is `account/carls-calendar.md`, beside Specials, because both open from the user menu.
  Its screenshot is the page's Week view. The page says the feed covers the reader's topics and their teams'
  topics, because the feed reads only the Topics they may edit, and that a calendar app refreshes it on its own
  schedule.
- The app's See plans action on the daily topic limit's toast lives in `apps/mobile/app/calendar.tsx`, the screen that
  reads `usePurchaseOffers`, so the purchase path check sees the rule beside the link. A shared toast helper would
  have to be listed in `scripts/checkPurchasePaths.ts` with a reason, and only the calendar uses it.
- `calendar` joins `RESERVED_USERNAMES`, as every root route does, so no new account takes the page's slug. Profiles
  live after `/profiles/`, so an account that already holds the name keeps its page and needs no rename.
- The app's Month view gives each entry 38 points through super-calendar's `chipHeight`, the image with the entry's
  padding and border, so a day shows the entries that fit and ends in a "+2 more" row worded as the web's, which opens
  the library's list of the day. The library's default fits one line of text, and the thumbnails stacked over the next
  week's row.
- The app's entry box fills its slot, as the web's does, so a 30-minute entry in the Day and Week views shows its
  whole image and border.
- Every drop in the app returns, as the web's does, and the caller moves the entry by passing new events.
  super-calendar keeps an accepted drop at its new time until the events change, so a move whose write failed stayed
  where it was dropped.
- The schedule card's Day, Time, Skip and Pause are checked in the live walk, because the page story has no topic read
  in Storybook on either app.
- Each new mobile package is pinned exact to the newest version the release age allowed: `sonner-native` 0.27.0,
  `@legendapp/list` 3.9.3 and `date-fns` 4.4.0. `sonner-native` 0.28.0 clears the release age on 2026-12-11.
- `main` took migrations 0232 through 0241 while this change was open, so its two migrations became one,
  `0242_scan_calendar`, generated again from the schema. It keeps the `lock_timeout` line first and the backfill of
  each scan Topic's time last. The dev database already held its tables and columns, so its journal row was added
  there by hand and the migration was not run twice.
- The four calendar writes report server events in main's telemetry inventory: `schedule_change_saved` and
  `schedule_change_undone` by the change's kind, `topic_schedule_updated` by the frequency, and
  `scan_calendar_feed_reset`. The page keeps the page view and screen events alone, and `move_scan` and `skip_scan`
  report `schedule_change_saved` through the same save.
- The time zone line test pairs New York with Detroit, both Eastern Time. Bun names Vancouver "Pacific Time (Canada)",
  so Vancouver and Los Angeles show the line, which is true of their names.
- A drop on a time of its own period that has passed can still move all of a Topic's slots, because that rewrites the
  rule and the next slot follows the new time. The one slot never moves into the past. Its dialog drops the one-slot
  choice and asks "That time has passed. Move all future brews for this topic to Tuesday at 12:30 PM?" with Cancel at
  the left. A move of them all whose schedule comes out unchanged still moves only the one slot, so a passed time is
  refused there.
- The toast after a move of them all says "Moved future brews.", with its Undo.

## Risks / Trade-offs

- **Every scan time changes on the deploy day under option A** → item 1 offers B, and either way the calendar and
  the sentence show the new time from the first minute.
- **A UTC Topic seen from another time zone has an odd allowed day.** Its day runs 4:00 PM to 4:00 PM in Los Angeles, so
  that band is the only drop a move of one allows → the time zone line and "Use Pacific Time" fix it in one save,
  and B makes most owners want to.
- **The sweep reads a row for each scan Topic every run** → narrow, indexed, and named above with its way out.
- **A first Scan and a slot an hour apart both run** → item 1, and the owner can skip the slot.
- **One version for a Topic refuses some moves that do not collide** → a toast and a refresh, and no lost write.
- **`@super-calendar/native` releases often, and the app pins 2.23.1** → task 8.1 proved its drag, lock and
  refusal on React Native 0.88, and task 14.4 walks every view on both platforms before the ship.
- **The estimate is an average and not a quote** → the copy says "About", and ten Scans smooth one odd day.
- **The Topic page's cost this month rises under item 10's lean** → it is the cost the owner's budget already
  pays, and the release note says so.
- **A Team member's count and estimate cover different Topics** → the breakdown lists the Topics the estimate holds.
- **The calendar shows a scheduled Inspection that may not start**, because the commit has not moved or the budget
  refuses it → the entry stays outlined until its period ends and then leaves. The calendar does not predict a
  commit.
- **The feed lags.** Google reads a subscribed url every several hours → the docs say so, and `SEQUENCE` makes each
  read apply the change.
- **The feed does not show the daily Scans cutoff or a paused day** beyond leaving a paused Topic out → it holds the
  schedule, and the calendar page holds what will really start.
- **The inspection reserve stays on the UTC month** while the month rule moves to the Topic's time zone. A Topic on the
  last evening of a month west of UTC can start two Inspections in one UTC month, and the reserve counts one at a
  time → off by one Inspection for that edge, never a missed start.
- **A rollback after a monthly Topic exists** → the old sweep has no window for `monthly`. Before rolling back, set
  each monthly Topic to weekly with one update.

## Migration Plan

1. Confirm `contracts/releases.json` has no 0.1.0 entry. If it has one, stop and follow item 8's second path.
2. Land the schema, the schedule module and the sweep with their tests. The migration runs on deploy before the new
   sweep's first run, and `schedule_set_at` keeps every slot before it from starting.
3. Land Schedule Changes, the calendar read and writes, the feed and the tools.
4. Land the web page, then the mobile page, then the docs.
5. Freeze 0.1.0 again and run the gate.
6. After the deploy, watch the sweep's waiting count and longest wait for two days, and raise capacity if it reports.

It ships as one change through `/ship`. Rollback is a redeploy of the earlier image: every schema change is additive,
and the earlier sweep reads none of the new columns.

## Open Questions

None. The answers of 2026-12-10 open each Decide first item, and item 11's default estimate is 138 cents.
