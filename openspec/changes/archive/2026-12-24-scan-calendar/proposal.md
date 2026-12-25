# Carl's Calendar

## Why

A Topic's editor shows a scheduled time and day, but the scan sweep never reads them. It rescans a Topic on a rolling
window after its last completed Scan, so "Daily at 9:00 AM" is a sentence the product does not keep. A user cannot see
when their Scans and Inspections will run, cannot move one, and cannot skip one. Every schedule is also judged in UTC,
so a weekdays Topic owned in Los Angeles treats Friday evening as a weekend.

This change makes the schedule true, then shows it. Scans start at their scheduled slot in the Topic's own time zone,
and a new page, which copy calls Carl's Calendar, lists every Scan and Inspection a user can see, past and upcoming,
where a drag moves one.

## What Changes

- **Scans run at their slot.** The prerequisite, built first. The sweep starts a Topic's scheduled Scan at its
  scheduled time, day and week, instead of a rolling window after the last completed Scan. A manual Scan records no
  slot. The dispatch limit, the daily spend cutoffs, the monthly budget cutoffs, the first Scan exemption and the scan
  line keep their rules. The line orders by slot, earliest first. **BREAKING** for scan timing: after the deploy an
  existing Topic scans at its stored time, read as UTC, not 24 hours after its last Scan. The design's first item
  offers a migration that sets each stored time from the Topic's last Scan, so no scan time moves.
- **Schedules carry a time zone.** A Topic stores an IANA time zone beside its local time. Existing Topics and
  inspection Topics backfill to `UTC`. A save that changes the schedule writes the time zone of the device that saved
  it. Daily, weekdays, weekly and monthly rules are judged in the Topic's time zone, and the time holds across daylight
  saving. Every schedule sentence names its time zone.
- **Monthly Topics.** `monthly` joins the Topic frequencies: a chosen weekday of the first, second, third, fourth or
  last week of a month, through the code Inspections already use. `fourth` is new for both, see the design.
- **Every 2 weeks.** `biweekly` joins them too: a chosen weekday every other week, from a stored week start. Both new
  frequencies are on every plan, Free included, and count against no daily topic limit.
- **Schedule Changes.** A new domain noun: one move of one scheduled Scan or Inspection, one skip of one, or one move
  of them all, with who made it. The sweep, the inspection schedule, the count of Scans left this month and the
  inspection estimates read them.
- **Pause.** An editor may pause a Topic's schedule. No scheduled Scan or Inspection of the Topic starts until the
  pause is turned off, and its schedule, moves and skips stay as they were.
- **The calendar page** at `/calendar`, code name `scanCalendar`, from the user menu on web and mobile. Day, Week and
  Month views, a Filters menu by kind, frequency and Topic with followed Topics among its choices, live refresh, and an
  "Edit Carl's Schedule" card that a press or a drop loads with the Topic's row, its schedule fields, Pause, and its
  next Scheduled Slot's Day, Time and Skip. Each field saves as soon as it changes.
- **No hand-built calendar.** The web wraps FullCalendar Standard, its MIT packages alone and no Premium plugin, in one
  Nightshift component. The app wraps `@super-calendar/native` (MIT) for the Day, Week and Month views, after React
  Native Calendar Kit's drag failed on React Native 0.88 in task 8.1. Every library's license is permissive and fits
  this AGPL-3.0 repository. The design lists each one.
- **Drag to move** the next Scan, this Scan or all Scans, which a dialog asks after a drop, with drop rules that keep
  one Scan in a period, a toast with Undo, a conflict response for two people who move the same Scan, and a row in
  Brews News for the Topic's editors. In the app a long press drags in every view.
- **The month's estimate.** The schedule card shows what the month's Scans and Inspections have cost so far plus a
  forecast of the scheduled ones still to come, with every move and skip applied, to the person who pays for the Topics.
  A press opens a breakdown by Topic. The forecast uses each Topic's average cost over its recent succeeded Scans and
  the existing inspection estimates. The estimate updates after every move, skip, Undo, pause and frequency change, and
  the toast names the change. One shared function computes a Topic's cost this month for the Topic page, the activity
  page and the calendar.
- **A private iCal feed** per user, from an "Add Carl to your Calendar" dialog with copy and reset buttons.
- **Three MCP tools**: `read_scan_calendar`, `move_scan` and `skip_scan`. `create_topic` and `edit_topic` take
  `monthly`, the week and a time zone. The read returns the month's estimate for the caller's own Topics.
- **The unreleased 0.1.0 mobile contract is frozen again** before it is submitted, because `monthly`, `fourth` and a
  sixth News Event kind extend enums it holds as closed. The design names the order to follow if 0.1.0 is submitted
  first.

Out of scope: import or two-way sync, a Year view, "This and following", changing a frequency by drag, an MCP view
for the calendar, and calendar tools in the in-app chat.

## Capabilities

### New Capabilities

