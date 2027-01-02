# topic-video-player Specification

## Purpose
The film format of the podcast player: the film section of the topic page, which this spec calls the topic video
section, and of the podcast episode page, both titled "Coffee Break Cinema", the Video dialog that a film card, a Brews
News row, and the Topic roast open, and the Coffee Break films list, on web, mobile, and MCP.

## Requirements

### Requirement: One player plays a Podcast Episode as audio or as a film from one position

The podcast player SHALL hold one Podcast Episode, as audio or as a film, at one position. The film's play SHALL
continue the film from the audio's second, and the audio player card's play SHALL continue the audio from the film's
second, each stopping the other. The audio player card SHALL have no button for the film. Closing the dialog or
leaving the page SHALL pause a film outside picture-in-picture, and the docked player's play SHALL continue as audio.

#### Scenario: A switch continues from the same second

- **GIVEN** a listener at 12:40 in a Podcast Episode's audio, with the film player on the same page
- **WHEN** they press play on the film
- **THEN** the audio stops, and the film plays from 12:40

#### Scenario: The audio takes over from the film

- **GIVEN** a viewer at 9:05 in a film, with the audio player card on the same page
- **WHEN** they press play on the audio player card
- **THEN** the film pauses on its poster, and the audio plays from 9:05

#### Scenario: The card has no button for the film

- **WHEN** the audio player card shows a Podcast Episode with a film, on the topic page or the podcast episode page
- **THEN** the card shows no button for the film, and the film's own play button sits in the film section on the same
  page

#### Scenario: Closing the dialog pauses the film

- **GIVEN** a viewer watching a film in the Video dialog at 4:10
- **WHEN** they close the dialog
- **THEN** the film stops at 4:10, the docked player shows play, and its play continues the audio from 4:10

### Requirement: A film never autoplays

A film SHALL start only from a press. Until then the player SHALL show the film's own image as its poster, or the
podcast episode image if the film has none. Opening the topic video section or the Video dialog SHALL NOT
start playback by itself. A film card's play button is a play press: its dialog SHALL play the
film once it loads, and SHALL stay on the poster where the platform refuses the play.

#### Scenario: The dialog opens on the poster

- **WHEN** a user presses Video on a Brews News podcast episode row
- **THEN** the dialog shows the film's image with a play control, and nothing plays until they press it

#### Scenario: A film card's play button plays the film

- **WHEN** a user presses the play button on a home film card
- **THEN** the Video dialog opens, and the film plays once it loads

#### Scenario: A refused play leaves the poster

- **GIVEN** a browser that refuses a play which starts after the film loads
- **WHEN** a user presses the play button on a film card
- **THEN** the dialog shows the film's image with its play button and no error, and a press on it plays the film

#### Scenario: A film without its own image shows the podcast episode image

- **WHEN** a user opens a film whose own image was never drawn
- **THEN** the poster is the podcast episode image

### Requirement: The play button sits over the film

The film player SHALL show its play button in the middle of the film's frame, over the poster. While the film plays
the button SHALL be hidden, and a press on the frame SHALL pause the film and show the button again. The button SHALL
take presses over the whole frame, and SHALL be reachable by keyboard and screen reader under its play or pause label.
The other controls SHALL stay under the frame.

#### Scenario: A press on the playing film pauses it

- **GIVEN** a film playing with no play button showing
- **WHEN** the viewer presses the film's frame
- **THEN** the film pauses, and the play button shows over the frame

#### Scenario: The keyboard reaches the button while the film plays

- **GIVEN** a film playing
- **WHEN** a keyboard user moves focus to the film's frame
- **THEN** the button shows with the label "Pause" and the podcast episode's number, and Enter pauses the film

### Requirement: The film player offers captions, mute, fullscreen, and picture-in-picture

