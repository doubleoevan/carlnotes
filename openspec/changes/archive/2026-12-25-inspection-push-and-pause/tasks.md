# Tasks

## 1. Frequency rules

- [x] 1.1 Add `push` to `scheduledInspectionFrequencies`, read a saved push in `inspectionOwnerFrequency`, drop the
  Security exception, and let `resolveScheduledInspectionFrequency` keep a push
- [x] 1.2 Keep the interval of days only for a schedule read with no plan
- [x] 1.3 Grow the push cooldown to a day, and start a saved push on a push in the sweep

## 2. Api

- [x] 2.1 Add `canStartOnPush` to the repository line, and `isSchedulePaused` to the Topic response and the update
  payload
- [x] 2.2 Save the Pause in the topic update through `saveSchedulePause`
- [x] 2.3 Send the running frequency, `canScheduleWeekly` and `canStartOnPush` on the calendar Topic
- [x] 2.4 Project a paused Topic's slots as `paused` entries, left out of the counts and the estimate

## 3. Web and app

- [x] 3.1 List Monthly, Weekly and On push in the inspection field, and hide the selects for On push
- [x] 3.2 Show the Pause under the selects in the edit forms and the card, mute the selects, and turn the Pause off on a
  change
- [x] 3.3 Let the card change an inspection Topic's frequency, including a push Topic's
- [x] 3.4 Mute paused and skipped entries, and refuse a paused entry's drop

## 4. Checks

- [x] 4.1 Tests for the frequency rules, the push window, the paused projection, the pause save and the drop
- [x] 4.2 Stories for the paused entry and the Pause under the fields, the docs, the telemetry coverage, and the
  contract freeze
