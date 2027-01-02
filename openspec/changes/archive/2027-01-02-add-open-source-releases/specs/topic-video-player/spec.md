# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: The podcast episode page has a Coffee Break Film section above a Coffee Break podcast section`
- TO: `### Requirement: The podcast episode page has a film section above its podcast section`

## MODIFIED Requirements

### Requirement: The theme song's credits sit right after the film and podcast section titles

On the topic page and the podcast episode page, web and mobile, a headphones button labeled "Theme song credits" SHALL
sit right after the title of the film section and of the podcast section, centered on the title. A press SHALL open the
credits and SHALL NOT open or close the section. The button SHALL sit outside the section's toggle and take keyboard
focus by itself. A section's count SHALL stay at the far right. The credits SHALL show nowhere else.

#### Scenario: Both titles of a podcast episode page have the button

- **WHEN** a user opens the page of a Podcast Episode that has a film
- **THEN** a headphones button sits right after "Coffee Break film" and right after "Coffee Break podcast", and none
  sits beside the page's title or the title in the audio player card

#### Scenario: A Topic with no film has one button

- **WHEN** a user opens a Topic with a published Podcast Episode and no film
- **THEN** the headphones button sits right after "Coffee Break podcast" and nowhere else on the page

#### Scenario: A press opens the credits and leaves the section alone

- **GIVEN** an open Coffee Break film section
- **WHEN** a user presses the headphones button after its title
- **THEN** the theme song's credits open, and the section stays open

#### Scenario: The title still toggles the section

- **WHEN** a user presses the title beside the headphones button
- **THEN** the section closes, and the credits do not open

#### Scenario: Mobile matches the web

- **WHEN** a mobile user opens the topic screen or the podcast episode screen of a film
- **THEN** the same button sits right after both titles, and a press opens the credits in a sheet

### Requirement: Film copy never says video in a heading

The film headings SHALL name the Topic's kind. An ordinary Topic's SHALL read "Coffee Break cinema" on the topic page
and "Coffee Break film" on the podcast episode page. On both pages a Skill's SHALL read "Skill film", Open Source
Releases' "Releases film" and an Inspection's "Health Code film". A single video SHALL be called a film in copy. The
buttons SHALL read "Video", "Mute", and "Unmute", a film card's play button SHALL be labeled "Play film", the action
menu's option SHALL read "Edit film", and the MCP view's link SHALL read "Watch on CarlNotes". No heading SHALL contain
the word video, and no film surface SHALL show a notice, a warning, or explanatory text.

#### Scenario: Headings use the film names

- **WHEN** an ordinary Topic with films renders
- **THEN** its page's film heading reads "Coffee Break cinema", its podcast episode pages' read "Coffee Break film",
  and none contains "video"

#### Scenario: A Skill's headings use its own names

- **WHEN** a Skill, Open Source Releases and an Inspection with films render
- **THEN** their pages and their podcast episode pages head the film "Skill film", "Releases film" and "Health Code
  film"

### Requirement: The topic video section shows a Topic's films as cards

On a Topic with a ready film that the user may watch, the topic page SHALL show a collapsible section at the anchor
`#film`, directly under the topic header, headed "Coffee Break cinema" on an ordinary Topic. It SHALL hold every ready
film of the Topic as a film card, newest first, six to a page, in the home page's Featured films grid, with the film
count at the far right. This spec calls it the topic video section. A Topic with no ready film and none rendering SHALL
show no section.

#### Scenario: The section shows every film

- **GIVEN** a Topic with eight ready films across two seasons
- **WHEN** a user opens the topic page
- **THEN** "Coffee Break cinema" reads "8 films" and shows the six newest as film cards, with pages 1 and 2

#### Scenario: A card's play button opens the dialog

- **WHEN** a user presses a film card's play button in the topic video section
- **THEN** the Video dialog opens, and the film plays once it loads

#### Scenario: No film, no section

- **WHEN** a user opens a Topic whose Podcast Episodes have no films
- **THEN** no topic video section renders

#### Scenario: Every card without script

- **GIVEN** a Topic with eight ready films
- **WHEN** a browser without JavaScript opens the topic page
- **THEN** the topic video section holds all eight cards, each linked to its podcast episode page

#### Scenario: Mobile shows the same cards

- **WHEN** a mobile user opens the topic screen of a Topic with films
- **THEN** the topic video section shows the same cards and pages, and a card's "Play film" opens the Video sheet

### Requirement: The film sections say the hosts are filming while a film renders

While a published Podcast Episode's film renders, the recording card's frame SHALL show "Carl and Vienna are filming..."
after a 🎬 hidden from a screen reader in the film player's place on the podcast episode page. While the Topic's latest
Podcast Episode's film renders, the topic video section SHALL show the same words, after the same 🎬 and with the same
shimmer, as a line at the right of its title row right before the film count, which wraps to its own line at the left if
the row runs out of room, and SHALL show no filming card. A page showing the card or the line SHALL poll the film's
status every 30 seconds, as the status-reads capability states, for at most four hours, and SHALL read its page once
that status leaves rendering. A failed film SHALL show nothing, and a failed status SHALL stop the poll.

