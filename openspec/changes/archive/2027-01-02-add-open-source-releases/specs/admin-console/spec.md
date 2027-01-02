# Spec Delta

## MODIFIED Requirements

### Requirement: A user's topic count opens their topics

The topic count in each row SHALL open that user's owned Topics beneath it, in the same table the Activity page renders
for a user's own Topics, so the console answers "what is this person actually running" without a second screen to build
or maintain. The count SHALL carry a marker showing whether the row is open, and a user with no Topics SHALL not be
openable.

The Topics SHALL be read when the row is first opened rather than with the console, since a console listing every user
would otherwise load every user's Topics to show none of them.

They SHALL be read through the same loader the owner's own Activity page uses, so an admin sees what that user sees and
there is no second query to drift from the first. The one difference SHALL be an Inspection that the admin can't open:
its row SHALL leave out the latest podcast episode.

The email preference SHALL render read-only. It is the owner's to receive, and an admin turning it off for them is not
an admin's call.

A Topic that is not public SHALL warn before it is opened, naming the visibility its owner chose. The link SHALL still
work — an admin may open any Topic that runs Scans — but a private Topic should say so rather than read like any other
row. The admin role SHALL open no Inspection.

#### Scenario: A count opens the user's topics

- **WHEN** an admin activates a user's topic count
- **THEN** that user's Topics render beneath the row with their brews, followers, dates, visibility, and cost, and the
  marker shows the row is open

#### Scenario: A user with no topics cannot be opened

- **WHEN** a user's topic count is zero
- **THEN** the count is not activatable

#### Scenario: The email preference is read-only

- **WHEN** an admin views another user's Topics in the console
- **THEN** each Topic's email preference is visible and cannot be changed

#### Scenario: A private topic warns before it opens

- **WHEN** an admin points at a Topic whose visibility is private or invite
- **THEN** the link says so, and it still opens

#### Scenario: Topics load on demand

- **WHEN** the console first renders
- **THEN** no user's Topics have been read, and the first read happens when a count is opened

#### Scenario: The row of a closed Inspection

- **WHEN** an admin opens the Topics or the Activity of a person who owns an Inspection that the admin can't open
- **THEN** its row shows the name, dates, visibility and cost, and no podcast episode
