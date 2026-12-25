# Tasks

These tasks follow the answers of 2026-12-10 in design.md's Decide first: slot rules in one TypeScript module, a
first Scan that records no slot, migration B, `fourth`, a news row, `@super-calendar/native` for the app's three
views, no rrule plugin, `sonner-native`, a second freeze of 0.1.0, dollars for the payer alone with the estimate
named for "your topics", a Scan's cost with its Podcast Episode and film, and no overage or budget line.

## 1. Decisions and names

- [x] 1.1 Write the user's answer to each of the twelve Decide first items into design.md, replace its Open Questions
      with those answers, and revise every task below that an answer changes. Verify that design.md holds no open
      question and that `openspec validate scan-calendar --strict` passes.
- [x] 1.2 Read `contracts/releases.json`. If it holds a 0.1.0 entry, stop and follow the second path of Decide first
      8 before any other task. Verify with `jq 'length' contracts/releases.json` returning 0.
- [x] 1.3 Add the rows for Schedule Change, Scheduled Slot, Scan Calendar, Scan Calendar Entry, Scan Calendar Feed
      and schedule time zone to `.agents/skills/domain-model/SKILL.md`, and name `monthly` and the week of the month
      in the Topic row. Verify that `bun test scripts/scheduleTerminology.test.ts` passes.

## 2. The schedule module

- [x] 2.1 Add `monthly` to `frequencies` and `fourth` to `weeksOfMonth` in `packages/contracts/enums.ts`, leave
      `dailyFrequencies` as it is, and handle the new values in every switch and lookup the type check names in the
      packages and both apps. Verify that `bunx tsc -b` passes.
- [x] 2.2 Add `toInstantFromLocalTime`, `toLocalDateTime` and `toTimeZoneLabel` to `packages/contracts/time.ts` over
      `Intl` alone. Verify with tests in `America/Los_Angeles` on March 13 and 14, 2027 and November 6 and 7, 2027, a
      02:30 time the clocks skip, a 01:30 time the clocks repeat, the `UTC` label and the fallback label.
- [x] 2.3 Create `packages/contracts/scanSchedule.ts` with `toScanSchedule`, `toScheduledSlots`, `toScheduledSlotPeriod`
      and `toCurrentScheduledSlot`. Verify with tests for daily, weekdays, weekly and monthly: weekdays judged in the
      Topic's time zone and not in UTC, the second, fourth and last Wednesday of December 2026, a manual Scan and a
      first Scan that spend no slot, a schedule saved after the day's slot, a slot that outlasts its period, and a moved
      and a skipped slot.
- [x] 2.4 Move `toMonthlyScheduledMoment` into the schedule module with a time zone, and make
      `toNextScheduledInspectionAt`, `toScheduledInspectionCount` and `toInspectionEstimateCents` read the time zone and
      the Schedule Changes. Verify that the existing tests in `packages/contracts/inspectionSchedule.test.ts` pass
      unchanged for `UTC`, with new tests for a Los Angeles Topic, a month's last Thursday evening, a moved
      Inspection and a skipped one.
- [x] 2.5 Add `toScheduleChangeRefusal`, `toMovedSchedule` and `toWeekOfMonth`. Verify with one test for each drop
      rule in the `scan-schedule-changes` spec: another day for daily, a taken weekday, the weekend drop, outside the
      week, outside the month, the past, a time off the quarter hour, and the 1st to the 31st mapped to first
      through last with December 30, 2026 as the last Wednesday.
- [x] 2.6 Make `toScheduleSentence` in `packages/core/lib/labels.ts` write the monthly sentence and name the Topic's
      time zone, and make the inspection sentence read that time zone in place of its fixed "UTC". Verify with tests for
      "Daily at 9:00 AM PT", "Weekly on Monday at 9:00 AM UTC" and "Monthly on the second Wednesday at 9:00 AM PT".

## 3. Schema

- [x] 3.1 Add `scheduledTimeZone`, `scheduledWeekOfMonth`, `scheduleSetAt` and `scheduleVersion` to
      `packages/db/schema/topics.ts`, `scheduledSlotAt` with its partial index to `packages/db/schema/scans.ts`, the
      two enum values to `packages/db/schema/columns.ts`, and the tables `schedule_changes` and
      `scan_calendar_feed_tokens` in their own schema files. Run `bun run db:generate`. Verify that the migration
      applies to the dev database and that an existing Topic reads `UTC`, version 0 and a save time of the migration.