The film player SHALL show the seek bar split by chapter, the playback controls, a captions control that is on by
default, and a Mute control that turns off the film's sound alone. It SHALL have no control that switches to the audio.
It SHALL offer native fullscreen, and picture-in-picture where the platform supports it. The captions and mute choices
SHALL last for the session.

#### Scenario: Captions turn off

- **WHEN** a viewer presses the captions control during a film
- **THEN** the captions hide, and pressing it again shows them

#### Scenario: Mute silences the film alone

- **WHEN** a viewer presses Mute during a film
- **THEN** the film plays on without sound, its captions stay, and the control reads "Unmute"

#### Scenario: Picture-in-picture where supported

- **WHEN** a viewer on a browser with picture-in-picture presses its control
- **THEN** the film continues in a floating window

### Requirement: A chapter's tooltip on the film's seek bar shows its title and image

On the web, hovering a chapter's segment of the film's seek bar SHALL show a tooltip centered over the segment and kept
inside the window: the chapter's title, and under it the image the film shows for the chapter, at 16:9 and about 240
pixels wide. The image SHALL be the Finding's link preview image, or else the chapter's imagined image, or else the
podcast card. Hovering SHALL NOT seek. The audio player card's bar and the mobile apps SHALL show no tooltip.

#### Scenario: A chapter with a link preview image

- **WHEN** a viewer rests the pointer on the segment of a chapter whose Finding has a link preview image
- **THEN** a tooltip centered over the segment shows the chapter's title in bold, on two lines at most, over that image

#### Scenario: A chapter with an imagined image

- **GIVEN** a chapter whose Finding has no link preview image, in a film that stored an imagined image for it
- **WHEN** a viewer hovers its segment
- **THEN** the tooltip shows the imagined image under the title

#### Scenario: A chapter with neither shows the podcast card

- **WHEN** a viewer hovers the segment of a chapter with no link preview image and no imagined image
- **THEN** the tooltip shows Carl and Vienna's podcast card, at the band the film shows

#### Scenario: The image's frame shows the loading note until the image loads

- **WHEN** a chapter's tooltip shows before its image has loaded
- **THEN** the image's frame shows the loading note, and the image takes its place once it loads

#### Scenario: Images that fail leave the title alone

- **WHEN** none of the chapter's images loads
- **THEN** the tooltip shows the title alone, with no broken image

#### Scenario: The tooltip stays inside the window

- **WHEN** a viewer hovers the first or the last segment in a narrow window
- **THEN** the tooltip stays inside the window, and its arrow still points at the segment

#### Scenario: A hover does not seek, and a press still does

- **GIVEN** a film on its poster at 0:01
- **WHEN** a viewer hovers the third chapter's segment, then presses it
- **THEN** the hover leaves the film at 0:01, and the press plays the film from the pressed second

#### Scenario: A private Topic's imagined image is gated

- **WHEN** a visitor who may not see a private Topic requests the imagined image of a chapter of its film
- **THEN** the image is not found

#### Scenario: The audio bar and the mobile apps show no tooltip

- **WHEN** a listener hovers a segment of the audio player card's seek bar, or a mobile user touches the film's seek bar
- **THEN** no tooltip shows

### Requirement: A film that ends plays nothing after it

When a standalone film or a film opened from a chapter plays to its end, the player SHALL mark the Podcast Episode completed and stop, and SHALL NOT load or play
another film or Podcast Episode. A Podcast Episode that ends as audio SHALL still continue to the Topic's next unplayed
Podcast Episode for a signed-in user.

#### Scenario: A film ends and nothing follows

- **GIVEN** a signed-in viewer on a Topic with an unplayed Podcast Episode after the one whose film plays
- **WHEN** the film reaches its end
- **THEN** the Podcast Episode is marked completed, the player shows play, and nothing else starts

#### Scenario: The audio still continues

- **GIVEN** the same user playing that Podcast Episode as audio
- **WHEN** the audio reaches its end
- **THEN** the Topic's next unplayed Podcast Episode plays

