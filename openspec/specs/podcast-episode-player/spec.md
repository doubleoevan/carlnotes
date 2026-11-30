# podcast-episode-player Specification

## Purpose
TBD - created by archiving change coffee-break-podcast. Update Purpose after archive.

## Requirements

### Requirement: The topic page shows the latest Podcast Episode in a player under the title

On a Topic with a published Podcast Episode that the user may listen to, the topic page SHALL show a player directly
under the topic title and above the findings section, following the wireframes in `apps/docs/design/podcast/`.
Its section heading SHALL read "Coffee Break podcast". It SHALL show the latest Podcast Episode's season,
episode number, title, publish date, length, and chapter count, a seek bar split by chapter, a playback rate button once
the Podcast Episode is loaded, a Subscribe button, and a chapter list: the first three chapters shown, with a control
under the card that shows the rest. The page's html SHALL include every chapter, and in a browser without JavaScript
every chapter SHALL show and the control SHALL not. A chapter's title SHALL play the Podcast Episode from that chapter,
and a press anywhere else on its row SHALL open the note of its Finding, as a row in the findings list does. A chapter
whose Finding the user cannot see SHALL play from its whole row. A press on the seek bar SHALL play the Podcast Episode from the position that was pressed. The Podcast Episode's
details line SHALL end with "Carl and Vienna are AI hosts", and while the Podcast Episode is loaded in the player that
line SHALL show the chapter that is playing instead. Once the Podcast Episode is loaded, a pill beside the section
heading SHALL read "Playing" or "Paused" and SHALL pause or play the Podcast Episode. Each chapter's row SHALL show
the chapter's pill, such as `E14 · ch 2`, the same pill as on the Finding it narrates, which plays or pauses the chapter
and is highlighted while it plays. Until the user starts the published Podcast Episode that the player shows, the heading
SHALL show "new episode" in its place. A Topic with no Podcast Episode that the user may listen to SHALL show no player,
unless the player shows the recording state or a failed Podcast Episode, as the next requirement describes.

#### Scenario: The player sits under the title

- **WHEN** a user opens a Topic with a published Podcast Episode
- **THEN** the player renders between the topic title and the findings section, showing the latest Podcast Episode's
  season, number, title, date, and length

#### Scenario: The chapter list collapses past three

- **WHEN** the latest Podcast Episode has twelve chapters
- **THEN** the player lists the first three chapters, and a control under the card reads "+ 9 chapters"

#### Scenario: A chapter's title plays it, and its row opens its Finding

- **WHEN** a listener presses chapter 2's title, and then the rest of chapter 3's row
- **THEN** the Podcast Episode plays from chapter 2 with no note open, and then the note of chapter 3's Finding opens
  over the player

#### Scenario: Every chapter shows without JavaScript

- **GIVEN** a latest Podcast Episode with twelve chapters
- **WHEN** a visitor whose browser runs no script opens the page
- **THEN** the player lists all twelve chapters and shows no control to expand the list

#### Scenario: A press on the seek bar starts the Podcast Episode there

- **GIVEN** a Podcast Episode that is not playing
- **WHEN** a listener presses the seek bar at its midpoint
- **THEN** the Podcast Episode plays from the middle

#### Scenario: The voices are labeled as AI

- **WHEN** the player renders a Podcast Episode that is not loaded
- **THEN** the Podcast Episode's details line ends with "Carl and Vienna are AI hosts"

#### Scenario: A Topic without Podcast Episodes shows no player

- **WHEN** a user opens a Topic that has no Podcast Episode and no running Scan
- **THEN** no player renders and the page is otherwise unchanged

### Requirement: A Podcast Episode opened by its id shows its state until it can play

The topic page SHALL open one Podcast Episode by its id from a link, such as the digest's, for a user who may listen to
it. If that Podcast Episode is still rendering, the player SHALL show its title, SHALL say that Carl and Vienna are
recording, SHALL check the Podcast Episode every few seconds, and SHALL show it ready to play once it publishes. The
checks SHALL pause while the tab is hidden, the app is in the background, or the device is offline, SHALL resume with
one check at once on return, and SHALL stop once the Podcast Episode has failed or a time limit has passed. The player
SHALL never start a Podcast Episode that no press started. If the render failed, the player SHALL say "Coffee Break
podcast failed to record." An id that the user may not listen to, or one that does not exist, SHALL open the topic page
as usual with no Podcast Episode selected. While a Scan runs on a Topic whose Scans render a Podcast Episode, the topic
page SHALL show the same recording state before the Podcast Episode exists, with "Coffee Break podcast" in place of the
title and a cover that says the hosts are recording. With no Podcast Episode in the url, a user who may listen to the
Topic's rendering Podcast Episode SHALL see it in the same recording state, with its cover, in place of the latest
Podcast Episode unless the player has one of the Topic's Podcast Episodes loaded. The page SHALL keep checking while
that Podcast Episode renders, and for a short time after a Scan finishes, and once the Podcast Episode publishes the
player SHALL show it ready to play without starting it. If the Topic's newest Podcast Episode failed to render, the
topic page SHALL show that to a user who may start a Scan of the Topic, as "Coffee Break podcast failed to record. Brew
to try again...", where "Brew" is the page's own scan button, until a later Podcast Episode of the Topic is rendering or
published. A user who may not start a Scan SHALL see the latest Podcast Episode instead.

#### Scenario: The recording state shows while a Scan runs

