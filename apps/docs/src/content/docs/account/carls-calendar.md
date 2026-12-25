---
title: Carl's Calendar
description: >-
  Every brew and inspection on your topics by day, week, and month. Move one brew or all of them, skip one, and see
  your schedule in Google Calendar, Apple Calendar, or Outlook.
sidebar:
  order: 6
---

Carl's Calendar shows when each of your topics brews and when each inspection runs. Past brews show what happened.
Upcoming brews show when Carl will brew next, and you can move or skip them from the calendar.

Open the user menu and choose **Calendar**, right below **Account**. The CarlNotes app's menu has the same row.

![Carl's Calendar in the Week view: a month in a card at the top with Today and the arrows, the Edit Carl's Schedule
card beside it, the Filters menu, the date with the time zone, and the view picker over the week, and each brew's
topic image and name in the week](../../../assets/screenshots/scan-calendar-week.png)

## What the calendar shows

The calendar shows your topics, your teams' topics, their inspections, and the topics you follow. Clear **Followed
topics** in **Filters** to hide the topics you follow. You can look at those, but only their owners and teams can
change them. An inspection that
runs on each push shows only the inspections it already had.

Choose **Day**, **Week**, or **Month** from the picker at the right, above the calendar. The calendar opens on the week
on a computer and on the day on a phone. **Today**, **Previous**, and **Next** at the top of the month move between
dates, and the month jumps to any day. **Filters**, at the left above the calendar, shows or hides **Brews**,
**Inspections**, **Followed topics**, and each of your topics. Under **Frequency**, **Daily** also covers weekday
topics, **Weekly** covers topics every 2 weeks, and **Monthly** covers the rest.

Each entry shows its topic's image and name. In the **Week** and **Month** views on a phone, an entry shows its image
alone, and a tap shows the topic's name in the **Edit Carl's Schedule** card:

- A filled entry is a past brew. Click it and choose **Open brew** in the **Edit Carl's Schedule** card to open that
  brew's note.
- An outlined entry is an upcoming brew.
- A dashed entry is a retry Carl scheduled after a failed brew.
- A brew that is running is marked **Carl is Brewing…** and stays put until it finishes.
- A skipped brew is struck through, or faded where only its image shows, until you put it back.
- A paused topic's upcoming brews are faded. Click or tap one to load the topic and turn **Paused** off.

The calendar updates on its own. An upcoming brew turns into a past one when Carl finishes it. If a daily topic runs
weekly for the rest of the month because its budget is spent, the calendar shows the weekly brews that will really run.

The **Edit Carl's Schedule** card beside the month says how many brews are left this month, like "· 12 brews". If you
pay for a topic, it also shows an estimate like "$10.85 this month". Click the estimate to see what each topic has
spent and how many brews it has left.

## Edit a topic's schedule

Click or tap an entry to load its topic into the **Edit Carl's Schedule** card. The card shows the topic's name, which
opens the topic, and what it will cost you this month if you pay for it.

If you own the topic or are on its team, the card also shows:

- The topic's **Frequency** fields, like daily at 9:00 AM. A change moves every brew. An inspection on Enterprise Scale
  with the GitHub App can also pick **On push**.
- **Pause**, which stops every scheduled brew and reads **Paused** until you turn it off. The schedule stays as it was,
  and **Brew** on the topic's page still starts one. A change to the **Frequency** fields turns it off too.
- **Next brew**, with the **Day** and **Time** of the topic's next brew and a **Skip** switch. A new day or time moves
  only that brew.

Each change saves as soon as you make it, and a toast says what changed. If a change can't save, the field goes back
and Carl says why. Someone who follows the topic sees its schedule, like "Daily at 9:00 AM PT", and no fields.

## Move a brew

Drag any brew to a new time. Times snap to the quarter hour. On a phone, press and hold the brew, then drag it. When
you let go, Carl asks whether to move the **Next brew**, or **This brew** for a later one, or **All brews**. Choose
**Cancel** to leave it where it was. A weekdays brew dropped on another day of its week moves at once.

A brew stays inside its own day, week, or month, so a topic still brews once in each:

- A daily brew can only move to another time on its own day.
- A weekdays brew can't land on a weekday that already has one.
- A weekly brew can't move to a different week, a brew every 2 weeks can't move to a different two weeks, and a monthly
  brew can't move to a different month.
- One brew can't move into the past. A drop on a time that has passed can still move all future brews there.

While you drag, the brew is outlined where it would land. In the Month view that day is highlighted. A drop where the
brew can't go puts it back, and Carl says why in a toast, like "A daily brew can't be moved to a different day."

Inspections move the same way.

## Skip a brew and put it back

Click a topic's entry and turn on **Skip** under **Next brew** in the **Edit Carl's Schedule** card. The brew stays on
the calendar, struck through, and the card says who skipped it. To bring it back, turn **Skip** off.

Every move and skip shows a toast with **Undo**. If you pay for the topic, the toast also says how the month's estimate
changed, like "About $1.38 less this month."

## Who can move and skip

A topic's owner and the members of its team can move, skip, and pause its brews. Someone who follows the topic can see
its brews but can't change them.

If a teammate changed the same brew first, your change doesn't save. Carl says so and refreshes the calendar, so you
see their change before you try again. When a teammate moves or skips a brew, a row in Brews News tells the topic's
owner and team, like "maria moved AI News's brew to Friday at 2:00 PM". Undo removes the row.

## Time zones

The calendar shows every time in your own time zone and names it after the date above the calendar, like "Pacific
Time".

A topic's schedule keeps the time zone of the device that saved it, so a 9:00 AM brew stays at 9:00 AM when the clocks
change. A topic made before CarlNotes kept time zones shows its schedule in your zone at the same moment, and saving its
schedule stores your zone. Weekdays, weekly, every 2 weeks, and monthly schedules count days in the topic's own zone.

## See your brews in another calendar

Carl's Calendar can show up in Google Calendar, Apple Calendar, or Outlook. The link covers your topics and your teams'
topics, with each brew and inspection that is coming up. Each event links back to its topic. The link is read-only:
the other calendar shows your brews and never changes your schedule.

Choose **Subscribe** at the top of the page, then **Copy link**. Then add the link in your calendar:

- **Google Calendar**: on the web, choose **+** beside **Other calendars**, then **From URL**. Paste the link and choose
  **Add calendar**.
- **Apple Calendar**: on a Mac, choose **File**, then **New Calendar Subscription**, paste the link, and choose
  **Subscribe**. On an iPhone, open **Settings**, find **Calendar**, choose **Calendar Accounts**, and add a subscribed
  calendar under **Other**.
- **Outlook**: on the web, choose **Add calendar**, then **Subscribe from web**. Paste the link and choose **Import**.

Each calendar app checks the link on its own schedule, so a move can take a few hours to show there.

The link is private. Anyone who has it can see your schedule. If you shared it by mistake, choose **Reset link**. The
old link stops working, and any calendar using it stops updating. Copy the new link and add it again.

## Ask your AI

With CarlNotes in your AI, ask "What's on my calendar this week?" or "Carl, skip my AI News brew Friday." The
`read_scan_calendar`, `move_scan`, and `skip_scan` tools follow the same rules as the calendar. See
[Add CarlNotes to your AI](/docs/account/add-to-ai/).
