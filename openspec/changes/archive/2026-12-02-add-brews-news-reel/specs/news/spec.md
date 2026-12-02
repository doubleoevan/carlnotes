# News

## MODIFIED Requirements

### Requirement: The heading opens and closes the list

The list's heading SHALL hold a caret and SHALL open and close the list, which starts open. A closed list SHALL show the heading controls, including its picker and any available reel Play action. Choosing a window in a closed list SHALL open it on that window. Pressing Play SHALL leave the expansion state alone.

#### Scenario: A closed list opens from the picker

- **WHEN** a user closes the list from its heading and then chooses Day
- **THEN** the list opens on the day's rows

#### Scenario: Play in a closed heading

- **WHEN** a reader presses Play on a closed heading with an eligible clip
- **THEN** the Video dialog opens and closing it returns to the closed list

## ADDED Requirements

### Requirement: Home, profile and team Topic updates share the Brews News section

The three reads SHALL be named `homeTopicUpdates`, `profileTopicUpdates`, and `teamTopicUpdates`. Each SHALL use the same week, day or hour Topic updates list, branded “Brews News”. Home and personal profile reads SHALL retain their existing own, active-team-held and subscribed groups and audience rules. Listing Topic updates SHALL preserve every Finding’s read state.

#### Scenario: A reader opens Brews News before asking for Updates

- **WHEN** a reader opens a Brews News window containing an unread Finding
- **THEN** the Finding stays unread and eligible for Updates
- **AND** when `read_updates` includes that Finding in the reader’s reading budget, it marks the Finding read

#### Scenario: A team member subscribes to Topics outside the Team

- **WHEN** the member opens their personal Brews News
- **THEN** it includes their own, team-held and subscribed Topics with each event in its first matching group
- **AND** a Topic they subscribe to outside this Team contributes nothing to the Team’s updates

#### Scenario: An installed client reads an older contract

- **WHEN** it requests the released home or profile news path and keys
- **THEN** it receives the same authorized page shape from the corresponding Topic updates read

### Requirement: A Team’s held Topics contribute all five News Event kinds

For Week, Day and Hour, team Brews News SHALL reuse the existing team news group scoped to the Topics one Team owns or holds through a share. It SHALL list published Podcast Episodes, published Topic Posts, Comments, reactions and kept Findings. The team group’s ordering, tie order, Comment reaction grouping, block filters and visibility rules SHALL apply on every page.

#### Scenario: Owned, shared and unrelated Topics have activity

- **WHEN** a Team owns A and holds B through a share, all five kinds occur across A and B, and a member also subscribes to unrelated Topic C
- **THEN** the Team’s list includes all five kinds across A and B and excludes C
- **AND** the member’s own published Topic Post on A appears once in the Team’s list

#### Scenario: Events tie across a page boundary

- **WHEN** eligible News Events share a timestamp and their rows span two pages
- **THEN** newer events appear first, and ties follow the order Podcast Episode, Topic Post, Comment, reaction, Finding
- **AND** ties within one kind follow ascending record ID across both pages

#### Scenario: A blocked person reacts to the same Comment as two visible people

- **WHEN** the two visible people react to a visible Comment and the blocked person reacts last
- **THEN** that Comment has one reaction row with a count of two at the newer visible reaction’s time
- **AND** eligible reactions to targets other than Comments each have their own row

### Requirement: The team page uses the profile’s Brews News section

The web and mobile team pages SHALL show Brews News above their card sections with the profile’s spacing, numbered rows, picker, pagination and empty state. Visible events SHALL appear whether or not an episode has a playable film.

#### Scenario: A Team has only Comments in the hour

- **WHEN** the only eligible events in the selected hour are Comments and the Team has no eligible clips
- **THEN** its Brews News section lists the Comments and shows no Play button

#### Scenario: A Team has no News Events or clips in the hour

- **WHEN** an authorized reader selects Hour and the Team has neither eligible News Events nor eligible clips
- **THEN** the same Brews News section shows the hour’s empty text and no Play button

### Requirement: Team visibility applies to every read of updates and reel media

Anyone SHALL be able to read a public Team’s updates for its public held Topics. Active members SHALL also receive held Topics they may open. Only active members SHALL receive a private Team’s updates. These rules SHALL apply to the initial page, every later page, availability, clip and caption URLs, Finding links and the spoken bookends.

#### Scenario: A public Team holds a public Topic and an invite Topic