- **GIVEN** a Topic whose podcast is on and whose owner's plan renders another Podcast Episode
- **WHEN** a Scan of the Topic is running
- **THEN** the player says "Carl and Vienna are recording..." under the heading "Coffee Break podcast", beside a cover
  that reads "Coffee Break podcast" and "Recording in progress..."

#### Scenario: A rendering Podcast Episode shows without a link

- **GIVEN** a Topic whose newest Scan started a Podcast Episode that is still rendering
- **WHEN** a user who may listen to it opens the topic page with no Podcast Episode in the url
- **THEN** the player shows the Podcast Episode's cover and title and says Carl and Vienna are recording, and once the
  Podcast Episode publishes the player shows it ready to play without starting it

#### Scenario: A rendering Podcast Episode says so and then is ready

- **GIVEN** a reader who follows the digest's link while the Podcast Episode is rendering
- **WHEN** the topic page opens
- **THEN** the player shows the Podcast Episode's title and says Carl and Vienna are recording, and once the Podcast
  Episode publishes the player shows it ready to play and does not start it

#### Scenario: A failed render says so

- **WHEN** a reader follows a link to a Podcast Episode whose render failed
- **THEN** the player says "Coffee Break podcast failed to record.", and offers no play control for it

#### Scenario: A failed render offers the owner a Scan

- **GIVEN** a Topic whose newest Podcast Episode failed to render
- **WHEN** the Topic's owner opens the topic page with no Podcast Episode in the url
- **THEN** the player says "Coffee Break podcast failed to record. Brew to try again...", and pressing "Brew" starts a
  Scan

#### Scenario: A failed render stays out of a subscriber's page

- **GIVEN** a Topic whose newest Podcast Episode failed to render
- **WHEN** a subscriber who may not start a Scan opens the topic page with no Podcast Episode in the url
- **THEN** the player shows the latest published Podcast Episode, or nothing if the Topic has none

#### Scenario: A published Podcast Episode opens ready

- **WHEN** a reader follows a link to a published Podcast Episode
- **THEN** the player shows that Podcast Episode, ready to play, instead of the latest one

#### Scenario: An unknown id opens the page as usual

- **WHEN** a reader follows a link with a Podcast Episode id that they may not listen to
- **THEN** the topic page opens with its latest Podcast Episode, if any, and no error

#### Scenario: A hidden tab stops checking

- **WHEN** a reader who followed a link to a rendering Podcast Episode hides the tab for ten minutes
- **THEN** no check is sent until the tab shows again, and one is sent at once then

#### Scenario: A reaped Podcast Episode stops the checks

- **WHEN** the sweep fails a Podcast Episode that was stuck recording, and the next check reads it as failed
- **THEN** the player says "Coffee Break podcast failed to record.", and no further check is sent

### Requirement: The player streams from a short-lived URL and resumes where the listener stopped

The web player SHALL play through one audio element of its own. Carl's spoken chat replies SHALL play through a second
element the chat owns, so neither element ever plays the other's audio. The mobile app SHALL use one platform audio
player with the same playback rules. Mobile voice and recording remain outside this change. The browser SHALL load the Podcast Episode's stable
audio url, which redirects to a short-lived presigned object storage URL that supports range requests, so seeking never
downloads the whole file. Mobile SHALL resolve that same authorized audio to its short-lived URL without passing
session credentials to object storage. Neither app SHALL persist the short-lived URL as a playback credential. For a signed-in listener it SHALL start at their saved progress. If the presigned URL has expired, the
web player SHALL load the stable URL again. Mobile SHALL resolve a fresh authorized URL through the API before passing it to Expo. Both SHALL continue from the same position.

#### Scenario: A listener resumes

- **GIVEN** a listener who stopped a Podcast Episode at 12:40
- **WHEN** they press play on it again, on any device
- **THEN** playback starts at 12:40

#### Scenario: Seeking uses a range request

- **WHEN** a listener drags the seek bar to chapter 8
- **THEN** the browser requests that byte range instead of the whole file

#### Scenario: An expired URL recovers

- **GIVEN** a listener who paused for longer than the presigned URL lasts
- **WHEN** they press play
- **THEN** web reloads the stable URL, while mobile resolves a fresh authorized URL through the API
- **AND** playback continues from the saved position

#### Scenario: Carl's voice never touches the player
- **WHEN** Carl speaks a chat reply
- **THEN** the episode is paused where it stood and stays loaded there, and Carl's audio never reaches the episode's
  element

### Requirement: Listen state is saved per user, at most every 30 seconds

For a signed-in listener the player SHALL record plays, progress, and completion in that user's own listen state, never
on the Podcast Episode. It SHALL save progress at most once every 30 seconds while playing, and once more on pause and
when the page is hidden, each as one upsert for that listener and Podcast Episode. A signed-out visitor's listening
SHALL NOT be saved.

#### Scenario: Progress saves on a timer and on pause

- **WHEN** a signed-in listener plays for 70 seconds and pauses
- **THEN** at most three progress saves were sent while playing, plus one on pause

#### Scenario: Completion is recorded

- **WHEN** a signed-in listener plays a Podcast Episode to its end
- **THEN** their listen state records the Podcast Episode as completed

#### Scenario: A visitor's listening is not saved

- **WHEN** a signed-out visitor plays a public Topic's Podcast Episode
- **THEN** no progress request is sent

### Requirement: Lock-screen controls show the Podcast Episode and skip chapters