- [x] 3.2 Add to that migration the update Decide first 1 approves: each scan Topic's time, and a weekly Topic's
      day, from the start of its last completed Scan, rounded down to the quarter hour, in UTC. Verify on the dev
      database that a Topic's first slot after the migration falls within a quarter hour of the time its rolling
      window would have started it, and that an inspection Topic's time is as it was.
- [x] 3.3 Name the new columns and tables in `packages/db/AGENTS.md`. Verify that every schema file the change adds
      is listed.

## 4. Scans start at their slot

- [x] 4.1 Make `startTopicScan` in `packages/pipeline/scan.ts` record `scheduledSlotAt` on a scheduled Scan and on
      the failed row a spent key budget writes, and leave it null for a manual and a first Scan. Verify with a test
      for each of the four.
- [x] 4.2 Replace the rolling window in `apps/worker/scheduledTopicFilter.ts` with the narrow schedule read and
      `toCurrentScheduledSlot`, and order `apps/worker/scheduledTopicPages.ts` by slot, then Topic id, with first
      Scans before all. Mark the narrow read with a `ponytail:` comment that names its ceiling. Verify with sweep
      tests: every frequency starts at its slot, a manual Scan before the slot leaves the slot in place, the
      dispatch limit leaves a Topic scheduled until its period ends, the daily Scans cutoff, the daily topic limit,
      a spent key budget writes one row for a slot, and two Topics that share a slot start in id order whatever
      their owners' plans.
- [x] 4.3 Add the count of waiting Topics and the longest wait to the sweep's summary in
      `apps/worker/scheduledTopicScans.ts`, add `scanLateReportMinutes` to `packages/server/scanSettings.ts`, and
      report once a sweep through `apps/worker/sweepReportSlots.ts`. Verify with a test of 300 Topics at one slot and
      100 a run, and name `SCAN_LATE_REPORT_MINUTES` in the settings docs under `apps/docs/`.
- [x] 4.4 Make `apps/worker/scheduledInspections.ts` load each Topic's time zone and Schedule Changes. Verify with tests
      for a moved Inspection, a skipped one, and a Los Angeles Topic whose month ends after the UTC month.
- [x] 4.5 Update `apps/worker/AGENTS.md` for the slot rule and the new setting. Verify that it names
      `scanSchedule.ts` as the rule's one home.

## 5. Time zones and monthly in the editor, the chat and the tools

- [x] 5.1 Add the optional `scheduledTimeZone`, `scheduledWeekOfMonth` and `scheduleVersion` to the Topic payloads
      in `packages/contracts/topicPayloads.ts` and to the chat turn payload, and return the time zone, the week and the
      version on the Topic reads. Verify that the payload tests pass and that a request without them still parses.
- [x] 5.2 Add `saveTopicSchedule` beside `apps/api/topic/createTopic.ts` and `updateTopic.ts` as the one writer of a
      schedule: it stores a time zone only if one is sent, sets the save time, bumps the version, clears the moves the
      save replaces and keeps the skips. Route the Topic create and edit through it. Verify with tests: a rename leaves
      the time zone, a time change from a device in Los Angeles stores `America/Los_Angeles`, a monthly Topic takes no
      daily Topic, and a daily Topic past the daily topic limit is refused as today.
- [x] 5.3 Add the device time zone read to each app, `Intl` first and `expo-localization` as the mobile fallback, and
      send it with a schedule save. Verify on a simulator that the app sends an IANA time zone.
- [x] 5.4 Add the monthly option, the week select, the time zone line and its button to `useTopicFields`,
      `packages/core/lib/topicSchedule.ts` and `ScheduleFields` in both `EditTopicFields`, and list a time off the half
      hour in the web `TimePicker`. Verify with a story for monthly, one for a Topic in another time zone and one for a
      9:15 time, on web and mobile at 375 pixels and desktop width, light and dark, beside the existing stories.
- [x] 5.5 Add `fourth` and the time zone line to `packages/core/lib/inspectionScheduleField.ts` and both
      `InspectionScheduleField` components. Verify with a story on each app and the existing field tests.
- [x] 5.6 Accept `monthly`, the week and a time zone in the creation chat's Topic Draft, in `updateTopicFields` and
      `createTopicFromDraft` under `apps/api/tool/`, and in `create_topic` and `edit_topic`, and make
      `apps/api/mcp/topicEditTools.ts` read `toScanFrequenciesSentence`. Verify with the tool tests in the
      `mcp-server` delta: a monthly Topic from a tool, and an edit that names no time zone.