- **WHEN** a visitor, a signed-in non-member and an active member read the same window
- **THEN** the visitor and non-member see only the public Topic, and an authorized member can also see the invite Topic

#### Scenario: A private Team sends an invitation

- **WHEN** a pending invitee, a person waiting to join, or a former member requests the private Team’s updates or reel
- **THEN** the response exposes no member-only section, count, clip, caption, or host recording

#### Scenario: A Team loses a shared Topic

- **WHEN** a reader reuses an earlier Team cursor or recording reference after the share is removed
- **THEN** the removed Topic cannot return through the list, clip availability or a cached intro

### Requirement: The news read reports reel availability for the whole window

The selected window’s news response SHALL include whether any chapter qualifies for its reel across all pages, using the same time bounds, Topic visibility, episode permissions and trim rules as playback. It SHALL require no separate client request, media fetch, or speech generation. Cached responses from before this field existed SHALL remain readable.

#### Scenario: The playable episode is beyond page one

- **WHEN** the first five News Events have no films but a later page has an eligible chapter
- **THEN** the first page reports that the window can play

#### Scenario: A ready film has no eligible Finding

- **WHEN** every chapter is inaccessible, lacks its Finding, or has no time left after trimming
- **THEN** the response reports that the window has no reel

### Requirement: The home, profile and team headings play the selected window

On web and mobile, home, profile and eligible team pages SHALL show Play between the Brews News title and the window picker exactly when that audience’s selected window has clips. Play SHALL sit beside the title. Play SHALL have the accessible name “Play Brews News reel”.

#### Scenario: The period picker adapts to the screen width

- **WHEN** the heading appears in either theme
- **THEN** Week, Day and Hour use standard small-button padding and sit together on a second row at the left on narrow screens or on the title row at the right on wider screens

#### Scenario: Changing the window clears the previous action

- **WHEN** a reader switches from a playable week to an hour with no playable chapter
- **THEN** the week’s action disappears and the hour shows only its normal heading controls

#### Scenario: Reading a public profile

- **WHEN** a visitor opens a profile whose only playable chapters are in the profile owner’s subscribed group
- **THEN** the visitor sees no Play button for those chapters

### Requirement: Profiles and teams show Carl’s note for the reader’s updates

Both apps SHALL show Carl’s note above visible updates in the selected window. The server SHALL generate the note from that page’s authorized Topics and titles. Each loading card SHALL use the updates heading, space for the note and the updates rows.

#### Scenario: Reading a public team as a visitor

- **WHEN** a visitor opens a public Team with public and member-only activity
- **THEN** the note draws only on that Team’s visible public activity

#### Scenario: Reading a profile or team as a signed-in reader

- **WHEN** the reader opens a profile or Team with visible updates
- **THEN** the note draws on that reader’s visible updates, and a change in access excludes any note written using subjects the reader can no longer see

### Requirement: Carl’s notes appear word by word

On web and mobile, Brews News and Specials SHALL reveal an available note one word at a time, including a note returned from cache. The note SHALL occupy its final space from the first word. Reduced motion and assistive technology SHALL provide immediate access to the full text.

#### Scenario: The reader changes the news window during a note

- **WHEN** a different note arrives before the previous note finishes
- **THEN** the new note starts at its first word and the previous note stops updating

#### Scenario: A Specials page opens

- **WHEN** a Topic, Podcast, or Team Dashboard has a paragraph from Carl
- **THEN** the paragraph uses the same word-by-word presentation as Brews News

#### Scenario: The Popular card opens on a Specials page

- **WHEN** a reader can see the Popular card on a Topic, Podcast, or Team Dashboard
- **THEN** the card shows the coffee cup and “Brews News” at the upper left, on the same row as the card’s existing selector

### Requirement: Findings share their row and loading layout with search

Search and Brews News SHALL present a Finding with its title, Topic thumbnail, Topic name, age, and available film and audio pills. Both lists SHALL use the same responsive row skeleton.

#### Scenario: Opening a Finding

- **WHEN** a reader presses the Finding row or activates its title in either list
- **THEN** the Topic Finding popup opens in place without a separate info button
- **AND** either playback pill handles its own press

#### Scenario: Published results appear in both lists

- **WHEN** search and Topic updates show the same Podcast Episode or Topic Post
- **THEN** both render the same published result row with its thumbnail, title, Topic and age
- **AND** a published episode with a ready film offers the film pill before its audio pill in both lists
- **AND** an episode with audio alone offers its audio pill in both lists