The web player SHALL use the Media Session API and mobile SHALL use the platform's media controls. Both SHALL show the Podcast Episode's
title, the current chapter's title, and the Podcast Episode's cover as the artwork. The topic page's player SHALL show
no cover, as its wireframe has none. The next and previous controls SHALL skip to the next and previous chapter. Mobile system seek controls SHALL use
the same 15-second backward and 30-second forward intervals as the player. A chapter skip SHALL preserve whether
playback is paused, and a skip beyond the first or last chapter SHALL leave the position unchanged.

While Carl speaks a chat reply, the lock screen SHALL show Carl, and once he stops the controls SHALL return to the
Podcast Episode. With no Podcast Episode loaded, the lock screen keeps Carl until something else claims it.

#### Scenario: Next skips a chapter

- **GIVEN** a Podcast Episode playing chapter 2
- **WHEN** the listener presses next on the lock screen
- **THEN** playback moves to the start of chapter 3, and the lock screen shows chapter 3's title

#### Scenario: The lock screen returns to the episode
- **WHEN** Carl finishes a spoken answer while an episode is loaded
- **THEN** the lock screen shows the episode again

### Requirement: A chapter's thumbs rate its Finding, or the chapter once its Finding is filtered out

Each chapter in the player SHALL offer thumbs to a user who may rate the Topic's Findings, on a screen at least as wide
as the `sm` breakpoint. On a narrower screen the chapter rows SHALL show no thumbs, so the titles have the row's width,
and a chapter's Finding is rated from the note that its row opens. If the Topic still has the
chapter's Finding, the thumbs SHALL write the same rating as that Finding's thumbs in the feed, through the same route
and the same permission. If a Scan filtered the Finding out, the thumbs SHALL write a rating on the chapter itself under
the same permission. A later Finding of the chapter's Resource on the same Topic SHALL take the newest chapter rating,
and the chapter SHALL then narrate that Finding. A user who may not rate the Topic's Findings SHALL see no chapter
thumbs.

#### Scenario: A chapter thumb rates the Finding

- **WHEN** an owner gives chapter 2 a thumbs up
- **THEN** the Finding that chapter narrates shows a thumbs up in the findings list

#### Scenario: A chapter whose Finding was filtered out keeps its rating

- **GIVEN** a chapter whose Finding a Scan filtered out
- **WHEN** an owner gives the chapter a thumbs down, and a later Scan finds the chapter's Resource again
- **THEN** the chapter shows the thumbs down after a reload, and the new Finding is rated thumbs down, so no Podcast
  Episode narrates it

#### Scenario: A visitor sees no thumbs

- **WHEN** a signed-out visitor opens a public Topic's player
- **THEN** its chapters show no thumbs

#### Scenario: A phone shows no chapter thumbs

- **WHEN** an owner opens the player on a phone
- **THEN** its chapters show no thumbs, and a chapter's row opens its Finding's note, which has the Finding's thumbs

### Requirement: Narrated Findings show a pill, and the one that is playing is highlighted

A Finding narrated in the Topic's latest Podcast Episode SHALL show a small pill in the findings list naming the episode
and the chapter, such as `E14 · ch 2`, in primary-colored text on a muted fill. While the Podcast Episode plays, the
Finding of the current chapter SHALL be highlighted and its pill's fill SHALL turn the primary color, with the same
text. Selecting a pill SHALL play the Podcast Episode from that chapter, and selecting the pill of the chapter that is
playing SHALL pause the Podcast Episode.

#### Scenario: A narrated Finding shows its pill

- **WHEN** the latest Podcast Episode's second chapter narrates a Finding
- **THEN** that Finding's row shows `E14 · ch 2`

#### Scenario: The Finding that is playing is highlighted

- **WHEN** the Podcast Episode is playing its second chapter
- **THEN** that Finding's row is highlighted and its pill's fill is the primary color

#### Scenario: The pill of the chapter that is playing pauses the Podcast Episode

- **GIVEN** a Podcast Episode that is playing its second chapter
- **WHEN** a listener presses the pill of that chapter's Finding
- **THEN** the Podcast Episode pauses and the pill returns to its muted fill

### Requirement: An episodes card lists every Podcast Episode by season

The topic page SHALL show an episodes card in the right column, directly above the scan history card, with the heading
"Coffee Break podcast episodes". It SHALL list the Topic's published Podcast Episodes that the user may listen to,
newest first, each row showing its episode number, title, publish date, and length. It SHALL show one tab per season
that has Podcast Episodes, with the url's season selected, or the newest season that has Podcast Episodes if the url
names none. It SHALL show a season's Podcast Episodes five to a page, the newest page first, with a centered row of page
numbers under the card if the season has more than five. The row SHALL look and behave like the page numbers under a
homepage section: a previous arrow, the page numbers with the current one highlighted, and a next arrow. A browser
without JavaScript SHALL not show the row. Every Podcast Episode of the newest season SHALL arrive with the topic page
and SHALL be in the page that the server renders, each with the link to its own page. With JavaScript, the rows of the
other pages SHALL be hidden, and a browser without JavaScript SHALL show the whole season. A season's tab SHALL be a
link to the topic page with that season in its query, such as `?season=2025`, and the newest season's tab SHALL link the
topic page with no season. A page that the server renders for a url that names a season SHALL list every Podcast Episode
of that season, and its canonical url SHALL stay the topic page's own. In a browser with JavaScript a tab SHALL change
the season in place, without a page load and without moving the scroll position. While an older season loads the card
SHALL show the loading animation in place of the rows, at the height of five rows. A row's round play button SHALL play
that Podcast Episode, and while the Podcast Episode plays the button SHALL pause it, the same playback that the player's
own button controls. A press anywhere on the row outside its title link SHALL do what the button does. The button of the
Podcast Episode that the player shows SHALL be in the primary color. Each row's title SHALL link to that Podcast
Episode's own page, and so SHALL the Podcast Episode's title in the player.