- [x] 5.7 Update the docs pages that explain a topic's frequency and the Health Code Inspection page under
      `apps/docs/src/content/docs/`. Verify that `bun run build:docs` passes and the pages name monthly and the time
      time zone.

## 6. Schedule Changes

- [x] 6.1 Create `packages/contracts/scanCalendar.ts` with the Schedule Change, its payloads, the refusal reasons
      and the Scan Calendar Entry. Verify that `bun scripts/check-package-boundaries.ts` passes.
- [x] 6.2 Add `packages/db/scheduleChanges.ts` and the routes in `apps/api/scanCalendar/`: the save, the delete for
      Undo and turning Skip off, and the schedule patch, each behind `topic:edit` and guarded by the schedule version.
      Verify with route tests: a move of one, a move of them all that clears the moves and keeps the skips, a skip,
      Undo of each, a put back, a move into the past, a time off the quarter hour, a member who may, a follower and
      a share-only Team who may not, and two saves from one version where the second gets the conflict.
- [x] 6.3 Add `packages/client/scanCalendarClient.ts` with the three writes. Verify that
      `bun scripts/check-client-parity.ts` passes.
- [x] 6.4 Add the Scan Calendar row to the root AGENTS.md routing table and the `scanCalendar/` folder to
      `apps/api/AGENTS.md`. Verify that both name the files this group and groups 7, 10 and 11 add.

## 7. The calendar read

- [x] 7.1 Add `GET /api/scan-calendar` in `apps/api/scanCalendar/`. Verify with tests: past Scans and Inspections of
      any trigger, an upcoming entry for each frequency, a running one, an Inspection's retry, a skipped one, no
      upcoming entry for a Topic paused by the daily topic limit, the December 2026 daily Scans cutoff entries on
      the 16th, 23rd and 30th, a push Inspection in the past alone, a followed Topic that is read-only and absent by
      default, and both counts.
- [x] 7.2 Add `packages/core/hooks/useScanCalendar.ts` with the read every 60 seconds while the page is in view and
      the existing status polls for a running entry. Verify with a hook test that a finished Scan's entry changes
      state without a reload.
- [x] 7.3 Give the user a read-only query for production's median cost of a succeeded Scan over the last 30 days,
      with its Podcast Episode and film. Do not read production. Set `DEFAULT_SCAN_ESTIMATE_CENTS` in
      `packages/contracts/scanEstimates.ts` to the median the user returns. Verify that design.md's item 11 names
      the number.
- [x] 7.4 Add `packages/db/topicMonthCosts.ts` as the one read of a Topic's cost this month, a Scan counted with
      its Podcast Episode and film and an inspection Topic through `toInspectionCostSince`, and make
      `apps/api/topic/feedData.ts`, `topicScanRows.ts` and `apps/api/activityTopics.ts` call it in place of their
      own sums. List each Scan's cost with what it led to in the activity page's "Brew costs" drill-down, and change
      any label that names a scan cost. Verify with a test that a Topic with two Scans, one Podcast Episode and one
      film reads the same cost on the Topic page, the activity page and the feed, that the drill-down's rows add up
      to its Topic's cost, and that an inspection Topic's cost is as it was.
- [x] 7.5 Add `packages/db/scanEstimates.ts` beside `inspectionEstimates.ts` and `toMonthEstimateCents` in
      `packages/contracts/scanEstimates.ts`. Verify with tests: an average from ten real Scan costs, a stopped and a
      failed Scan left out, a new Topic on its owner's average, an owner's first Topic on the default, and a monthly
      Topic before and after its Scan of the month.
- [x] 7.6 Return the month's estimate from `GET /api/scan-calendar` with a row for each Topic the user pays for,
      its forecast counting only the upcoming entries the read returns, and return a Topic's new estimate from each
      Schedule Change write and each schedule save. Verify with route tests: the estimate after a move, a skip, an
      Undo, a move of them all and a frequency change, a monthly Topic, a cutoff in force, the inspection estimate
      reused, no budget or overage in the response, and no dollars for a teammate on a Topic they do not pay
      for.

## 8. The Calendar component