#### Scenario: The filming card shows while the film renders

- **GIVEN** a published Podcast Episode whose film is rendering
- **WHEN** a user who may listen to it opens its page
- **THEN** Coffee Break film shows the Podcast Episode's cover and title with "🎬 Carl and Vienna are filming..." in
  the recording card's frame and shimmer, and no film player

#### Scenario: A Topic's first film shows the card in the topic video section

- **GIVEN** a Topic with no ready film, whose latest published Podcast Episode's film is rendering
- **WHEN** a user opens the topic page
- **THEN** an open section headed "Coffee Break cinema" shows the filming line, and no filming card and no film cards

#### Scenario: The ready films show under the card

- **GIVEN** a Topic with two ready films, and a newer Podcast Episode whose film is rendering
- **WHEN** a user opens the topic page on a wide screen
- **THEN** the topic video section's title row shows the filming line right before "2 films" at the far right, and
  the two film cards sit under the title with no filming card

#### Scenario: The filming line wraps to its own line on a phone

- **GIVEN** a Topic with two ready films, and a newer Podcast Episode whose film is rendering
- **WHEN** a user opens the topic page on a phone too narrow for the title row to hold the line
- **THEN** the filming line wraps under the title at the left, with "2 films" at the far right, above the two film
  cards

#### Scenario: The new film joins the cards without a reload

- **GIVEN** a topic page showing the filming line
- **WHEN** a poll of the film's status returns ready
- **THEN** the page reads once, drops the line, and shows the new film as the first card, and a film playing in the
  Video dialog plays on

#### Scenario: The reads pause in the background and stop after four hours

- **GIVEN** a page showing the filming card or the filming line
- **WHEN** the app goes to the background or offline, or four hours pass
- **THEN** the page stops polling the film's status, and a return to the foreground within the four hours polls at once

#### Scenario: A failed film shows nothing

- **WHEN** a user opens the page of a Podcast Episode whose film failed or was skipped
- **THEN** the page shows no Coffee Break film, and its Topic's page shows no filming line and no card for it

#### Scenario: The card shows on web and mobile

- **WHEN** a film is rendering
- **THEN** the web and the mobile app draw the filming card from the one shared card that draws the recording card, and
  the filming line in the same look as that card's line, with the same words

#### Scenario: The home, profile, and team cards list ready films alone

- **WHEN** a film is rendering
- **THEN** no home, profile, team, or topic page card shows it

#### Scenario: A poll reads the status and no page

- **WHEN** a page shows the filming card or the filming line for ten minutes
- **THEN** it sends the film's status read every 30 seconds, and no read of the page

#### Scenario: A reaped film ends the card

- **WHEN** the sweep fails a film that was stuck rendering, and the next status poll returns failed
- **THEN** the page reads once, shows no filming card or filming line, and sends no further status read

### Requirement: A card holds the film and its controls on the podcast episode page

On the podcast episode page, web and mobile, the film's frame, its seek bar, and its control row SHALL sit inside one
card in the podcast player card's style, and the frame SHALL keep its rounded corners. The card SHALL hold the film's
title, its date, length, and chapter count, and nothing else, for an editor too. The Video dialog and sheet SHALL keep
their own frame and add no card.

#### Scenario: The podcast episode page shows one card

- **WHEN** a user opens the page of a Podcast Episode that has a film
- **THEN** Coffee Break film shows the film, the seek bar, and the control row inside one card, with the title at the
  top left and the date, length, and chapter count in small text at the top right

#### Scenario: The card holds no image controls

- **WHEN** a Topic's editor opens the page of a Podcast Episode that has a film
- **THEN** the film's card holds the film, the seek bar, and the control row, with no image prompt, Regenerate, or
  Upload

#### Scenario: The dialog adds no card

- **WHEN** a user opens the Video dialog on web or the Video sheet on mobile
- **THEN** the film player sits in the dialog's own frame, with no card around it

#### Scenario: The card on mobile

- **WHEN** a mobile user opens the podcast episode screen of a film
- **THEN** the same card holds the film, the seek bar, and the control row, and nothing else

### Requirement: The podcast episode page has a film section above its podcast section

A podcast episode page SHALL show two collapsible sections, both open at first and neither saved: the film's at
the anchor `#film`, holding the film player, then the podcast's, holding the audio player card. An ordinary Topic's
SHALL read "Coffee Break film" and "Coffee Break podcast". A Podcast Episode with no ready film and none rendering SHALL
show no film section.

#### Scenario: The page shows its film

- **WHEN** a user opens the page of a Podcast Episode that has a film
- **THEN** Coffee Break film shows the film player, above Coffee Break podcast with the audio player card

#### Scenario: No film, no Coffee Break Film

- **WHEN** a user opens the page of a Podcast Episode without a film
- **THEN** the page shows Coffee Break podcast and no Coffee Break film

#### Scenario: A closed section's divider

- **WHEN** a user closes both sections
- **THEN** each shows a divider under its title, because another section follows it
