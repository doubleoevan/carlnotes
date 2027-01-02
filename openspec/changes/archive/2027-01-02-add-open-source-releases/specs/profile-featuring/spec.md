# Spec Delta

## MODIFIED Requirements

### Requirement: The profile page shows Signature posts after Signature podcasts

The profile page SHALL show a collapsible "Signature posts" section directly below Signature podcasts, on the web and in
the mobile app: the person's featured Topic Posts in order, then every other published Topic Post of theirs, newest
first, six cards a page, counted whole in its title. The person SHALL see every post but those on an Inspection that
they can't open, and anyone else the posts of public Topics alone. A section with no card SHALL be absent, and the page
SHALL show no other Topic Post section.

#### Scenario: Nothing featured lists every post newest first

- **WHEN** a person with three published Topic Posts on one public Topic and one on another, and nothing featured, is
  viewed
- **THEN** Signature posts holds four cards, newest first, and its title counts four posts

#### Scenario: A featured post leads and the rest follow

- **WHEN** a person features the oldest of their three Topic Posts on one public Topic
- **THEN** Signature posts leads with the featured post, then shows the other two, the newer first

#### Scenario: A visitor sees public Topics' posts only

- **WHEN** a person published one Topic Post on a public Topic and one on a private Topic, and a visitor opens their
  profile
- **THEN** the section holds the public Topic's card alone and counts one post, and the person's own view counts two

#### Scenario: A person with no post shows no section

- **WHEN** a person has published no Topic Post that the reader may read
- **THEN** the profile page shows no Signature posts section

#### Scenario: A post on a closed Inspection

- **WHEN** a person wrote a Topic Post on an Inspection that isn't public, and can't open that Inspection any more
- **THEN** their own view of the section leaves the post out and doesn't count it