- [x] 8.1 Add `@super-calendar/native` with its `@legendapp/list` and `date-fns` peers, and `sonner-native`, to
      `apps/mobile`, at versions the three day release age in `bunfig.toml` allows. Verify on one simulator that
      an event drags by long press in the day, week and month views, that one event can be kept from dragging,
      that a refused drop returns, that a month day cell holds its entries at the largest text size, and that a
      toast shows an action. Calendar Kit was tried first and failed, as design.md item 5 records.
- [x] 8.2 Add `@fullcalendar/react` 7 with its `temporal-polyfill` peer to `apps/web`, and no Premium package and no
      rrule plugin. Verify on its v7 docs and in a story that `eventDrop` with `revert`, `snapDuration`,
      `firstDay`, `navLinks` and a touch drag in the month view work as design.md assumes, and record
      any that differ in design.md. Verify that every FullCalendar package in the lockfile is MIT.
- [x] 8.3 Add the contract `packages/nightshift/components/calendar.ts` and the web implementation
      `apps/web/src/components/primitives/calendar.tsx`, loaded by the calendar page alone, with FullCalendar's
      skeleton stylesheet mapped to Nightshift tokens, and its compact month with 32 pixel day cells. Verify with
      stories for the day, week and month views with filled, outlined, dashed, locked and struck through entries,
      and for the compact month, light and dark, at 375 pixels and desktop width.
- [x] 8.4 Add the mobile implementation `apps/mobile/src/components/primitives/calendar.tsx`: super-calendar for
      the day, week and month views with Nightshift's theme, where a press on a day's number asks for the Day view,
      and for the compact month. Verify with on-device stories for each view, light and dark, and that
      `bun scripts/check-component-parity.ts` and `bun run check:components` pass.
- [x] 8.5 Mount the toast in `apps/mobile/app/_layout.tsx` with a `toastActions.ts` that mirrors
      `apps/web/src/lib/toastActions.ts`. Verify with a story that shows a toast with "Undo".

## 9. The page

- [x] 9.1 Add `ScanCalendar` and `ScanCalendarEntry` to `packages/core/components/` with the web adapters, the
      route `apps/web/src/routes/_layout/_signedIn/calendar.tsx` and `ScanCalendarPage`: the header, the month in a
      card above the view with Today, the arrows and the month title at its top, the row over the view with the
      Filters menu and the view select, Week at desktop width and Day at phone width. Verify with a story for each
      view, at phone width, and for the loading, empty and failed states.
- [x] 9.2 Add the "Calendar" row after the Account row in `packages/core/components/UserMenuItems.tsx` with lucide's
      `CalendarDays` in both apps' icon maps. Verify that the user menu stories show it and that it opens `/calendar`.
- [x] 9.3 Build the "Edit Carl's Schedule" card, `ScanCalendarScheduleCard` with `ScanCalendarScheduleForm` and
      `ScanCalendarScheduledSlotFields`: the loaded Topic's search result row, the schedule fields and Pause for an
      editor, and the "Next brew" section's Day, Time and Skip with "Moved by" or "Skipped by", each saving as it
      changes, and the schedule sentence alone for a follower. Verify with stories for an owner, a follower, a skipped
      slot and an inspection Topic.
- [x] 9.4 Add the optional `alternateLabel` with `onAlternate`, `confirmVariant` and `isCancelAtStart` to
      `ConfirmDialog` on web and to `ConfirmDialog` and `showConfirmAlert` on mobile. Verify that the existing dialog
      stories are unchanged and that a new story shows "Cancel", "Next brew" and "All brews".
- [x] 9.5 Wire the drag on web: a refused drop through `toScheduleChangeRefusal` with its toast, the "Update the
      schedule" dialog after a valid drop, the move of them all after a drop on a passed time, no dialog for a weekdays
      Scan dropped on another day of its week, the toasts with "Undo", and the conflict toast with a fresh read. Keep
      the copy in one `packages/core/lib/scanCalendarCopy.ts`. Verify with component tests for each of the five, and by
      dragging in the built-in browser at desktop and phone width.
- [x] 9.6 Open a past Scan's entry as its scan note and a past Inspection's entry as its Topic page. Verify with a
      component test for each.
- [x] 9.7 Add `apps/mobile/app/calendar.tsx` with the mobile adapters: a tap loads the schedule card, a long press
      drags in every view with the entry outlined where it lands, and a refused drop returns with a toast. Record the
      adapters in `apps/mobile/parity.md`. Verify with on-device stories for each view, the schedule card and the
      dialog, and by comparing each state with its web story.
