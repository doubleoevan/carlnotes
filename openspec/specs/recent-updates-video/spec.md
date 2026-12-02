# recent-updates-video Specification

## Purpose
Let a reader watch the Findings narrated in a news window as a single program of existing film chapters with a spoken opening and closing.

## Requirements

### Requirement: Select one playable chapter for each visible Finding

The reel SHALL use the selected home, profile or Team window and audience. A qualifying chapter SHALL have a readable Finding, an accessible episode published in the window, a ready film and a positive music-free range. Each Finding SHALL use its newest qualifying episode. Topics SHALL follow the publication time of their newest qualifying clip, newest first. Clips within each Topic SHALL follow the same order with stable ties.

#### Scenario: Multiple narrations of one Finding

- **WHEN** a Finding occurs in two eligible episodes, and a still newer episode has no ready film
- **THEN** the reel uses the newer of the two eligible narrations exactly once

#### Scenario: Topics stay together

- **WHEN** Topic A has clips published at 11:00 and 09:00 and Topic B has one at 10:00
- **THEN** the reel plays A’s two clips in order and then B’s clip, across every news page in the window

#### Scenario: Window and access boundaries

- **WHEN** an episode published at the lower time boundary, before an applicable invite join date, or outside the selected audience has a ready film
- **THEN** its chapters contribute nothing, and a permitted episode published exactly at the upper boundary qualifies

#### Scenario: A team reel includes a newly published narration

- **WHEN** a newly published ready film narrates an older Finding on a held Topic, and a second film narrates an unrelated Topic
- **THEN** the team reel includes the first clip and excludes the second, even when the Finding itself predates the list’s window

#### Scenario: A team watches its own window

- **WHEN** a member selects Day on a team page and presses Play
- **THEN** the same Video dialog plays the team reel, Carl and Vienna introduce “today” and its leading eligible Topics, and the normal cap and outro apply

### Requirement: Determine music bounds from episode metadata

At publish, a Podcast Episode SHALL record the opening music’s end and the closing music’s start, including the absence of either theme. For episodes published before these bounds were recorded, the reel SHALL derive both bounds from stored chapter times and the historical mix alone. Speech starts at second 40, both themes run for 60 seconds, and the closing music starts 20 seconds before the last word, bounded below by zero.

#### Scenario: A new episode publishes

- **WHEN** a Podcast Episode publishes
- **THEN** it records when the opening music ends and the closing music starts on the episode clock, recording the absence of either theme explicitly
- **AND** reel availability and playback both use those recorded bounds

#### Scenario: An older episode has no saved bounds

- **WHEN** the final chapter of an older episode ends at second 340 on the episode clock
- **THEN** the historical 60-second themes, speech start at second 40 and closing music starting 20 seconds before the last word give a music-free range from second 60 to second 320
- **AND** availability and playback derive that range from the stored chapter times alone, even if the final chapter’s Finding is unavailable

### Requirement: Keep episode theme music out of reel chapters

Each reel clip SHALL play the intersection of its stored chapter range, the playable film and the portion clear of episode theme music. An empty intersection SHALL be skipped before choosing a narration or counting Topics. A chapter overlapping both bookends SHALL receive both trims.

#### Scenario: Music under the first and last spoken words

- **WHEN** the opening sting continues after a chapter starts or the closing sting begins before a chapter ends
- **THEN** the reel starts after the opening sting and ends before the closing sting wherever those restrictions apply

#### Scenario: An episode has no music

- **WHEN** an episode records the absence of both themes at publish
- **THEN** its chapters keep their full range within the film

### Requirement: Carl and Vienna open and close the reel

The intro and outro SHALL each use the podcast’s two host voices, with a few short sentences and light theme music ducked under speech in one audio file per bookend. The intro SHALL name the window and up to three leading Topics by distinct playable Finding count. The outro SHALL sign off. The player SHALL show the hosts’ podcast card, zooming in for the intro and out for the outro. Reduced motion SHALL show the still.

#### Scenario: A short window has one Topic

- **WHEN** a day’s reel contains one Topic with three Findings
- **THEN** the hosts say “today” and name that Topic once in the introduction

#### Scenario: A week includes four Topics

- **WHEN** a week’s distinct playable Finding counts are four, three, two and one
- **THEN** the intro names the first three Topics and says “this week”
- **AND** an hour’s intro uses “this hour”

### Requirement: A play press prepares reusable recordings

A first Play SHALL prepare the pair once for the requesting user, target, selected window and ordered clip list. Matching plays on other devices SHALL reuse the recordings. A changed list SHALL get a new pair. A public visitor’s recording SHALL use only that profile’s or Team’s visitor-visible list. Access SHALL be checked again before serving recordings or media.

#### Scenario: Two devices press Play together

- **WHEN** both devices open the same user’s window and clip list during generation
- **THEN** they join the same recording and receive the same pair, with one charge per paid call

#### Scenario: A private Topic leaves the list

- **WHEN** a user loses access to a Topic named in a cached intro
- **THEN** a later open excludes that Topic and cannot retrieve the old intro through its previous reference

#### Scenario: A visitor opens the same public Team after a member

- **WHEN** a member generates a team intro naming an invite Topic and a visitor opens that public Team afterward
- **THEN** the visitor’s clip list and bookends contain public Topics only and the member’s cached recording is inaccessible

### Requirement: Finish near ten minutes at a chapter boundary

The reel SHALL reserve time for both recordings and play the longest ordered prefix of whole clips that fits within 600 seconds. It SHALL always play the first eligible clip, even if that clip alone exceeds the allowance. Playback SHALL end at the outro.

#### Scenario: The next clip passes the cap

- **WHEN** bookends and two complete clips take 580 seconds and the third clip lasts 45 seconds
- **THEN** the outro follows the second clip and ends the reel

#### Scenario: A single chapter exceeds ten minutes

- **WHEN** the only playable chapter lasts eleven minutes
- **THEN** the whole chapter plays between the recordings and the reel ends without a continuation action
