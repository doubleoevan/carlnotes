# Spec Delta

## MODIFIED Requirements

### Requirement: Every host reply has a play button
Every Carl reply in the private chat and in a Team room, and every reply Vienna gave, SHALL show a play button beside
its copy button when voice is available. The button SHALL say "Play message" before playback, "Pause message" and "Replay message" while
the host speaks and "Resume message" while paused. It SHALL keep the same voice and position on resume. Starting a microphone recording SHALL stop a reply that is playing, and starting a reply SHALL pause a playing
Podcast Episode.

#### Scenario: Play becomes stop
- **WHEN** the user looks for the former Stop action during message playback
- **THEN** the same button offers Pause instead and preserves the current position

#### Scenario: Play becomes Pause
- **WHEN** the user plays a host reply, taps Pause and then taps the play icon again
- **THEN** the host continues from the saved position and the button offers Pause again

#### Scenario: Vienna's reply is in her voice
- **WHEN** the user taps play on a reply Vienna gave
- **THEN** each speech request names `cohost`

#### Scenario: The mic stops the reply
- **WHEN** the user taps the mic while a reply plays
- **THEN** the reply stops and the microphone recording starts

### Requirement: Stories cover the voice states
The on-device Storybook SHALL show the mic idle, ringed, and in the send slot, the microphone recording bar at each level, the
playback control idle, loading, playing and paused, and the podcast question controls in each phase, each story naming its web reference,
in both palettes and at enlarged text.

#### Scenario: A reviewer compares a state with the web
- **WHEN** the reviewer opens the microphone recording bar story at the largest text size
- **THEN** Cancel, the meter, the timer, and Send fit a 375 point width, and the story names the web component

#### Scenario: A reviewer compares paused playback with the web
- **WHEN** a reviewer inspects the paused state in either palette at enlarged text
- **THEN** a single play icon offers Resume and the control retains its native touch target

## ADDED Requirements

### Requirement: Native playback keeps one paused part ready to resume

On iOS and Android, chat and Topic speech SHALL show Play before playback, Pause and Replay while playing, and Resume while paused. A button pause SHALL preserve the loaded part, its temporary file and the remaining queue. Resume SHALL continue in place without writing the same part again. The existing system interruption, cleanup and session cache rules SHALL apply.

#### Scenario: A visitor restarts a public summary on a phone

- **WHEN** a visitor plays a public summary and selects Replay beside Pause
- **THEN** the same passage plays from its beginning and the screen reader identifies both actions

#### Scenario: Pause a Topic Finding on a phone

- **WHEN** the user pauses a Topic Finding in a Topic roast sheet and resumes it from the same Topic Finding's popup
- **THEN** the phone continues the loaded audio at the saved position with no new file write or speech request
- **AND** playback ends cleanly and releases the file after the last part finishes

#### Scenario: The operating system reports the button pause

- **WHEN** a status update reports that playback paused in response to the user's button tap
- **THEN** the control continues to offer Resume and the app keeps the loaded part
- **AND** a delayed update cannot start another part or reopen the microphone

#### Scenario: A call interrupts playback

- **WHEN** a call or a headset disconnect interrupts a playing summary or chat reply
- **THEN** speech ends under the existing system interruption rules and the temporary file is released
- **AND** the microphone stays closed and the podcast stays paused

#### Scenario: The account changes while a part is loading

- **WHEN** the account changes while the app writes a paused or pending part
- **THEN** the app discards the finished file without playing it and clears the previous account's speech cache
