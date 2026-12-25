# Design

## Already built

- `inspectionOwnerFrequency` and `canScheduleWeeklyInspections` in `packages/contracts/plans.ts` resolve a kind's
  frequency from the plan and the saved choice.
- `effectiveInspectionFrequency` in `packages/contracts/inspectionSchedule.ts` feeds the sweep, the calendar and the
  estimate, and `toInspectionPushDueAt` in `packages/contracts/inspectionPush.ts` sets the push window.
- `saveSchedulePause` in `apps/api/scanCalendar/updateTopicSchedule.ts` pauses and resumes a schedule at the next
  version, and the schedule card's form saves the Pause with its fields.
- `InspectionScheduleField` and `ScheduleFields` on both apps render the frequency selects.

## Decisions

### `push` is a saved scheduled frequency

`topic_repositories.scheduled_frequency` is a text column, so `push` joins `scheduledInspectionFrequencies` with no
migration. `inspectionOwnerFrequency` reads a saved `push` as a push only on Enterprise Scale, or for an admin who tests
it, while the GitHub App is installed, and as the weekly or monthly schedule the plan allows otherwise.
`canStartInspectionsOnPush` holds that rule, and the editor, the calendar, the save and the worker all read it. No plan
defaults to a push: `INSPECTION_FREQUENCY` gives Enterprise Scale Security weekly, so a Topic starts on a push only once
someone saves On push. The Security exception goes away, and the plan cards list Monthly, Weekly and On push for every
Enterprise Scale kind.

### A known plan always reads the editor's frequency

`effectiveInspectionFrequency` kept a kind's interval of days for an owner without an Enterprise plan and no saved
choice. The editor already read the Enterprise column for those owners, so the two disagreed: the CarlNotes Tech Stack
Topic showed Weekly in its form, ran every 7 days, and read "On push" on the calendar. Only a read with no plan keeps
the interval now. Every caller that schedules passes the plan.

### The push window allows one Inspection a day

The cooldown in `toInspectionPushDueAt` grows from an hour to a day for every kind, the limit the owner chose when
every kind became able to start on a push. The quiet period and the deadline stay.

### Paused slots come from a second projection

The calendar read keeps `loadUpcomingStarts` as it is for counts, the estimate, the feed and the next start. For each
Topic whose own Pause is on, and whose repository is not paused, it projects the slots with the Pause off and adds
them as entries in a new `paused` state. A skipped slot of a paused Topic stays `skipped`. `CalendarEvent.isPast`
becomes `isMuted`, set for a past entry, a paused one and a skipped one.

### The Pause lives beside the fields, and a field change turns it off

The edit forms render the Pause switch under the schedule field and pass `isMuted` to the field. `useTopicFields`
turns the Pause off in every schedule setter, and the card's form saves a field change with `isSchedulePaused: false`
in the same request, so no second save races the first. The topic update saves the Pause with
`saveSchedulePause`, moved to `apps/api/topic/saveTopicSchedule.ts` beside the schedule writer.

### Contracts

The 0.1.0 snapshot is frozen again because `contracts/releases.json` lists no submitted version. The new fields are
optional, and the calendar Topic's `scheduledFrequency` now carries the frequency the Topic runs at.
