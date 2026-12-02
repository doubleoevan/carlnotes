# Topic video player

## MODIFIED Requirements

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

## ADDED Requirements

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
