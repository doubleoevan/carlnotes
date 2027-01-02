# Spec Delta

## ADDED Requirements

### Requirement: Skills and Open Source Releases carry one link Topic Post of the app

Each Skill and Open Source Releases SHALL carry at most one link Topic Post that the app itself publishes, to CarlNotes'
own Topic Post about Inspections and in the name of the Topic's owner. It SHALL have the card, the page, the image and
the summary of any link Topic Post. It SHALL send no email and no notification. A failure SHALL never block the Topic,
and the next Scan SHALL try again.

#### Scenario: Every way a Topic starts

- **WHEN** a Skill is made from a Finding, a Skill is made with the form, and Open Source Releases is made
- **THEN** each carries the link Topic Post once, and nobody gets an email or a notification about it

#### Scenario: A Skill from before this change

- **WHEN** the first Scan of an existing Skill starts after the release
- **THEN** the Skill carries the link Topic Post once, also after ten more Scans

#### Scenario: Publishing fails

- **WHEN** the original can't be read or the safety check does not answer
- **THEN** the Scan goes on without the link Topic Post and the next Scan tries again

### Requirement: The address decides whether the app publishes

One constant SHALL hold the address of the Topic Post about Inspections, and nothing until that Topic Post is public.
While it holds no published Topic Post of CarlNotes, the app SHALL publish nothing. When the address changes, the app
SHALL update the link Topic Post that it published and SHALL never add a second one.

#### Scenario: The Topic Post is not public yet

- **WHEN** the constant holds no address and Skills are made and scanned
- **THEN** no link Topic Post of the app exists

#### Scenario: The address changes

- **WHEN** the address changes to another published Topic Post
- **THEN** the next Scan of each Topic updates the link, title, image and summary of the same link Topic Post

#### Scenario: The original is not published

- **WHEN** the address names a Topic Post that is a draft, deleted or on a private Topic
- **THEN** the app publishes nothing and changes nothing

### Requirement: A deleted link Topic Post of the app stays deleted

The Topic SHALL store which link Topic Post the app published on it, and that mark SHALL survive the deletion. No code
SHALL find that link Topic Post by its address or its title.

#### Scenario: An admin deletes it

- **WHEN** an admin deletes the explainer Topic Post, ten Scans run and the address changes
- **THEN** the Topic carries none

#### Scenario: A person links the same article

- **WHEN** a person publishes a link Topic Post of their own to the same address
- **THEN** the app neither updates it nor counts it as its own

### Requirement: The explainer Topic Post shows only on its Topic

The explainer Topic Post SHALL show on its Topic's page and at its own address. The home page, the news, search,
profiles and Team pages SHALL leave it out, because every Skill carries the same article.

#### Scenario: Many Skills carry it

- **GIVEN** 30 public Skills of one owner that each carry the explainer Topic Post
- **WHEN** a visitor opens the home page, the news, a search, the owner's profile or the Team page
- **THEN** none of the 30 shows there, and each shows on its own Skill's page