#### Scenario: Seasons are tabs

- **GIVEN** a Topic with Podcast Episodes in 2025 and 2026
- **WHEN** the card renders in 2026
- **THEN** it shows tabs for 2026 and 2025 with 2026 selected

#### Scenario: A season has its own address

- **GIVEN** a public Topic with Podcast Episodes in 2025 and 2026
- **WHEN** a crawler follows the 2025 tab's link
- **THEN** the page that the server renders lists every 2025 Podcast Episode with the link to its page, and declares the
  topic page's own url as canonical

#### Scenario: A season shows five Podcast Episodes to a page

- **WHEN** the selected season has thirteen Podcast Episodes
- **THEN** the card shows the newest five, and the row under the card shows pages 1, 2, and 3 with 1 highlighted

#### Scenario: A page number opens its page

- **GIVEN** a season with thirteen Podcast Episodes showing its first page
- **WHEN** a listener presses 3
- **THEN** the card shows the season's three oldest Podcast Episodes, 3 is highlighted, and the next arrow is disabled

#### Scenario: A browser without JavaScript shows the whole season

- **GIVEN** a public Topic whose newest season has thirteen Podcast Episodes
- **WHEN** a browser without JavaScript opens the topic page
- **THEN** the card lists all thirteen Podcast Episodes, each title a link to its Podcast Episode's page, and shows no
  page numbers

#### Scenario: A season of five or fewer has no page numbers

- **WHEN** the selected season has three Podcast Episodes
- **THEN** the card shows all three and no row of page numbers

#### Scenario: Another season opens on its first page

- **GIVEN** the 2026 season showing its second page
- **WHEN** a listener presses the 2025 tab
- **THEN** the card shows the first page of the 2025 season

#### Scenario: A row's button follows the playback

- **GIVEN** a Podcast Episode that is playing
- **WHEN** the card renders that Podcast Episode's row
- **THEN** the row's button shows pause, and pressing it pauses the player

#### Scenario: The player's Podcast Episode is marked in the card

- **GIVEN** a player that shows a season's third Podcast Episode
- **WHEN** the card renders that season
- **THEN** the third Podcast Episode's button is in the primary color and every other row's button is not

#### Scenario: The list is in the server's html

- **GIVEN** a public Topic with a published Podcast Episode
- **WHEN** a crawler requests the topic page and runs no script
- **THEN** the html lists the newest season's Podcast Episodes, each title linked to its Podcast Episode's page

#### Scenario: The latest Podcast Episode is marked

- **WHEN** the card lists the Topic's newest Podcast Episode
- **THEN** its row is marked as the latest

### Requirement: A podcast player docks at the bottom while a Podcast Episode is loaded

On a phone the player SHALL be a compact card. Once a listener starts a Podcast Episode, a podcast player SHALL dock at
the bottom of the screen and SHALL stay there on every page while that Podcast Episode is loaded, whether or not the
player card is in view. It SHALL show the Podcast Episode's cover in its square icon slot, its number and title, and the
current chapter, with play and pause, and with the mic that asks Carl and Vienna about the episode beside play if voice
is configured. Its cover and title SHALL link to the Podcast Episode's own page once the Podcast Episode publishes, and
a hover anywhere on them SHALL underline the title. The chat pill SHALL sit above the podcast player while the podcast
player shows, and SHALL return to its place once the podcast player is gone.

A chat mic tap or a spoken chat reply SHALL pause a playing Podcast Episode through the store and never resume it. The
podcast player SHALL stay docked and show play. Starting a Podcast Episode SHALL stop a spoken answer that is playing,
so only one voice is ever heard. A question asked from the podcast player's own mic SHALL pause the Podcast Episode and
resume it after the answer, by the podcast chat's rules.

#### Scenario: The podcast player appears once a Podcast Episode starts

- **WHEN** a listener starts a Podcast Episode
- **THEN** a podcast player docks at the bottom with the podcast episode number, title, and current chapter

#### Scenario: The podcast player links to the Podcast Episode's page

- **WHEN** a listener presses the docked podcast player's title
- **THEN** the Podcast Episode's own page opens

#### Scenario: The podcast player stays beside the player card

- **GIVEN** a Podcast Episode that a listener started
- **WHEN** the player card is in view, or the listener opens another page
- **THEN** the podcast player is still docked

#### Scenario: The chat pill moves up

- **WHEN** the podcast player is docked
- **THEN** the chat pill sits above it, and neither covers the other

#### Scenario: Nothing loaded, no podcast player

- **WHEN** a listener has started no Podcast Episode
- **THEN** no podcast player shows

#### Scenario: The mic pauses the episode
- **WHEN** a listener taps the chat mic while an episode plays
- **THEN** the episode pauses, and the podcast player shows play

#### Scenario: The player's own mic resumes the episode
- **WHEN** a listener asks a question from the podcast player's mic while the episode plays, and the host finishes
- **THEN** the episode resumes where it paused

### Requirement: The player autoplays the listener's next unplayed Podcast Episode

When a Podcast Episode ends, the player SHALL play the signed-in listener's next unplayed Podcast Episode from their
other Topics: the latest published Podcast Episode of a Topic they own or subscribe to that they have not played, newest
first. Playback SHALL continue while the listener moves between pages. If there is none, or the listener is signed out,
playback SHALL stop.

