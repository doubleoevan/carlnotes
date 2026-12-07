# Spec Delta

## MODIFIED Requirements

### Requirement: The two hosts discuss a Topic Post in audio with no music

A Topic Post Discussion SHALL be one recording of the podcast's two speakers, `host` and `cohost`, in the podcast's
voices, summarizing and discussing one Topic Post. It SHALL hold the talk alone, with no theme, intro, or outro music.
Customer copy SHALL name it "Coffee Break Recap" in full wherever it shows, and never a shorter form.

#### Scenario: A discussion has no theme

- **WHEN** a Topic Post's discussion is recorded
- **THEN** its audio begins and ends with the hosts' talk, with no music mixed in

#### Scenario: The name is never shortened

- **WHEN** the discussion shows on the post's page, in the player, and in an MCP view
- **THEN** each reads "Coffee Break Recap"

### Requirement: The discussion plays in the shared player

The Topic Post page SHALL play the discussion in the player a Podcast Episode plays in, on the web, in the mobile app,
and in the topic post MCP view, from a play button at the card's right. The audio SHALL be served only to someone who
may open the Topic Post's Topic. A page with no discussion SHALL show a reader no card and no line in its place. It
SHALL show a user who may record one the card with no play button and "Not recorded yet.", and Regenerate while a
regeneration is left this month.

#### Scenario: An editor sees the card of a post with no discussion

- **WHEN** a Topic's owner and a follower each open a Topic Post that has no discussion
- **THEN** the owner sees the card with "Not recorded yet." and Regenerate, and the follower sees no card

#### Scenario: A private Topic's audio is gated

- **WHEN** a visitor requests the audio of a discussion on a private Topic's post
- **THEN** the response is the same as for audio that does not exist

#### Scenario: The play button ends the card's row

- **WHEN** a reader opens a Topic Post with a recording, on the web or in the mobile app
- **THEN** the card shows the name and its line at the left and the play button at the row's right, after Regenerate
  if it shows
- **AND** on a narrow screen Regenerate wraps under the name to the row's left, and the play button stays at the right
- **AND** with no Regenerate the play button stays beside the name at any width