#### Scenario: The reel reaches a clip boundary

- **WHEN** a reel clip reaches its selected end
- **THEN** the playlist advances to its next selected item without marking a partially watched episode completed or invoking podcast autoplay

### Requirement: The film's control groups sit at the row's two ends

The standalone film player's control row SHALL hold two groups: skip back, skip forward, and the speed at its left end, and
captions, Mute, picture-in-picture, and fullscreen at its right end. On a screen too narrow for both groups in one row,
the film's own controls SHALL wrap to a second row under the others, starting at the left.

#### Scenario: A wide screen spreads the groups

- **WHEN** a viewer opens a film on a desktop browser
- **THEN** the skips and the speed sit at the left end of the control row, and captions, Mute, picture-in-picture, and
  fullscreen at the right end

#### Scenario: A narrow screen wraps the film's own controls

- **WHEN** a viewer opens a film on a screen too narrow for both groups in one row
- **THEN** captions, Mute, and the film's other controls sit in a second row under the skips and the speed, starting at
  the left

#### Scenario: Playlist controls fit the existing row

- **WHEN** a reel opens at desktop width or at 375 pixels
- **THEN** the film’s existing overlay toggles playback and its chapter segments seek within the reel
- **AND** the sign-off ends the reel

### Requirement: The skips and the speed show before the film plays

The film player SHALL show skip back, skip forward, and the speed at the left of its control row before the film is
loaded, as it does once the film plays. A press on one of them before the film is loaded SHALL start the film as the
play button does. Skip forward SHALL start it 30 seconds past its start position, skip back 15 seconds before it and
never before zero, and the speed at the next speed. On a loaded film each SHALL act as before.

#### Scenario: The controls show on the poster

- **WHEN** a user opens the podcast episode page of a film that has not played
- **THEN** skip back, skip forward, and the speed show at the left of the control row, under the poster, with their
  labels

#### Scenario: Skip forward starts the film

- **GIVEN** a film on its poster with no saved progress
- **WHEN** the viewer presses skip forward
- **THEN** the film plays from 0:30

#### Scenario: Skip back starts the film behind the audio

- **GIVEN** a listener at 1:40 in a Podcast Episode's audio, with the film player on the same page
- **WHEN** they press skip back in the film player
- **THEN** the audio stops, and the film plays from 1:25

#### Scenario: Skip back with nothing behind it

- **GIVEN** a film on its poster at 0:00
- **WHEN** the viewer presses skip back
- **THEN** the film plays from 0:00

#### Scenario: The speed starts the film

- **GIVEN** a film on its poster with the speed at 1x
- **WHEN** the viewer presses the speed
- **THEN** the film plays at 1.25x, and the control reads "1.25x"

#### Scenario: The dialog shows them too

- **WHEN** a user opens the Video dialog on web or the Video sheet on mobile
- **THEN** the same three controls show before the film plays, and a press on one starts the film

### Requirement: A film in picture-in-picture keeps playing across pages on the web

On the web, a film in picture-in-picture SHALL keep playing at its one position while the user opens other pages of the
app, and the docked player SHALL show it playing. Closing its window on a page that shows the film's player SHALL
return the picture to that player. Closing it on any other page SHALL pause the film. Playing a Podcast Episode's audio
or another film SHALL end it. The mobile apps SHALL keep their platform's own picture-in-picture.

#### Scenario: Navigating away during picture-in-picture

- **GIVEN** a film playing in picture-in-picture on its podcast episode page
- **WHEN** the viewer opens the home page
- **THEN** the film keeps playing in its window from the same position, and the docked player shows pause

#### Scenario: Closing the window on the film's page returns the picture

- **GIVEN** a film in picture-in-picture, on a page that shows that film's player
- **WHEN** the viewer closes the window
- **THEN** the picture returns to the player at the same position

#### Scenario: Closing the window on another page pauses the film