#### Scenario: The next Topic's Podcast Episode plays

- **GIVEN** a listener who subscribes to two Topics and has not played the second Topic's latest Podcast Episode
- **WHEN** the first Topic's Podcast Episode ends
- **THEN** the second Topic's latest Podcast Episode starts

#### Scenario: Nothing unplayed, playback stops

- **WHEN** a Podcast Episode ends and the listener has played every other Topic's latest Podcast Episode
- **THEN** playback stops

### Requirement: An invite Topic's subscriber gets the Podcast Episodes published after they joined

On an invite Topic, a subscriber SHALL see and listen to only Podcast Episodes published after their subscription was
activated, in the player, the episodes card, the scan history pills, and autoplay. The owner and anyone with a team role
on the Topic SHALL get every Podcast Episode.

#### Scenario: An earlier Podcast Episode is not shown

- **GIVEN** an invite Topic with Podcast Episodes 1 through 5, and a subscriber who joined after Podcast Episode 3
  published
- **WHEN** the subscriber opens the topic page
- **THEN** the player and the episodes card show Podcast Episodes 4 and 5 only

#### Scenario: The owner sees every Podcast Episode

- **WHEN** the owner of that Topic opens the podcast episodes card
- **THEN** it lists Podcast Episodes 1 through 5

### Requirement: A narrated Finding's pill shows wherever the Finding shows

The chapter pill of a Finding narrated in its Topic's latest Podcast Episode SHALL show on every row and note that
shows the Finding: the homepage's topic finding rows, the topic page's rows, and the Finding's note, opened from the
homepage, the topic page, or a chapter's row. The pill SHALL end in a small play icon, which SHALL turn into a pause
icon while its chapter plays. A Finding that no chapter of the latest Podcast Episode narrates SHALL show no pill.

#### Scenario: The homepage row shows the pill

- **WHEN** the latest Podcast Episode's third chapter narrates a Finding on the homepage
- **THEN** that Finding's homepage row shows `E14 · ch 3` with a play icon after it

#### Scenario: The Finding's note shows the pill

- **WHEN** a user opens the note of a narrated Finding, from the homepage, the topic page, or a chapter's row
- **THEN** the note shows the same pill beside the Finding's source

#### Scenario: The playing chapter's pill shows a pause icon

- **WHEN** the chapter that narrates a Finding is playing
- **THEN** the Finding's pill shows a pause icon, and pressing it pauses the Podcast Episode

### Requirement: The latest Podcast Episode plays from beside the topic's note icon

A Topic with a published Podcast Episode that the user may listen to SHALL show a play button to the left of its note
icon, on its homepage card and in its topic page heading. The button SHALL play or pause the latest Podcast Episode.
Its tooltip SHALL name the Coffee Break podcast, then show the Podcast Episode's season and episode number, its title
in bold, and its date, length, chapter count, and the AI hosts note, at the tooltip's text size. Hovering the button
inside the topic page heading SHALL show this tooltip instead of the heading's note hint. The podcast player at the
bottom of the screen SHALL show the same tooltip on its Podcast Episode's title.

#### Scenario: The homepage card plays the latest Podcast Episode

- **WHEN** a user presses the play button beside a Topic's note icon on the homepage
- **THEN** the Topic's latest Podcast Episode plays, and the button shows a pause icon

#### Scenario: The tooltip describes the Podcast Episode

- **WHEN** a user hovers the play button of a Topic whose latest Podcast Episode is season 2026's episode 14
- **THEN** the tooltip reads Coffee Break podcast, then Season 2026 · Episode 14, then the title in bold, then the
  date, length, chapter count, and AI hosts note

### Requirement: The topic roast shows the latest Podcast Episode

The topic roast popover SHALL show the Topic's latest Podcast Episode directly above Carl's Prompt, in a section named
for the Coffee Break podcast, as the same row that the episodes card lists: its play button, its number and title
linked to its page, and its date and length marked latest. The row SHALL have no remove button and no hover
highlight. The topic page's roast card SHALL leave the row out, since the episodes card sits beside it.

#### Scenario: The roast plays the latest Podcast Episode

- **WHEN** a user opens a Topic's roast and presses the play button of its latest Podcast Episode
- **THEN** the Podcast Episode plays from the roast, and the roast shows no remove button

### Requirement: Playback controls name their actions

The skip back, skip forward, and playback speed buttons SHALL each have a tooltip that matches its accessible name:
"Skip back 15 seconds", "Skip forward 30 seconds", and "Playback speed". The podcast player at the bottom of the
screen SHALL show skip forward beside skip back, and SHALL show no playback speed button. While a question asked from
the podcast player is in progress, one stop control SHALL take the place of both skip buttons, and they SHALL return
once the question ends.

#### Scenario: The bottom player skips forward

- **WHEN** a Podcast Episode is loaded and a listener presses skip forward in the bottom player
- **THEN** playback moves 30 seconds ahead

#### Scenario: A control's tooltip names it

- **WHEN** a listener hovers the skip back button
- **THEN** its tooltip reads "Skip back 15 seconds"

#### Scenario: A question's stop replaces the skip buttons
- **WHEN** a listener taps the bottom player's mic
- **THEN** one stop control shows where the skip buttons were, and both skip buttons return once the episode resumes

### Requirement: The latest Podcast Episode plays from every topic table

