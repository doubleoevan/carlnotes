# Spec Delta

## ADDED Requirements

### Requirement: A visit to the page about Inspections is counted

A press on the link under the name of a Skill, Open Source Releases or an Inspection SHALL send `visit_explainer_opened`
with the Topic's kind as `topicKind`, on web and mobile, and nothing else about the Topic. `visit_skill_action` SHALL
count Make a Skill as `make` only after the confirmation.

#### Scenario: A press on the link

- **WHEN** a visitor presses "How CarlNotes inspections work" under the name of a Skill
- **THEN** one `visit_explainer_opened` event is sent with `topicKind` `skill` and no Topic id

#### Scenario: A canceled Skill

- **WHEN** an admin presses Make a Skill and then Cancel
- **THEN** no event is sent

## MODIFIED Requirements

### Requirement: A Video dialog open names where it was opened

`visit_episode_video_dialog_opened` SHALL hold the Podcast Episode's id and one of nine `surface` values. A Brews News
row's Video button SHALL send `home-news` on the home and `profile-news` on a profile. The Topic roast's play button
SHALL send `topic-info`. A film card's play button SHALL send `home-videos` in the home's Featured films,
`newest-videos` in its New films this week, `profile-videos` in a Café's Featured Films, `team-videos` in a team
page's Featured Films, and `topic-videos` in a topic page's Coffee Break cinema. A podcast episode search result's Video
button SHALL send `search`.

#### Scenario: A news row's open names the news

- **WHEN** a user presses Video on a Brews News podcast episode row on a profile
- **THEN** one `visit_episode_video_dialog_opened` event is sent with `surface` `profile-news` and the Podcast
  Episode's id

#### Scenario: The Topic roast's open names the topic info

- **WHEN** a user presses the play button over the film's poster in the Topic roast
- **THEN** one `visit_episode_video_dialog_opened` event is sent with `surface` `topic-info`

### Requirement: A film card's open names its section

A film card's `visit_episode_video_dialog_opened` SHALL hold the `surface` of the section that holds the card:
`home-videos` in the home's Featured films, `newest-videos` in its New films this week, `profile-videos` in a Café's
Featured Films, `team-videos` in a team page's Featured Films, and `topic-videos` in a topic page's Coffee Break
cinema. No film card SHALL send the other four values: `home-news` and `profile-news` come from a Brews News row's
Video button on the home and on a profile, `topic-info` from the Topic roast's play button, and `search` from a search
result's Video button.

#### Scenario: A film card's open names its section

- **WHEN** a visitor presses a film card's play button in New films this week
- **THEN** one `visit_episode_video_dialog_opened` event is sent with `surface` `newest-videos` and the Podcast
  Episode's id

#### Scenario: A team page's card names the team's films

- **WHEN** a member presses a film card's play button in a team page's Featured Films
- **THEN** one `visit_episode_video_dialog_opened` event is sent with `surface` `team-videos`