- `scan-calendar`: the calendar page, its views, header, filters, entries and their states, the Edit Carl's Schedule
  card, live refresh, the user menu row, web and mobile parity, and the month's estimate with its breakdown and its
  toast line.
- `scan-schedule-changes`: moving and skipping a scheduled Scan or Inspection, the drop rules, the drop dialog's
  Next brew and All brews, Undo, pausing a schedule, who may change a schedule, the conflict response, and what reads
  a Schedule Change.
- `scan-calendar-feed`: the private iCal feed, its url, its reset, and how rules, moves and skips map to RFC 5545.

### Modified Capabilities

- `scheduled-scans`: a Topic is scheduled at its slot instead of a rolling window, the sweep orders by slot, a manual
  Scan records no slot, and the sweep reads Schedule Changes and reports how late Scans start.
- `topic-scheduling`: the monthly frequency with its week of the month, the schedule's time zone, the sentence that
  names the time zone, and a time that is off the half hour.
- `repository-inspections`: an inspection schedule is judged in its Topic's time zone instead of UTC, takes `fourth`,
  and reads Schedule Changes.
- `topic-detail-page`: an inspection Topic's Schedule line reads in the Topic's time zone, and a Topic's cost this month
  counts each Scan's Podcast Episode and film through one shared read.
- `news`: a sixth News Event kind, a Schedule Change, listed only to a viewer who may edit its Topic.
- `mcp-server`: the three calendar tools, and the schedule arguments of `create_topic` and `edit_topic`.
- `docs-site`: the inspection schedule's docs name the Topic's time zone, and the calendar gets a guide.

## Impact

- **Database** (`packages/db/schema/`): `topics` gains `scheduled_time_zone`, `scheduled_week_of_month`,
  `schedule_set_at` and `schedule_version`. `scans` gains `scheduled_slot_at`. Two new tables, `schedule_changes` and
  `scan_calendar_feed_tokens`. The `frequency` enum gains `monthly` and `week_of_month` gains `fourth`. One generated
  migration. The design's first item decides whether it also sets each scan Topic's stored time from its last Scan.
- **Contracts** (`packages/contracts/`): `enums.ts`, a new `scanSchedule.ts` that holds every slot rule and that
  `inspectionSchedule.ts` reads, a new `scanCalendar.ts`, `topicPayloads.ts`, `topicUpdates.ts`, and `time.ts`.
  `contracts/0.1.0.json` is written again by `bun run contract:freeze`.
- **Worker** (`apps/worker/`): `scheduledTopicFilter.ts`, `scheduledTopicPages.ts`, `scheduledTopicScans.ts`,
  `scheduledInspections.ts`, `schedule.ts`, and `packages/pipeline/scan.ts` for the slot a scheduled Scan records.
- **API** (`apps/api/`): a new `scanCalendar/` folder with the calendar read, the Schedule Change routes and the feed
  token routes, the feed document in `documents.ts`, `topic/createTopic.ts`, `topic/updateTopic.ts`, `news/`, `mcp/`,
  `rateLimit.ts`, and `packages/contracts/reportedPath.ts`.
- **Web** (`apps/web/`): the `/calendar` route and `ScanCalendarPage`, the calendar primitive over FullCalendar,
  `TopicInfo`, `ConfirmDialog`, `EditTopicFields`, `TimePicker`, `UserMenu`, and their stories.
- **Mobile** (`apps/mobile/`): the `/calendar` route, the calendar primitive over `@super-calendar/native`,
  the same component changes, a toast for Undo, stories, and `parity.md`.
- **Cost** (`packages/db/`, `apps/api/topic/`): one shared read of a Topic's cost this month in place of the three that
  `feedData.ts`, `topicScanRows.ts` and `activityTopics.ts` each hold, a new `scanEstimates.ts` beside
  `inspectionEstimates.ts`, and `packages/contracts/scanEstimates.ts` for the arithmetic the calendar read, the writes
  and the tool share.
- **Core and Nightshift**: `packages/core/components/ScanCalendar.tsx` with its hooks and lib,
  `packages/core/lib/labels.ts`, `topicSchedule.ts`, `UserMenuItems.tsx`, and the contract
  `packages/nightshift/components/calendar.ts`.
- **Dependencies**: `@fullcalendar/react` (MIT) with its `temporal-polyfill` peer (MIT) on web. On mobile
  `@super-calendar/native` (MIT) with its `@legendapp/list` and `date-fns` peers (MIT), and `sonner-native`
  (MIT). `timezones-ical-library` (Apache-2.0) on the api, and `ical.js` (MPL-2.0) as a dev
  dependency for one test. Each waits the three days the supply-chain rule sets.
- **Docs and vocabulary**: the domain-model skill, the Persona & Voice page in Notion, `AGENTS.md` at the root and in
  each touched workspace, `README.md`, and the docs site.
- **Operations**: every existing Topic holds the default `09:00`, so a plain `UTC` backfill puts them all in one
  slot at 09:00 UTC until their owners set a time. The design's first item gives the migration that avoids that slot
  and the read of production that sizes the sweep before the deploy.
