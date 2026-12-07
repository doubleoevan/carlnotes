# Spec Delta

## MODIFIED Requirements

### Requirement: Carl speaks a reply one spoken part at a time through one element unlocked by silence
`POST /api/chat/speech` SHALL take the chat page, one spoken part of text, and the speaker who answered, `host` by
default or `cohost`, under the speech rate limit and the chat turn's authorization. It SHALL speak the text as a
single-speaker `gemini-3.8-flash-tts` request on the standard tier, in the podcast host voice for `host` and the
co-host voice for `cohost`, through LiteLLM's Gemini pass-through on the user's key. It SHALL record the spend as chat
spend and return the audio as a 64 kbps mono MP3 with `Content-Type: audio/mpeg`. If the MP3 encode fails after the
paid call, the route SHALL return the WAV with `Content-Type: audio/wav` and report the failure. Speech SHALL read a
cleaned copy of the text, with markdown, code, urls, and link cards stripped and link text kept.

The browser SHALL speak a reply as spoken parts, queued, through one audio element unlocked in the user's own tap: the
send tap for a spoken question, the play tap for a replay. A reply's first spoken part SHALL end at the first sentence
end in its first paragraph at or past 60 characters, so Carl starts talking as soon as that sentence is written, and the
rest SHALL split per paragraph, packed to at most 500 characters a spoken part. A spoken part with no letter or digit
SHALL be dropped and never spoken. While a spoken part plays, the next one SHALL be fetched. A spoken question SHALL
auto-play its reply; a typed one SHALL not. Every Carl reply in the private chat and in a chat room SHALL have a play
button that starts the reply and offers Pause and Replay during playback. A reply Vienna gave SHALL have the same button,
which speaks it in her voice.

The browser SHALL retry a 503 or a network failure once, after the response's `Retry-After` seconds at most 5, or 1
second without one, on the transcription post and on each speech post. A 402 SHALL stop the reply, and any other failed
spoken part SHALL be skipped while the reply goes on. Spoken audio SHALL be cached in memory for the session, keyed by
the speaker and the spoken part's text, limited to 40 megabytes with the oldest spoken parts dropped first, and never
stored.

#### Scenario: A spoken question is answered aloud
- **WHEN** a spoken question's reply streams
- **THEN** its short first spoken part is spoken while the rest is still being written

#### Scenario: A typed question stays quiet
- **WHEN** a typed question's reply streams
- **THEN** nothing plays until the user taps its play button

#### Scenario: Play becomes stop
- **WHEN** the user looks for the former Stop action during message playback
- **THEN** the same button offers Pause instead and preserves the current position

#### Scenario: Play becomes Pause
- **WHEN** the user plays a reply and taps Pause halfway through a sentence
- **THEN** the voice falls silent and the button offers Resume with a play icon
- **AND** Resume continues at the same position in that sentence in the original speaker's voice

#### Scenario: A spent key stops the queue
- **WHEN** the speech route answers 402 mid-reply
- **THEN** the queue stops, the text stays, and the play button remains

#### Scenario: A failed spoken part is skipped
- **WHEN** the speech route answers 502 for one spoken part of a reply
- **THEN** that spoken part is skipped and Carl speaks the next one

#### Scenario: A busy route is retried once
- **WHEN** the transcription or speech route answers 503 with `Retry-After: 5`
- **THEN** the browser posts the same request once more after five seconds

#### Scenario: A replay reuses the audio
- **WHEN** the user plays a reply whose spoken parts were already spoken this session
- **THEN** each spoken part plays from the cache and no speech request is sent

#### Scenario: The same words in another voice are fetched again
- **WHEN** a spoken part Carl already spoke this session is spoken in Vienna's voice
- **THEN** the cache misses and one speech request names `cohost`

## ADDED Requirements

### Requirement: Chat and summary buttons pause and resume in place

Private chat replies, room replies, Topic scan notes and Topic finding notes SHALL use the same Play, Pause, Resume and Replay actions. A tap on Pause SHALL retain the current audio position and the remaining spoken parts. The control SHALL show a play icon for both Play and Resume, separate Pause and Replay buttons while playing and a busy indicator while loading. These buttons SHALL never offer Stop.

#### Scenario: Replay while speaking

- **WHEN** a reader taps Replay while a message, opening summary or Topic Finding is playing
- **THEN** the selected passage starts at its first part in the same voice using available cached audio
- **AND** incoming parts of a streaming reply still play in order, with no early completion or microphone activation
- **AND** Replay disappears while paused and after playback ends

#### Scenario: Resume costs no new speech request

- **WHEN** the user pauses and resumes the same part twice
- **THEN** each resume continues at the saved position without generating audio again or restarting the part
- **AND** the app records no extra chat replay for either resume

#### Scenario: Pause while the first part loads

- **WHEN** the user pauses during loading and the pending audio arrives
- **THEN** the audio stays silent until Resume
- **AND** Resume uses the pending or loaded audio once

#### Scenario: A streamed reply grows during a pause

- **WHEN** the user pauses a spoken chat reply and the remaining text arrives
- **THEN** later parts wait in order, no new speech request starts during the pause and the microphone stays closed
- **AND** Resume continues the same reply and plays the remaining parts once
- **AND** only a natural finish can reopen the microphone under the existing listen mode rules

#### Scenario: The user pauses at a part boundary

- **WHEN** the playing part ends as the user presses Pause
- **THEN** the next part remains silent until Resume and plays from its beginning without repeating the previous part

#### Scenario: Replay after completion

- **WHEN** the final part finishes
- **THEN** the control returns to Play and the next tap starts at the beginning

### Requirement: Only the selected text can speak

Chat replies, Topic scan notes and Topic finding notes SHALL share one active or paused selection. Starting another selection SHALL retire the previous one. A user's pause SHALL preserve the current selection without triggering completion, microphone reopening or automatic podcast resumption.

#### Scenario: Switch from a paused message to a Topic Finding

- **WHEN** the user pauses a message and selects a Topic Finding
- **THEN** the message returns to Play and only the Topic finding note plays
- **AND** late speech responses, stream chunks and player events from the previous selection cannot restart or interrupt playback

#### Scenario: The podcast and microphone retain their existing priority

- **WHEN** the user starts summary playback during a podcast
- **THEN** the podcast pauses and stays paused when the user pauses the summary
- **AND** starting a microphone recording or playing the podcast ends the summary and releases its position

#### Scenario: A refreshed Topic shows different text

- **WHEN** a view loads a new scan summary or a revised explanation while the previous text is paused
- **THEN** the new text offers Play from its beginning and cannot resume the old audio

#### Scenario: An account ends during a pause

- **WHEN** the user signs out or switches accounts while speech is paused
- **THEN** the app releases the audio, clears the saved position and ignores pending results from the old account