Every table that lists topics SHALL show, beside a topic's name, the play button of the topic's latest published
Podcast Episode that the user may listen to, with the tooltip that the button beside the note icon shows. The tables are
the profile page's topics, the team topics under a team row on the teams page and the profile page, the team page's
topics, the activity page's topics and subscriptions, and the admin console's user and team topic subtables. A topic
with no such Podcast Episode SHALL show no button.

Each table's response SHALL read the latest Podcast Episodes of all its topics in a fixed number of queries, and SHALL
check access to each Podcast Episode as the user viewing the table.

#### Scenario: A profile topic plays its latest Podcast Episode

- **WHEN** a user presses the play button beside a topic's name in the profile page's topics table
- **THEN** the topic's latest Podcast Episode plays, and the button shows a pause icon

#### Scenario: A topic with no Podcast Episode shows no button

- **WHEN** a topic in a team page's topics table has no published Podcast Episode
- **THEN** no play button shows beside the topic's name

#### Scenario: An invite topic's earlier Podcast Episode stays hidden from a subscriber

- **WHEN** a subscriber's activity page lists an invite topic whose latest Podcast Episode was published before the
  subscriber joined
- **THEN** no play button shows beside the topic's name

#### Scenario: A longer table reads no more queries

- **WHEN** the profile page lists 30 topics
- **THEN** the latest Podcast Episodes are read in the same number of queries as for 3 topics

### Requirement: The edit topic modal turns the podcast on and off with the free plan's hint, and the settings card shows its state

The edit topic modal SHALL show a podcast switch at its bottom, after Attachments, for a saved Topic. A switch flipped
there SHALL save with the modal's Save through the shared settings tool, the same one that the chat and the MCP server
use. On a Topic whose owner is on the free plan, the switch SHALL show the hint "The free plan keeps each topic's latest
10-minute episode", and the owner SHALL get the upgrade link "Upgrade for 30-minute episodes, every one kept" beside the
switch. The Topic's settings card SHALL show "Podcast" right-aligned on its last row, beside Cost this month, that reads
"On" or "Off", with no control.

#### Scenario: The settings card shows the state

- **WHEN** a user views the settings card of a Topic that has a podcast
- **THEN** its last row shows "Podcast" at the right, reading "On" or "Off", with no switch

#### Scenario: The edit topic modal saves the switch with its other fields

- **WHEN** the owner opens the edit topic modal, turns the switch at its bottom off, and saves
- **THEN** the Topic's fields and the switch are both saved, and the settings card's Podcast reads "Off"

#### Scenario: A free Topic's switch shows the hint and the upgrade link

- **GIVEN** a Topic whose owner is on the free plan
- **WHEN** the owner opens the edit topic modal
- **THEN** the podcast switch shows the hint and the upgrade link to the plans page

#### Scenario: A paid Topic's switch shows no hint

- **GIVEN** a Topic whose owner is on a paid plan
- **WHEN** the owner opens the edit topic modal
- **THEN** the podcast switch shows no hint and no upgrade link

### Requirement: Mobile play controls operate one shared player

Every mobile episode and chapter play control SHALL operate the same loaded Podcast Episode across screens.
Title links SHALL open its episode screen without starting playback. Existing Topic cards, seasons, search results,
roasts, tables, Finding sheets, and chat chapter tags SHALL retain their placement and use these actions.

#### Scenario: Playing from a different screen preserves one episode

- **WHEN** a listener starts an episode from Home and opens its Topic or episode screen
- **THEN** every play control reflects the same episode, position, rate, and playing state
- **AND** no browser opens and no second audio stream starts

#### Scenario: A loaded episode toggles without restarting

- **WHEN** a listener presses an episode play control whose episode is already loaded
- **THEN** that episode pauses or resumes at its current position through the existing player
- **AND** mobile rechecks current permission before resuming and resolves fresh audio only when its source expires

#### Scenario: Opening an episode is not a play

- **WHEN** a listener opens an episode title, search result, or episode link
- **THEN** its screen opens ready to play without sending a playback-start event

### Requirement: Mobile chapter actions preserve the web distinction between titles pills and Findings

A chapter title SHALL start playback at that chapter's start. Its pill SHALL pause or resume the current chapter,
and start another chapter at its start. The remaining row SHALL open its visible Finding; without one, it SHALL
play the chapter. These actions SHALL not trigger each other.

#### Scenario: Forward and backward chapter selection

- **WHEN** a listener selects chapter 4's title, then chapter 2's title
- **THEN** playback starts at chapter 4's start and then chapter 2's start
- **AND** the chapter label, row, Finding highlight, progress, and system metadata follow each selection

#### Scenario: The active title restarts while its pill toggles

- **GIVEN** playback is partway through chapter 2
- **WHEN** the listener presses chapter 2's title
- **THEN** playback starts again at chapter 2's start
- **WHEN** the listener presses chapter 2's pill
- **THEN** playback pauses at the current position, and pressing the pill again resumes there

#### Scenario: A Finding opens independently

- **WHEN** a listener presses a chapter's source line or remaining row with a visible Finding
- **THEN** the existing Finding reader opens without seeking or restarting playback
- **AND** a chapter without a visible Finding opens no fabricated Finding reader

#### Scenario: A linked chapter no longer exists

- **WHEN** a chapter play link names a missing chapter in an accessible episode
- **THEN** playback uses that episode's normal saved-progress start, as on web

### Requirement: Mobile seeking and speed preserve web playback rules

The player SHALL clamp seeks to zero through the episode duration, skip back 15 seconds, and skip forward 30 seconds.
Speed SHALL cycle through 1, 1.25, 1.5, 2, and 0.75 before returning to 1.
Seeking an unloaded episode SHALL load and play it. Seeking a loaded paused episode SHALL retain pause.

