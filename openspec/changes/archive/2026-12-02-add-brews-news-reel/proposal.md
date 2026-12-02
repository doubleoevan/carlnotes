# Brews News reel and chapter film buttons

## Why

A reader can play one Coffee Break film from a news row, but watching the Findings in a whole news window means opening episodes one at a time. Someone who already knows which chapter they want can jump to its audio, but has to find that moment again in the film.

## What Changes

- Give the signed-in home and profile news headings a Play button when their selected week, day, or hour has a playable chapter. Include availability in the existing news read. Remove the admin audience dropdown from profile Brews News on web and mobile.
- Put each Team’s Brews News above its card sections on web and mobile. Reuse the existing team group for one Team’s owned and shared Topics. It lists published Podcast Episodes, published Topic Posts, Comments, reactions and kept Findings. Keep the team group’s ordering, Comment reaction counts, blocks and visibility rules. Public Teams show public events to anyone. Active members also see events they can open. A private Team’s updates require active membership.
- Name the three reads `homeTopicUpdates`, `profileTopicUpdates`, and `teamTopicUpdates`. **Topic updates** is the windowed list branded **Brews News**. **Updates** is the reading-budgeted list of unread Findings built by `read_updates`. Reuse the profile’s layout, picker, spacing, Play button and Video dialog. Personal Topic updates continue to include own, team-held and subscribed Topics.
- Generate Carl’s note for the selected window from the updates the current visitor or member can read on a profile or team page. Reuse the list header, note placeholder and rows on both loading screens.
- Keep Play beside the title. Place the period picker below it on the left on narrow screens and on the right on wider screens. Reuse the film’s overlay and chapter timeline, including its source previews and episode links. Keep the dialog open across internal navigation.
- Pair each narrated chapter’s microphone pill with its numbered film pill when a playable film exists. Both pills use the same episode and chapter label.

- Play the **Brews News reel** in the existing Video dialog on web and mobile. Group the newest eligible narration of each Finding by Topic. Close the roughly ten-minute reel with the hosts’ sign-off.
- Record a short intro and outro in Carl and Vienna’s voices on first Play. Mix the theme under each recording and reuse them across devices. For music-free film clips, save the opening music’s end and closing music’s start when new episodes publish. Derive older episodes’ bounds from stored chapter times and the known mix constants.
- Use the approved billing rules. Signed-in users pay for new speech on their podcast budget. Visitors share a platform-funded pair per public profile or Team, window and clip list. At the applicable cutoff, play an authorized cached pair or play the chapters alone.
- Show the linked episode title and its recording credit beneath the reel. Completing a clip marks its Finding read for the signed-in user.
- Put a film button immediately before each chapter’s play toggle when the episode has a ready film. Start at that chapter and play through the end of the original film.
- Add Home above Topics in the signed-in user menu on web and mobile. The group order is Home, Topics, Specials, divider. Reserve the Specials position for its separate change.
- On the Topics page, show **Popular topics** immediately above **Staff pick topics**, the new label for its featured Topics. Keep the staff’s chosen Topics in their hand-set order.
- Extend the existing Nightshift controls, Topic updates heading, and film player. The design describes the public audience, waiting state, and shared playback controls.

## Capabilities

### New Capabilities

- `recent-updates-video` owns clip selection, the two recordings, their reuse, the ten-minute cut and sign-off.

### Modified Capabilities

- `public-profiles` uses the reader’s existing permissions on the profile and removes the audience dropdown.
- `news` covers all five News Event kinds on a Team’s held Topics, window-wide reel availability and the Play action in the existing heading.
- `topic-video-player` covers chapter entry, playlist controls, transitions, and Finding feedback in the existing Video dialog.
- `daily-spend-cutoffs` covers when a new recording can use the free-plan budget and what plays at the cutoff.
- `monthly-budget-cutoffs` covers whose budget pays for each recording and how that cost is counted.
- `feed-homepage` covers the Home and Topics destinations in the signed-in user menu, the reserved Specials position, and the Topics directory’s section labels and order.
- `mobile-feed` covers the same section labels and order on the native Topics tab.

## Impact

The change touches the news and podcast contracts, typed clients, API access checks, recorded spend, podcast audio pipeline, worker, shared player, and web and Expo adapters. It adds private cached bookend audio and recording state. The media for each chapter comes from the existing film. Rendered reel files and reel MCP tools are outside this change.
