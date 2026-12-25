# Proposal

## Why

Production shows three problems on Carl's Calendar.

- The CarlNotes Tech Stack inspection reads "On push" although nobody chose a push. Its owner is on Premium and it has
  no saved frequency, so it runs every 7 days. Every inspection Topic without weekly or monthly slots reads "On push".
- No one can switch an inspection between a push and a schedule. Only the plan picks a push, and only for Security on
  Scale.
- A paused Topic leaves the calendar. Three of the four CarlNotes inspections are paused, so the card counts one
  inspection, and there is no entry to press to turn the Pause off.

## What Changes

- Every inspection Topic's frequency select offers Monthly, Weekly where the owner's plan allows it, and On push where
  the owner is on Enterprise Scale or is an admin and the GitHub App is installed for its repository. The Edit your
  inspection form and the schedule card offer it. The Security kind is no longer fixed to its plan.
- A saved On push is stored as `push` in the repository's scheduled frequency. Without the GitHub App, or off Enterprise
  Scale for an owner who is not an admin, it runs at the plan's schedule. A push starts at most one Inspection per Topic
  a day.
- Enterprise Scale Security defaults to Weekly, so no plan starts an inspection on a push until someone saves On push.
  The plan cards list Monthly, Weekly and On push for every Enterprise Scale kind.
- An owner whose plan is known always gets the frequency the editor shows. The every-N-days interval stays only for a
  schedule read with no plan, so the Premium Tech Stack inspection runs weekly at its day and time.
- The Pause switch sits under the frequency selects in the Edit topic form, the Edit your inspection form and the
  schedule card. While it is on the selects look muted, and changing one turns the Pause off. The edit forms save the
  Pause with the rest of the Topic.
- A paused Topic's slots stay on the calendar as muted outlined entries in a new `paused` state, and a skipped slot is
  muted as well as struck through. They add nothing to the counts or the estimate. Pressing one opens the schedule card,
  where Pause can be turned off. A paused entry does not drag.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `repository-inspections`: the frequency choice for every kind, the saved push, the plan-known schedule, and the daily
  push start.
- `security-inspections`: Security's owner may choose its frequency.
- `scan-calendar`: paused entries, the muted skipped entry, the Pause under the fields, and the card's push field.
- `topic-scheduling`: the Pause in the edit forms.
- `inspection-github-installations`: a push starts at most one Inspection a Topic a day, for every Topic that starts on
  a push.

## Impact

- Contracts: `push` joins `scheduledInspectionFrequencies`, `paused` joins the calendar entry states, the Topic response
  and update payload carry the Pause, and the repository line and the calendar Topic say whether a push and a weekly
  schedule may be chosen. The 0.1.0 snapshot is frozen again: no app version has been submitted.
- Api: the topic update saves the Pause through the card's pause writer, and the calendar read projects paused slots.
- Worker: the push rule's cooldown grows from an hour to a day, and a saved push starts on a push.
- Web and app: the inspection field, the topic schedule fields, the edit forms, the card and the entry styles.
- No migration: the scheduled frequency column is text.
