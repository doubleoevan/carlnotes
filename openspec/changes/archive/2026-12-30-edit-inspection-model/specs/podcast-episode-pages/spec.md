## MODIFIED Requirements

### Requirement: Mobile transcripts preserve the readable web transcript

The episode screen SHALL show the authorized episode's transcript with chapter headings, dashed dividers, speaker labels, and the web's text formatting.
On both clients Episode transcript SHALL open by default. Readers can collapse the section independently of read more and read less inside its reading card.
Missing transcript content SHALL use an explicit empty state and SHALL NOT display a previous episode's text.

#### Scenario: A listener reads the transcript

- **WHEN** a listener selects read more in Episode transcript
- **THEN** all available sections appear in order, including the sign-off, with distinct speakers and chapter headings
- **AND** read less restores the preview without closing the section or changing playback

#### Scenario: The transcript is empty or changes episode

- **WHEN** the selected episode has no transcript or its request is still loading
- **THEN** the screen shows the corresponding empty or loading state without stale transcript content

#### Scenario: A listener closes Episode transcript
- **WHEN** a listener presses its heading and then reopens it
- **THEN** hide and restore the transcript independently of Episode chapters and keep the full authorized text available in the server response
