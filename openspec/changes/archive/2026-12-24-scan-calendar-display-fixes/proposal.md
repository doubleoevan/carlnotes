# Carl's Calendar display fixes

## Why

The review of the calendar's UI captures found three faults. In a phone's Week view an entry's image and mug are cut
off, because a day's column is narrower than the thumbnail. The current time line runs through a running entry's title,
so the entry reads as skipped. On a phone the breakdown of the month's estimate runs past the dialog's edge and hides
its Estimate column. The empty "Edit Carl's Schedule" card at desktop width also says nothing about how to fill it.

## What Changes

- An entry in a phone's Week or Month view shows its whole image, scaled to its column, and no title. A skipped
  one's image is muted. A screen reader still reads the Topic's name and state.
- The current time line runs behind the entries.
- The breakdown shows its four columns inside a phone's dialog or sheet.
- The schedule card at desktop width shows one line about pressing an entry until a press loads a Topic.

## Capabilities

### Modified Capabilities

- `scan-calendar`: an entry's image and title on a phone, the current time line, the breakdown's columns and the
  schedule card with no Topic loaded.

## Impact

`packages/core/components/` for the entry, the schedule card and the breakdown,
`packages/nightshift/components/calendar.ts` for the entry's classes, and each app's calendar primitive, calendar
elements and stories. No api, database or MCP change.
