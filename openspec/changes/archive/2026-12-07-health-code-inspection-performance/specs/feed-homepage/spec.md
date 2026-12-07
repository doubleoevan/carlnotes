# Spec Delta

## MODIFIED Requirements

### Requirement: The search bar finds topics by name on the server

The search bar's topic matches SHALL come from `GET /api/topics/search?q=`, requested with the same debounce and the
same two-character minimum as the user and team searches, limited to five matches ordered by the shortest name first.
The route SHALL apply the `topic:view` rules in SQL, so a Topic the user has a role on, a public Topic with at least the
minimum shown findings, a public inspection Topic with a published Podcast Episode, the user's own public Topic at any
size, and an invite Topic the user is invited to or subscribed to match, and a private Topic the user has no role on
never does. A visitor SHALL match public Topics with at least the minimum shown findings and public inspection Topics
with a published Podcast Episode alone. An inspection Topic never holds a Finding, so the published Podcast Episode
SHALL take the minimum's place for it, as the `topic-publishing` capability states. The rules SHALL apply before the
limit, so the five matches are the first five the user may see. Finding matches SHALL keep coming from the loaded home
feed.

#### Scenario: A public topic off the home feed is found

- **WHEN** a visitor types the name of a public Topic that is neither featured nor popular
- **THEN** the Topic is in the matches

#### Scenario: A private topic never appears

- **WHEN** a user types the exact name of a private Topic they have no role on
- **THEN** the Topic is not in the matches

#### Scenario: An invite topic appears only for its invitees

- **WHEN** two users type the name of an invite Topic, one invited to it and one not
- **THEN** the invited user sees the Topic and the other does not

#### Scenario: A small public topic appears for its owner alone

- **WHEN** a public Topic has fewer than the minimum shown findings and its owner and a visitor each type its name
- **THEN** the owner sees the Topic and the visitor does not

#### Scenario: The rules apply before the limit

- **WHEN** six private Topics and one public Topic share a name prefix a visitor types
- **THEN** the public Topic is in the matches

#### Scenario: A public inspection Topic is found once its Podcast Episode has published

- **GIVEN** a public inspection Topic that holds no Findings and has a published Podcast Episode
- **WHEN** a visitor types the Topic's name
- **THEN** the Topic is in the matches

#### Scenario: A public inspection Topic with no Podcast Episode appears for its owner alone

- **GIVEN** a public inspection Topic whose first Inspection's Podcast Episode has not published
- **WHEN** its owner and a visitor each type its name
- **THEN** the owner sees the Topic and the visitor does not
