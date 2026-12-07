# Spec Delta

## ADDED Requirements

### Requirement: A Topic roast offers separate playback for the opening summary and each Topic Finding

On web, iOS and Android, the Topic roast popup and the Topic page's roast card SHALL offer one independent playback control for the opening scan summary and one for each Topic Finding's relevance explanation. Each control SHALL speak only its own text in Carl's voice and SHALL follow the same Play, Pause, Resume and Replay behavior as chat.

#### Scenario: A roast has twenty results

- **WHEN** a visitor or signed-in user with voice available opens a Topic roast popup with a summary and 20 speakable explanations
- **THEN** the popup offers 21 speech controls, one beside the summary heading and one beside each result
- **AND** opening or scrolling through the popup makes no speech requests

#### Scenario: Play just the opening summary

- **WHEN** the user plays the opening summary
- **THEN** Carl reads the summary once and finishes without continuing into the numbered list
- **AND** the prompt, sources, private annotations and copy text stay outside the speech request

#### Scenario: Hear one numbered result

- **WHEN** the user plays result 7
- **THEN** Carl reads only result 7's explanation and stops at its end
- **AND** the title link, copy button, scroll position and podcast chapter remain unchanged

#### Scenario: The page card keeps the same choices

- **WHEN** the user opens the Topic page's roast card with a long summary
- **THEN** the summary control can play the whole summary from the clipped preview
- **AND** Read more reveals each result's control with its explanation in the existing scroll box
- **AND** expanding or collapsing the card preserves the current playback position and state

#### Scenario: Some text is missing

- **WHEN** the opening summary is absent or a result has no speakable explanation
- **THEN** the view omits only the corresponding control and leaves the other choices available
- **AND** a summary with no Topic Findings still has its own control

### Requirement: A Topic Finding popup plays its Topic finding note

Each Topic Finding popup or native sheet SHALL offer one playback control beside the “Carl’s notes” heading for the same relevance explanation shown in the roast. The control SHALL operate independently of the podcast chapter button.

#### Scenario: Resume a Topic Finding in another view

- **WHEN** the user pauses a numbered explanation in the roast and opens the same Topic Finding's popup
- **THEN** the popup offers Resume at the saved position
- **AND** resuming plays only the explanation without opening the source or starting the podcast

#### Scenario: A placeholder has no speech

- **WHEN** the Topic Finding shows “No notes yet.” or contains only unspeakable markup or URLs
- **THEN** the popup has no summary playback control

### Requirement: Summary playback follows Topic access and voice availability

The apps SHALL offer playback to visitors reading public Topics and to signed-in users with Topic access when voice and interactive playback are available. Signed-in playback SHALL retain the user’s spending limits. Public Topic speech SHALL use a separate rate-limited platform allowance and recheck the published passage before serving cached audio.

#### Scenario: Visitors share public Topic speech

- **WHEN** two visitors play the same published part of a public summary or Topic Finding
- **THEN** they hear Carl read that passage from the same cached Topic audio
- **AND** neither needs a chat account or spends the Topic owner’s allowance

#### Scenario: A visitor requests unavailable words

- **WHEN** a request names private, missing, hidden, stale or invented content, or a Topic Finding from another Topic
- **THEN** the service returns no audio and makes no speech call even when it has cached the same words
- **AND** the visitor still cannot use the free-text chat endpoint

#### Scenario: A reader can listen without editing

- **WHEN** a signed-in user can view a Topic and use voice but cannot rate its Topic Findings
- **THEN** the user can play the summary and its explanations

#### Scenario: Text remains available without playback

- **WHEN** voice is disabled, JavaScript is off, or an embedded MCP view displays a Topic Finding
- **THEN** the reader sees the available text without unusable speech buttons or audio requests

#### Scenario: Access changes after the popup opens

- **WHEN** the speech service rejects playback for lost access or an exhausted budget
- **THEN** the selected control leaves its pending state, the text stays readable and no further parts are requested for that playback

### Requirement: Summary controls identify their text and action

Each control SHALL expose its current action and the associated summary or Topic Finding to assistive technology. The web SHALL support keyboard activation. Both apps SHALL keep the control separate from links and copy actions.

#### Scenario: A reader navigates a long list

- **WHEN** the user moves through controls with the keyboard or screen reader
- **THEN** the opening summary and each result have distinct names that include the action and the result's title or rank where applicable
- **AND** the opening control uses “summary” and each Topic finding note uses “explanation” for Play, Pause, Resume and Replay
- **AND** activating a control keeps focus on it as the action changes
- **AND** clipped results stay out of the focus order until the user expands them