- **GIVEN** a film in picture-in-picture, on a page without that film's player
- **WHEN** the viewer closes the window
- **THEN** the film pauses, and the docked player's play continues as audio from that position

#### Scenario: The audio ends picture-in-picture

- **GIVEN** a film in picture-in-picture
- **WHEN** the viewer presses play on a Podcast Episode's audio
- **THEN** the window closes, and the audio plays

### Requirement: The window's return button opens the film where the viewer is

On the web, on a page without the film's player, the picture-in-picture window's return button SHALL open the film in
the Video dialog on that page, still playing at its position. The dialog's picture-in-picture control SHALL close the
dialog and send the film back to its window. Closing the dialog SHALL pause the film. The window's close button SHALL
pause the film and open no dialog. A film that is still playing once its window closes was returned, and a paused one
was closed.

#### Scenario: Returning on another page opens the dialog

- **GIVEN** a film in picture-in-picture, and the viewer on the home page
- **WHEN** the viewer presses the window's return button
- **THEN** the Video dialog opens on the home page with the film playing on from the same position

#### Scenario: The dialog sends the film back to its window

- **GIVEN** the Video dialog that a returned film opened
- **WHEN** the viewer presses its picture-in-picture control
- **THEN** the dialog closes, and the film plays on in its window while the viewer browses

#### Scenario: The close button opens no dialog

- **GIVEN** a film in picture-in-picture, on a page without that film's player
- **WHEN** the viewer presses the window's close button
- **THEN** the film pauses, no dialog opens, and the docked player's play continues as audio

### Requirement: The playing chapter highlights its Finding, and a Finding's pill jumps the film

While a film plays, the Finding that the current chapter narrates SHALL be highlighted, as it is during the audio.
Pressing a Finding's chapter pill while the film is loaded SHALL seek the film to that chapter.

#### Scenario: A pill seeks the film

- **GIVEN** a film playing chapter 1 in the Video dialog
- **WHEN** a viewer presses the `E14 · ch 4` pill on a Finding
- **THEN** the film jumps to chapter 4, and that Finding is highlighted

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

### Requirement: An editor changes a film's image from Edit film in the action menu

For a user who may edit a ready film's image, the action menu SHALL offer "Edit film": right above "Edit podcast" on
the podcast episode page, and right after "Share topic" on the topic page, for the Topic's latest film. It SHALL open a
dialog titled "Edit film" with a close button and no Cancel or Save, holding the standard image editor at 16:9. No page
SHALL show the controls, and no one else SHALL see the option.

#### Scenario: The option sits right above Edit podcast

- **WHEN** a Topic's editor opens the action menu on the page of a Podcast Episode that has a ready film
- **THEN** "Edit film" shows with the clapperboard icon, directly above "Edit podcast"

#### Scenario: The topic page edits the latest film

- **WHEN** a Topic's editor picks "Edit film" in the action menu of a Topic whose latest Podcast Episode has a ready
  film
- **THEN** the same dialog opens on that film's image, with the option right after "Share topic" and above "Edit
  topic"

#### Scenario: The dialog is the standard image editor

- **WHEN** the dialog opens
- **THEN** it shows the title "Edit film", a close button, an "Image" label, the film's image at 16:9, or the podcast
  episode's image until the film has its own, and one row with the image prompt and Regenerate, with no Cancel, Save,
  or Upload button

#### Scenario: The image is the upload control

- **WHEN** an editor hovers the image on the web and presses it, or taps the image with the camera badge in the app
- **THEN** the file picker opens, and the picked image, cropped to 16:9, replaces the image in the dialog and the
  poster on the page

#### Scenario: A regeneration reads Dreaming

- **WHEN** an editor presses Regenerate in the dialog
- **THEN** the image pulses and the dialog reads "Dreaming, takes about a minute..." until the new image shows in the
  dialog and as the film player's poster

#### Scenario: The month's limit