- [x] 9.8 Add `ScanCalendarEstimate` to `packages/core/components/` with both apps' adapters: the header's
      estimate for a user who pays for a Topic, and the breakdown it opens, drawn with `DataTable`. Add the Topic's
      "$10.85 this month" to its row in the schedule card, and the estimate's line to the toasts. Verify with stories
      for the schedule card with and without an estimate and the breakdown,
      on web and mobile, and with component tests: the toast's line after a skip and an Undo, a plain toast after a
      move inside its period, and no dollars for a teammate.
- [x] 9.9 Add the calendar's copy table to the Persona & Voice page in Notion, and update `apps/web/AGENTS.md`,
      `apps/mobile/AGENTS.md` and `packages/core/AGENTS.md`. Verify that the Notion table matches
      `scanCalendarCopy.ts` line for line.

## 10. The feed

- [x] 10.1 Add the token helpers beside `apps/api/scanCalendar/`, `GET /api/scan-calendar/feed`,
      `POST /api/scan-calendar/feed/reset`, and the document route for `/calendar-feeds/:tokenFile` in
      `apps/api/documents.ts`, with the path in the rate limit rule of `apps/api/rateLimit.ts` and the redaction of
      `packages/contracts/reportedPath.ts`. Verify with tests: the url is created once, a reset returns a new url, the
      earlier url and an unknown token are not found, and the reported path holds no token.
- [x] 10.2 Add `timezones-ical-library` to `apps/api` and `ical.js` as a dev dependency, and write the serializer
      `apps/api/scanCalendar/scanCalendarFeed.ts`. Verify by parsing the feed with `ical.js`: the rule for each
      frequency, `BYDAY=2WE` and `BYDAY=-1WE`, `TZID` with its `VTIMEZONE`, the same local time on both sides of
      March 14, 2027 and November 7, 2027, an `EXDATE` for a skip, a `RECURRENCE-ID` for a move, CRLF, wrapped lines
      and escaped text.
- [x] 10.3 Add `ScanCalendarFeedDialog` to `packages/core/components/` with both apps' adapters and its button in
      the calendar header. Verify with stories for the dialog and its reset confirmation on web and mobile, and by
      subscribing to a local feed from one calendar app.
- [x] 10.4 Say in `apps/docs/deployment.md` that `/api/calendar-feeds` stays on `app`. Verify that the routes list
      there names it beside `/api/podcast-feeds`.

## 11. MCP tools

- [x] 11.1 Add `apps/api/mcp/scanCalendarTools.ts` with `read_scan_calendar`, `move_scan` and `skip_scan`,
      registered after the inspection tools in `apps/api/mcp/tools.ts`, each calling the function its route calls.
      Verify with the tests in the `mcp-server` delta: the tool list's order, an anonymous caller, the next week, a
      skip by date, a move of one, a move of them all, a blocked move, a follower, the month's estimate for the
      caller's own Topics, and no dollars for a teammate's Topic.
- [x] 11.2 Add the three tools to `EXPECTED_TOOL_ANNOTATIONS` and `EXPECTED_TOOL_PHRASES` in
      `apps/api/mcp/mcpContractTestFixtures.ts` and to the Add to AI docs page. Verify that the MCP contract tests
      pass and that `mcp-publisher validate server.json` still passes.

## 12. News

- [x] 12.1 Add `scheduleChange` to `newsEventKinds` in `packages/contracts/topicUpdates.ts` and carry it through
      `apps/api/news/`, `packages/core/lib/newsEvents.ts` and both apps' `TopicUpdatesList.tsx`, last among rows of
      one time. Verify with tests: a teammate's move, a skip and a move of them all each make one row for the
      Topic's editors, a follower and another person's profile get none, and an undone change leaves the news.
- [x] 12.2 Add the three news rows to the Brews News table of the Persona & Voice page in Notion. Verify that the
      rows match `newsEvents.ts`.

## 13. Docs

- [x] 13.1 Write the Carl's Calendar page under `apps/docs/src/content/docs/` with a screenshot of the week view: what
      shows, the Edit Carl's Schedule card and Pause, moving one or all, skipping and putting back, who may, time zones,
      and the feed's steps for Google Calendar, Apple Calendar and Outlook. Verify that `bun run build:docs` passes and
      that each scenario of the `docs-site` delta has its sentence on the page.

## 14. Integration

