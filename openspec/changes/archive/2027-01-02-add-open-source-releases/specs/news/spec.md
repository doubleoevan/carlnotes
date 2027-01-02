# Spec Delta

## MODIFIED Requirements

### Requirement: A person's own Topic Posts are in their own group

The own group SHALL hold the person's published Topic Posts on every Topic the reader may open, whether or not the
person owns, holds through a Team, or follows that Topic. The person SHALL open what their account may open, and as an
admin every Topic that runs Scans. The admin role SHALL open no Inspection. Anyone else SHALL read the person's posts on
public Topics alone. A later group SHALL leave those posts out.

#### Scenario: A post on a Topic outside the three groups shows

- **WHEN** a user publishes a Topic Post on a public Topic they neither own, hold through a Team, nor follow
- **THEN** the post's row is in the own group of that user's news, and in their profile's news for a visitor

#### Scenario: A post on a followed Topic shows once

- **WHEN** a user publishes a Topic Post on a Topic they follow
- **THEN** the post's row is in the own group and not again in the followed group

#### Scenario: A post on an Inspection that its author can't open

- **WHEN** an admin wrote a Topic Post on an Inspection that isn't public, and can't open that Inspection any more
- **THEN** the post's row is in no group of their news

### Requirement: An admin reads anyone's whole news

A signed-in admin SHALL read any person's news as the person reads it: all three groups, the followed group included,
but no private Topic of the person's whose Personal sources text is not converted, and no Inspection that isn't public.
An admin's read SHALL never be cached and SHALL show the admin's own listening progress. A read in the visitor audience
SHALL return what a visitor reads to any reader.

#### Scenario: An admin opens someone's Café

- **WHEN** an admin opens the profile of a person whose private Topic gained a Finding
- **THEN** the news holds the Finding's row

#### Scenario: A read in the visitor view

- **WHEN** an admin reads that person's news in the visitor view
- **THEN** the news leaves out the private Topic's row and starts at its first page

#### Scenario: An unconverted private Topic stays out of an admin's read

- **WHEN** an admin reads the news of a person whose private Topic still has Personal sources text to convert
- **THEN** the news leaves out that Topic's rows

#### Scenario: An Inspection stays out of an admin's read

- **WHEN** an admin reads the news of a person who owns or follows an Inspection that isn't public
- **THEN** the news leaves out its rows, and the person's own read holds them