- **WHEN** an editor at the month's regeneration limit opens the dialog
- **THEN** the image prompt and Regenerate are absent, the count line shows the limit, and the image still uploads

#### Scenario: No film, no option

- **WHEN** an editor opens the action menu on a Podcast Episode with no ready film, or on a Topic with no film
- **THEN** the menu holds no "Edit film"

#### Scenario: A follower sees no option

- **WHEN** a follower who may not edit the Topic opens either action menu
- **THEN** the menu holds no "Edit film"

#### Scenario: Mobile matches the web

- **WHEN** the same editor opens the action menu on the podcast episode screen or the topic screen in the mobile app
- **THEN** "Edit film" sits in the same place and opens the same editor in a sheet with a close button, with the image
  prompt above Regenerate, as the app's other image editors have them

### Requirement: A Video button beside Play opens the film in a dialog

A Brews News podcast episode row SHALL show a Video button beside Play for a Podcast Episode that has a film. The
button SHALL open the film player in a dialog on web and a full-screen sheet on mobile. A podcast card, on the home
page, the Café's Featured Podcasts, and a team's, SHALL show Play and no film button, with or without a film.

#### Scenario: A news row opens the dialog

- **WHEN** a user presses Video on a Brews News podcast episode row
- **THEN** a dialog opens with the film player for that Podcast Episode

#### Scenario: No film, no button

- **WHEN** a Brews News row's Podcast Episode has no film
- **THEN** the row shows Play and no Video button

#### Scenario: A podcast card has no film button

- **WHEN** a Featured Podcasts card's Podcast Episode has a film
- **THEN** the card shows Play and no Video button

### Requirement: The Topic roast shows the latest film above Coffee Break podcast

The Topic roast SHALL show a part labeled "Coffee Break film" directly above its "Coffee Break podcast" part, only if
the Topic's latest Podcast Episode has a ready film. The part SHALL be one row: the film's poster at 16:9 under a round
play button, the Podcast Episode's title beside it, and its date and length under the title. Pressing play SHALL open
the film player in the Video dialog on web and the Video sheet on mobile.

#### Scenario: A ready film shows above the podcast part

- **GIVEN** a Topic whose latest Podcast Episode has a ready film
- **WHEN** a user opens the Topic roast from the notebook tile beside the Topic's title
- **THEN** "Coffee Break film" shows directly above "Coffee Break podcast", with the film's poster under a play button,
  the Podcast Episode's title, and its date and length

#### Scenario: Play opens the film over the Topic roast

- **WHEN** the user presses the play button over the poster
- **THEN** the Video dialog opens over the Topic roast with the film player, the press reports the `topic-info` value,
  and closing the dialog returns to the open Topic roast with focus on the play button

#### Scenario: No ready film, no part

- **WHEN** a user opens the Topic roast of a Topic whose latest Podcast Episode has no film, or a film still rendering
- **THEN** the Topic roast shows "Coffee Break podcast" and no "Coffee Break film" part

#### Scenario: Mobile matches the web

- **WHEN** a mobile user opens the Topic roast sheet of a Topic whose latest Podcast Episode has a ready film
- **THEN** the same part shows in the same place, and its play button opens the Video sheet over the Topic roast sheet

### Requirement: Mobile shows the same film surfaces and keeps the film's audio in the background

The mobile topic screen SHALL show the topic video section with the web's film cards. The podcast
episode screen SHALL show the web's two sections. A film card's play button, labeled "Play film", SHALL open the film in
a full-screen sheet, and a podcast card SHALL show Play alone. The film SHALL offer native fullscreen and
picture-in-picture. Its audio SHALL keep playing with the phone locked or the app in the background.

#### Scenario: The film keeps talking when locked

- **GIVEN** a viewer watching a film in the mobile app
- **WHEN** they lock the phone
- **THEN** the film's audio keeps playing, and the lock screen offers play, pause, and seek