#### Scenario: Skips cross chapter boundaries

- **WHEN** a listener skips forward or backward across a chapter boundary
- **THEN** the destination time and selected chapter match the web's rule
- **AND** backward at the start clamps to zero and forward at the end clamps to duration

#### Scenario: Seek while paused

- **GIVEN** an episode is loaded and paused
- **WHEN** the listener taps or drags the progress control ahead, then behind
- **THEN** the position and chapter display update after each action and playback remains paused

#### Scenario: Seek before first play

- **GIVEN** the shown episode is not loaded
- **WHEN** the listener presses its progress control at a position
- **THEN** that episode loads and starts at the selected position

#### Scenario: Speed stays in the web order

- **WHEN** a listener cycles speed five times from 1x
- **THEN** the displayed and actual rates are 1.25x, 1.5x, 2x, 0.75x, and 1x
- **AND** loading another episode retains the selected rate

### Requirement: Mobile chapter presentation follows the web player

The card SHALL show a duration-weighted segmented progress bar and initially show three chapters with the web's expansion control.
The loaded episode SHALL show its current chapter, Playing or Paused status, and matching active styling.
An unloaded unplayed episode SHALL show new episode and the AI-voices note. Selecting another screen SHALL not reset playback.

#### Scenario: Expanded chapters retain correct styling

- **GIVEN** an episode has twelve chapters
- **WHEN** the listener expands + 9 chapters and plays chapter 8
- **THEN** all twelve chapters remain visible, chapter 8 is highlighted, and its pill shows pause while playing
- **AND** collapsing restores three rows without changing audio or the selected chapter

#### Scenario: Intro gaps and the sign-off match web

- **WHEN** the position precedes the first chapter, reaches an exact chapter start, or passes the last chapter's end
- **THEN** selection uses the last chapter whose start is at or before the position, or the first chapter before all starts
- **AND** an episode with no chapters has no current chapter
- **AND** the intro, theme song, sign-off, and goodbye remain part of the full episode audio

### Requirement: Mobile retains one docked player without obscuring other controls

While an episode is loaded, a mini player SHALL remain available across screens with cover, title, current chapter,
progress, play/pause, and both skip controls. The Coffee Talk pill SHALL sit above it. Content, sheets, and keyboard
composers SHALL reserve usable space without adding a tab bar. The mini player SHALL not add a speed button or microphone.

#### Scenario: Navigation and keyboard leave controls reachable

- **WHEN** a listener navigates through Home, Topic, episode, Account, chat, and a note editor with an episode loaded
- **THEN** playback continues, the mini player remains available, and the final content and actions can be reached
- **AND** the keyboard, chat composer, and mini player do not overlap

#### Scenario: Cover or title opens the episode

- **WHEN** the listener presses the mini player's cover or title
- **THEN** the same episode opens in the app without restarting playback

#### Scenario: Unloading removes reserved space

- **WHEN** the loaded episode is removed or the session exits
- **THEN** the mini player disappears, its clearance is released, and the Coffee Talk pill returns to its normal position

### Requirement: Mobile audio continues through background playback and system controls

Playback SHALL continue when the app backgrounds or the screen locks. System controls SHALL show episode artwork,
hosts, episode title, and current chapter. Headset and Bluetooth play/pause, timed skips, and supported chapter
commands SHALL control the same audio. Disconnecting the audio route SHALL pause instead of playing through the speaker.

#### Scenario: Lock-screen chapter navigation

- **GIVEN** chapter 2 is playing while the iPhone is locked
- **WHEN** a supported next-chapter command is received and then a previous-chapter command
- **THEN** playback moves to chapter 3's start and then chapter 2's start with matching metadata

#### Scenario: System pause and timed skips

- **WHEN** the listener pauses through system controls and requests backward or forward seek
- **THEN** the position moves by 15 seconds backward or 30 seconds forward and remains paused
- **AND** the in-app player reflects the changes on return

#### Scenario: Interruption and disconnect

- **WHEN** another audio session interrupts playback or headphones disconnect
- **THEN** the player reflects the system pause and preserves position
- **AND** it resumes only when the interruption permits resumption and the listener has not since paused, switched, or lost access

### Requirement: Mobile restores account-owned episode position without restoring authorization

The app SHALL remember the last episode, position, completion, and rate for the current signed-in account.
Reopening SHALL revalidate access and restore a paused player, ready to resume; it SHALL not autoplay on launch.
Session exit or account change SHALL clear account-owned playback data, pending work, audio, and system metadata.
A new explicit play of a completed episode SHALL start at zero unless a chapter or seek position was chosen.

#### Scenario: Restart resumes the right episode

- **GIVEN** a listener pauses an unfinished episode at 12:40 and closes the app
- **WHEN** they reopen under the same account and press play after access is revalidated
- **THEN** the same episode starts at 12:40 at the selected speed
- **AND** restoration alone records no play

#### Scenario: Signing out wins over delayed responses

- **WHEN** sign-out or account change occurs while a load, URL refresh, progress save, or next-episode request is pending
- **THEN** old results cannot restart audio, populate the new account's player, or send the old episode's progress as the new user

#### Scenario: Completed episodes restart

- **WHEN** a completed episode is loaded for a new play with no explicit position
- **THEN** playback starts at zero
- **AND** an explicit chapter or seek selection takes precedence

### Requirement: Mobile listen recording and autoplay retain web semantics