- [x] 14.1 Run `bun run contract:freeze` and commit the rewritten `contracts/0.1.0.json` with the change. Verify
      that `bun scripts/check-contract-freeze.ts` passes.
- [ ] 14.2 Walk the calendar on the built ui in the built-in browser at phone and desktop width, light and dark: the
      menu row, each view, the schedule card, a refused drop, "Next brew", "All brews", the weekend drop, a skip, Pause,
      Undo, the estimate and its toast line after each, the breakdown, a monthly Topic dropped on the 30th, and a
      conflict from a second browser profile. Verify each against its scenario and fix what differs.
- [ ] 14.3 Set a Topic to daily a few minutes ahead on the dev stack and run a manual Scan before the slot. Verify
      that the scheduled Scan starts at the slot and that the calendar's entry fills without a reload.
- [ ] 14.4 After all other work, repeat 14.2's steps in the development build, on Android and then on iPhone with one
      device booted at a time: a tap loads the schedule card and a long press drags. Verify each view at the default and
      the largest text size.
- [x] 14.5 Run `bun run check`. Verify that it is green.

## 15. Every 2 weeks

- [x] 15.1 Add `biweekly` between `weekly` and `monthly` in `frequencies` in `packages/contracts/enums.ts`, a
      nullable `scheduledWeekStart` date to `packages/db/schema/topics.ts` and the enum value to
      `packages/db/schema/columns.ts`, then run `bun run db:generate`. Apply the migration to the dev database by hand
      if a parallel worktree's migration is newer. Verify that an existing Topic reads a null week start and that
      `bunx tsc -b` names every switch and lookup to handle.
- [x] 15.2 In `packages/contracts/scanSchedule.ts`, give `biweekly` a two-week period for slots and moves, its slot
      day from `scheduledWeekStart`, and its week in `toMovedSchedule`. Verify with tests: December 14 and 28, 2026
      and January 11, 2027 from the week of December 13, no slot on December 21, a drop on December 24 valid and on
      December 28 blocked, and a move of them all to Thursday December 24 at 16:00 that next shows January 7, 2027.
- [x] 15.3 Set `scheduledWeekStart` in `apps/api/topic/saveTopicSchedule.ts`: the week of the first slot on or after
      the save when a save sets biweekly or changes its day, kept otherwise, and null for any other frequency. Verify
      through the topic routes that a save on Wednesday December 9, 2026 stores the week of December 13 and that a
      time-only save keeps it.
- [x] 15.4 Offer "Every 2 weeks" with the day select, and write "Every 2 weeks on Monday at 9:00 AM PT", in
      `EditTopicFields` and the schedule card's fields on web and mobile, `useTopicFields`, `toScheduleSentence`,
      `toDeviceTimeZoneSchedule`, the Topic Tools, Carl's new-topic chat tools and the topic contracts, with no new
      component. Verify by saving and reading a biweekly Topic through `edit_topic` and `create_topic`.
- [x] 15.5 Write `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO` with a `DTSTART` in its week in `scanCalendarFeed.ts`. Verify
      through the feed test's iCal parser that the occurrences fall on December 14 and 28, 2026.
- [x] 15.6 Verify in `scheduledTopicLimits.test.ts` that an owner past the daily Scans cutoff keeps a biweekly and a
      monthly Topic at their own slots and that neither counts against the daily topic limit.
- [x] 15.7 Add Every 2 weeks stories for the frequency field beside the existing ones on web and mobile, at 375 pixels
      and desktop width, light and dark. Verify each in its Storybook.
- [x] 15.8 Name `biweekly`, "Every 2 weeks" and `scheduledWeekStart` in the Topic row of
      `.agents/skills/domain-model/SKILL.md`, add the copy to the Persona & Voice page in Notion, and say how Every 2
      weeks runs in `apps/docs/src/content/docs/topics/adding-sources.md` and `account/carls-calendar.md`. Then run
      `bun run contract:freeze` again and `bun run check`. Verify that both are green.

## Workflow follow-up

- Before the push, read production's scan Topics by frequency and stored time and the busiest quarter hour after
  migration B, and raise `SCAN_DISPATCH_LIMIT` or the scheduled slots if one sweep cannot start them.
- If another migration reached `main` first, generate this change's migration again at ship time so production runs
  it.
- Ship through `/ship`, which archives with `openspec archive scan-calendar --yes`.
- After the deploy, watch the sweep's waiting count and longest wait for two days, and write the release note by the
  convention in `apps/docs/release-notes.md`.