#### Scenario: The sheet fills the screen

- **WHEN** a mobile user presses "Play film" on a home film card
- **THEN** a full-screen sheet opens with the film player, and the film plays once it loads

#### Scenario: A podcast card has Play alone

- **WHEN** a mobile user views a home podcast card whose Podcast Episode has a film
- **THEN** the card shows Play and no button for the film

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

### Requirement: The topic video section opens on every page load

The topic video section SHALL be open each time a topic page loads, for a signed-in user and a visitor alike, whether or
not the user played the latest film. A collapse SHALL last until the page is left, and SHALL NOT be saved. The topic
read SHALL return the Topic's films with no open state. The first render SHALL show the section open.

#### Scenario: A played film opens the section

- **GIVEN** a user who played the Topic's latest film
- **WHEN** they open the topic page
- **THEN** the topic video section is open

#### Scenario: A collapse is not saved

- **GIVEN** a user who collapsed the topic video section on a Topic
- **WHEN** they open the same Topic again, in the browser or the mobile app
- **THEN** the topic video section is open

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

### Requirement: The topic page holds no film player

The topic page SHALL show no film player of its own and no list of films by season. A film plays from a card's Video
dialog, and the audio player card plays the latest Podcast Episode.

#### Scenario: The page has one film section

- **WHEN** a user opens a Topic with films
- **THEN** the topic video section's cards are the page's only films, with no player card and no Coffee Break films
  list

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

### Requirement: A film's image loads at the size its place shows

A film card SHALL load the film image's `page` size, and the Topic roast's Coffee Break film row its `list` size, each
at 1x or 2x as the shared image component picks. The film player's poster SHALL load a size that fills its frame, and
SHALL NOT load the 1280 by 720 copy where a smaller size fills it. A film with no image of its own SHALL keep showing
the podcast episode image.

#### Scenario: A film card loads the page size

- **WHEN** a home film card renders on a 2x display
- **THEN** the browser loads the film image's `page@2x` file, 768 by 432, and not the 1280 by 720 copy

#### Scenario: The Topic roast's film row loads the list size

- **WHEN** the Topic roast shows its Coffee Break film part
- **THEN** the row's poster loads the film image's `list` size

#### Scenario: A phone's film player loads a sized poster

- **WHEN** a phone opens the page of a Podcast Episode with a ready film
- **THEN** the film player's poster loads the film image's `page` size at the display's density, and not the 1280 by
  720 copy

#### Scenario: A film that is not yet backfilled still shows its image

- **WHEN** a card asks for the `page` size of a film whose sizes are not stored yet
- **THEN** the card shows the film's image, served from its 1280 by 720 copy

#### Scenario: A film without its own image shows the podcast episode image

- **WHEN** a film card renders for a film whose own image was never drawn
- **THEN** it shows the podcast episode image at its `page` size, as before

### Requirement: A chapter film button starts at the selected chapter

Every visible podcast chapter with a ready, accessible film SHALL offer a Clapperboard button directly before its play toggle on web and mobile. The two SHALL share size, alignment, focus treatment, row gap and symmetric cell padding. Pressing the button SHALL open the episode’s Video dialog and play one range from the stored chapter start through the film’s end, including its original soundtrack.

#### Scenario: A previous listening position is elsewhere

- **WHEN** a reader presses the film button for chapter three after listening to chapter one
- **THEN** the film begins at chapter three’s start, continues across the remaining chapters, and stops at the film’s end

#### Scenario: A chapter lost its Finding

- **WHEN** a ready and accessible film has a chapter whose Finding was filtered out
- **THEN** the chapter still offers film playback, and pressing its button also leaves the row’s note and audio toggle alone

#### Scenario: The film is unavailable

- **WHEN** a film is missing, rendering, failed, or inaccessible
- **THEN** the chapter retains its existing audio action and has no film button

