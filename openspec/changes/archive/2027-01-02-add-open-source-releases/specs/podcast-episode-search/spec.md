# Spec Delta

## MODIFIED Requirements

### Requirement: The episode search applies the episode view rules

The episode search SHALL list only published Podcast Episodes. A visitor SHALL find only the Podcast Episodes of public
shown Topics. A user SHALL also find the Podcast Episodes of the Topics they own, of their teams' Topics, and of an
invite Topic they subscribe to, an invite Topic's only those published after their subscription activated. An admin
SHALL find every published Podcast Episode of a Topic that runs Scans, and an Inspection's only as any other user does.
A recording, failed, or removed Podcast Episode SHALL never be listed.

A public inspection Topic holds no Findings. It is shown once it has a published Podcast Episode, as the
topic-publishing capability states, and a visitor SHALL then find its published Podcast Episodes.

#### Scenario: A visitor never finds a private or invite topic's episode

- **GIVEN** published Podcast Episodes titled "agents" on a private Topic, an invite Topic, a public Topic that is not
  an inspection Topic and has fewer than three Findings, and a public shown Topic
- **WHEN** a visitor searches "agents"
- **THEN** only the public shown Topic's Podcast Episode is listed

#### Scenario: A subscriber finds an invite topic's later episodes alone

- **GIVEN** an invite Topic with one published Podcast Episode before a user's subscription activated and one after
- **WHEN** the user searches a word in both titles
- **THEN** only the later Podcast Episode is listed

#### Scenario: A visitor finds a public inspection Topic's Podcast Episode

- **GIVEN** a public inspection Topic that holds no Findings and has a published Podcast Episode titled "agents"
- **WHEN** a visitor searches "agents"
- **THEN** that Podcast Episode is listed

#### Scenario: An admin finds no Podcast Episode of another person's Inspection

- **GIVEN** a published Podcast Episode titled "agents" on an Inspection that isn't public, and an admin who has no role
  on it and no invite to it
- **WHEN** that admin searches "agents"
- **THEN** the Podcast Episode is not listed
