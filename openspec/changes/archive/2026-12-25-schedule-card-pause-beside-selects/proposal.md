# Proposal

## Why

The schedule card and the edit Topic dialog put the Pause switch on its own line under the frequency selects, even if
the row has room. The next slot's Skip switch sits at the right of its row, so the two switches in one card read
differently.

## What Changes

- The card's and the edit dialog's Pause sits at the right end of the frequency selects' row if it fits, like Skip.
- If the row is too full, the Pause wraps to its own line at the left, as it does today.
- While paused, only the selects fade. The Pause keeps its full color.
- Web and mobile match.

## Capabilities

### New Capabilities

### Modified Capabilities

- `scan-calendar`: the editor's card places the Pause at the right of the frequency selects' row if it fits.
- `topic-scheduling`: the edit form places the Pause the same way.

## Impact

- `packages/core/components/ScanCalendarScheduleForm.tsx` and both apps' `EditTopicModal.tsx` pass the Pause into the
  schedule fields.
- Both apps' `EditTopicFields.tsx` gain `ScheduleSelectsRow`, which their `ScheduleFields` and
  `InspectionScheduleField` use. `packages/core/lib/topicSchedule.ts` adds `SchedulePauseProps`.