### Requirement: The Video dialog plays an ordered playlist of film ranges and spoken bookends

The Video dialog SHALL retain its frame, close action, player controls, seek bar, captions, and poster. Only an explicit play action SHALL start the playlist. It SHALL preload and seek the next clip before switching, preserve the current frame until the next is visible, and allow only one audible item. Captions and seeking SHALL use the active range’s time origin. Selecting a segment SHALL seek to the corresponding source chapter and time.

#### Scenario: An offset film cue crosses a boundary

- **WHEN** a clip begins at film second 90 and a cue spans seconds 89 through 93
- **THEN** the caption appears for clip seconds zero through three and disappears on leaving the clip

#### Scenario: A device buffers the next clip

- **WHEN** a boundary arrives on iOS Safari or Expo before the next frame is ready
- **THEN** the previous frame or bookend still remains visible and the new clip starts at its range start without a black frame or overlapping sound

#### Scenario: A recording is pending or playback needs another press

- **WHEN** the reader presses the news Play button and its intro is pending
- **THEN** the Video dialog opens immediately with its coffee loading indicator and close action
- **AND** if the platform later requires another play press, the poster offers the existing Play control

### Requirement: Clip feedback belongs to the active Finding

During a reel clip the dialog SHALL link the episode title in the highlight color. The next line SHALL reuse the episode header’s “Recorded by” credit and Topic link. Listening to a clip through its end SHALL mark its Finding consumed for the signed-in user through the existing consumption signal. Bookends and preloads SHALL produce no episode or Finding feedback.

#### Scenario: A film clip finishes

- **WHEN** the active clip plays to its end for a signed-in user
- **THEN** the Finding becomes read once, with no dismissal or invented page view, and the footer contains the linked episode title above its recording credit

#### Scenario: A reader skips a clip

- **WHEN** the reader selects a different segment, seeks directly to the boundary, or closes the dialog early
- **THEN** that action sends no completion for the skipped Finding

### Requirement: Film dialogs persist during internal navigation

The open Video dialog SHALL retain its media and playback position across internal page navigation. The close control SHALL release the dialog. A change of signed-in account SHALL close the player.

#### Scenario: Following an episode link

- **WHEN** a reader follows the “Episode N · Chapter N” link at the bottom of a chapter preview
- **THEN** the original episode’s page opens and the same dialog keeps playing
- **AND** the link underlines on hover and keyboard focus

### Requirement: Episode and chapter pills identify their format and recording

Each numbered audio pill SHALL use the microphone and its episode or chapter label. Each chapter with an accessible film SHALL also show a clapperboard pill immediately before the audio pill, with the same label. Neither pill SHALL show a play triangle.

#### Scenario: Selecting a chapter film pill

- **WHEN** the reader selects the clapperboard labeled “E7 · ch 3”
- **THEN** the Video dialog opens episode 7’s film at its third chapter

#### Scenario: A Finding popup has a narrated chapter

- **WHEN** a reader opens the Finding popup for a narrated chapter
- **THEN** the chapter’s available film and podcast buttons appear beside the source and age immediately below the linked page title

#### Scenario: A different film starts while the dialog is open

- **WHEN** an episode film starts from the page while the dialog is showing a reel or another film
- **THEN** the open dialog shows the playing episode, taking over its playback position
- **AND** a film frame mounted by navigation leaves the playing video in the front dialog

#### Scenario: Playback moves between formats or chapters

- **WHEN** a film or audio recording plays
- **THEN** only the matching format’s episode pill and current chapter pill highlight
- **AND** pausing removes the playing highlight

### Requirement: Captions follow the reader’s playback choice

Episode films and reels SHALL start with captions off in a new session and share the reader’s captions choice for subsequent playback.

#### Scenario: Captions during a reel

- **WHEN** a reader enables captions during a reel and starts an episode film
- **THEN** the film shows its captions and the reader can turn them off in its controls