A real first play SHALL record one playback start per episode load for a signed-in listener.
Playing progress SHALL save no more often than every 30 seconds, with additional saves on pause, background, replacement, and completion.
Completion SHALL request the next unplayed episode from other owned or followed Topics.
No eligible next episode, a failed request, or a visitor SHALL leave playback stopped.

#### Scenario: Several controls do not create several plays

- **WHEN** one loaded episode is paused and resumed from its card, mini player, and system controls
- **THEN** exactly one playback-start request belongs to that load
- **AND** ordinary progress and completion are not duplicated by multiple rendered controls

#### Scenario: Late autoplay cannot replace a user choice

- **WHEN** a next-episode request resolves after the listener selects another episode or signs out
- **THEN** the response does not change the player

#### Scenario: Visitor playback records no personal progress

- **WHEN** a permitted visitor plays a public episode
- **THEN** no personal listen state or durable account playback record is written
- **AND** existing anonymous listener-count behavior is unchanged

### Requirement: Mobile handles expired audio and lost access without leaking credentials

Mobile SHALL request playable audio under current episode authorization and stream ranges without downloading a permanent copy.
An expired media URL SHALL be refreshed through that authorization at the same position and rate.
Revoked or removed episodes SHALL stop and unload when detected. Credentials, private feed tokens, and signed media URLs
SHALL be excluded from persistence and telemetry.

#### Scenario: An expired URL reloads once

- **WHEN** seeking or resuming fails because the media URL expired
- **THEN** the app obtains fresh authorized audio and resumes at the preserved position and rate
- **AND** retries are bounded instead of repeatedly loading the same rejected URL

#### Scenario: Permission loss stops playback

- **WHEN** a foreground refresh, resume check, source refresh, or playback access check confirms lost access
- **THEN** audio stops, the source and private metadata are cleared, and no resume or retry restarts the episode

#### Scenario: Session credentials stay on the API origin

- **WHEN** a private episode resolves to an object-storage media URL
- **THEN** the API request carries the current session and the media request carries no CarlNotes session credential
- **AND** neither URL enters analytics, error breadcrumbs, or persistent playback storage

### Requirement: Existing mobile Topic podcast settings retain their save semantics

The saved Topic's podcast switch SHALL remain in the existing edit form under the current ownership gate.
It SHALL save with the form, preserve failure feedback, and update the existing settings summary.
Turning it off SHALL prevent future episodes without removing published episodes. Existing mobile pricing restrictions SHALL remain in effect.

#### Scenario: Save and cancellation

- **WHEN** an authorized owner changes Podcast and saves
- **THEN** the setting and Topic fields use the existing save flow and the summary shows the confirmed state
- **WHEN** the owner cancels or the podcast write fails
- **THEN** cancellation sends no setting change and failure does not claim a successful setting save

#### Scenario: Unauthorized settings stay unavailable

- **WHEN** someone outside the current podcast-setting gate opens the form
- **THEN** they cannot change the switch or bypass the API permission

### Requirement: Listen state counts a play in either format and records film plays

A signed-in user's play of a Podcast Episode SHALL count toward their plays whether it starts as audio or as a film,
and their listen state SHALL record how many of those plays were film plays. Progress SHALL save on the same schedule
in both formats, into the one listen state, so either format resumes from the other's position. The Podcast Episode's
listener count SHALL count a film viewer as a listener.

#### Scenario: A film play counts

- **WHEN** a signed-in user starts a Podcast Episode's film
- **THEN** their play count rises by one, and so does their film play count

#### Scenario: Audio resumes where the film stopped

- **GIVEN** a user who paused a film at 9:05 on the web
- **WHEN** they press play on the same Podcast Episode's audio in the mobile app
- **THEN** the audio starts at 9:05

#### Scenario: A visitor's film play is not saved

- **WHEN** a signed-out visitor plays a public Topic's film
- **THEN** no progress request is sent, and the Podcast Episode's listener count still counts the play

### Requirement: A Podcast Episode summary names its counted audio and film routes

A Podcast Episode summary SHALL hold two optional fields, `audioUrl` and `video`, with the stable paths the full
Podcast Episode holds: the audio route that counts a play, and for a ready film its film route, its captions route,
and its poster. Neither field SHALL hold a stored file's url or a signed url. A Podcast Episode that an MCP view plays
SHALL keep its absolute urls with the tool caller's play token.

#### Scenario: A published Podcast Episode's summary names its routes

- **WHEN** a card's summary is read for a published Podcast Episode with a ready film
- **THEN** `audioUrl` is `/api/episodes/<id>/audio.mp3`, `video` holds `/api/episodes/<id>/video.mp4` with its
  captions route and poster, and neither names a storage host

#### Scenario: A Podcast Episode with no film or no audio yet

- **WHEN** a summary is read for a Podcast Episode with no ready film, or for one that is not published
- **THEN** `video` is null for the first, and `audioUrl` is null for the second

#### Scenario: The summary's url still counts its play

- **WHEN** a browser requests a summary's `audioUrl` or its film route
- **THEN** the route counts one play in that format for the request's place, and redirects to a short-lived storage
  url

#### Scenario: A released build reads the summary

- **WHEN** a mobile build released before the two fields reads a summary
- **THEN** it reads the summary as before, and the contract freeze check passes

#### Scenario: An MCP view keeps its play token

- **WHEN** an MCP tool returns a Podcast Episode for its view to play
- **THEN** its audio and film urls are absolute and include the tool caller's play token
