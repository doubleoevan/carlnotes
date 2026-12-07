# status-reads Specification

## Purpose
A page that waits on a film, a Topic Post Discussion, a Scan, or an Inspection polls a small status and never a whole page. This
capability states the status reads, what one costs, who may read one, and how the polls use them.

## Requirements

### Requirement: Each status read is served after /api/status/

The api SHALL serve four status reads after the one prefix `/api/status/`: a film's render status, a Topic Post
Discussion's recording status, a Scan's status, and an Inspection's status. Each SHALL return the status alone, with no
field of the page that shows it. An Inspection's read SHALL name the Topic and return the status of its latest
Inspection, `running`, `succeeded`, or `failed`, with the last stage that Inspection reached.

#### Scenario: A film's status holds no page field

- **WHEN** a client reads the status of a film that is rendering
- **THEN** the response holds the status, and no film url, poster, captions, or other field of the page

#### Scenario: A discussion's status holds no turn

- **WHEN** a client reads the status of a Topic Post Discussion that has published
- **THEN** the response holds the status and none of the transcript

#### Scenario: An Inspection's status holds its stage and no Inspection Finding

- **WHEN** a client reads the status of an Inspection that is in its finding pass
- **THEN** the response holds the status `running` and the stage `finding`, and no Inspection Finding

#### Scenario: An Inspection's status read names the Topic and returns its latest Inspection

- **GIVEN** a Topic whose first Inspection succeeded and whose second Inspection is in its finding pass
- **WHEN** a client reads the Topic's Inspection status
- **THEN** the response holds the second Inspection's status `running` and stage `finding`

#### Scenario: A succeeded Inspection's status holds the rendering stage while its topic video renders

- **WHEN** a client reads the status of an Inspection whose podcast episode has published and whose topic video is
  still rendering
- **THEN** the response holds the status `succeeded` and the stage `rendering`

#### Scenario: A failed Inspection's status holds the stage it reached

- **WHEN** a client reads the status of an Inspection that failed during its finding pass
- **THEN** the response holds the status `failed` and the stage `finding`

### Requirement: A status read is a key read that the status writes clear

Each status read SHALL load one row through the Redis read-through cache, kept for twice its poll's first interval: a
minute for a film, 30 seconds for a discussion, 6 seconds for a Scan, and 20 seconds for an Inspection. Every write of
that status SHALL delete its key, so the next read loads the new status. An Inspection's stage writes and the writes
that open or reap its row count too. A missing subject's empty result SHALL never be stored. If Redis is unreachable
each read SHALL load the row.

#### Scenario: A watched Scan costs one row read a lifetime

- **WHEN** 200 readers poll one Scan's status inside the key's lifetime
- **THEN** one read loads the Scan's row, and every other read is served from the key with no query

#### Scenario: A finished film shows on the next poll

- **WHEN** a film's ready write lands
- **THEN** its status key is deleted, and the next status read returns ready

#### Scenario: A lost delete ends inside one lifetime

- **WHEN** a status write's key delete fails
- **THEN** the old status is served until the key's lifetime ends, and the poll after it reads the new one

#### Scenario: A missing subject is never stored

- **WHEN** a status read names a subject that does not exist
- **THEN** the read loads nothing, stores no key, and the next read loads again

#### Scenario: Redis down reads the row

- **WHEN** Redis is unreachable and a page polls a status
- **THEN** the read loads the row and returns its status

#### Scenario: A watched Inspection costs one row read in 20 seconds

- **WHEN** 200 readers poll one public inspection Topic's Inspection status inside 20 seconds
- **THEN** one read loads the Inspection's row, and every other read is served from the key with no query

#### Scenario: A new stage shows on the next poll

- **WHEN** an Inspection's activity writes the stage `comparing`
- **THEN** its status key is deleted, and the next status read returns `comparing`

#### Scenario: A started Inspection shows on the next poll

- **GIVEN** a Topic whose status key holds its last Inspection as `succeeded`
- **WHEN** the api or the sweep writes the row of a new Inspection
- **THEN** the key is deleted, and the next status read returns `running`

### Requirement: A poll reads the status, and its page once the status leaves in progress

A page that waits on a film, a discussion, or a Scan SHALL poll that subject's status read. It SHALL read its page once
if the status leaves in progress, so the result shows with no reload, and a failed status SHALL stop the poll. A
failed status read SHALL read the page instead, as the poll did before the status read. A released app that polls a
whole page SHALL keep working on the routes it reads.

#### Scenario: A status in progress reads no page

- **WHEN** a status poll returns rendering, recording, or running
- **THEN** no page read is sent

#### Scenario: A landed film replaces the card

- **GIVEN** a podcast episode page that shows the filming card
- **WHEN** a status poll returns ready
- **THEN** the page reads its page once and shows the film player in the card's place, with no reload

#### Scenario: A reaped row stops the poll

- **WHEN** the sweep fails a film stuck rendering, and the next status poll returns failed
- **THEN** the page reads its page once, shows no filming card, and sends no further status read

### Requirement: A waiting reader's poll is as quick as it was

A status poll SHALL keep the interval its page poll had: 30 seconds for a film, 15 seconds for a discussion, and for a
Scan 3 seconds, then 10 seconds after half a minute, then 30 seconds after two minutes. A reader who may not scan the
Topic SHALL start the Scan's poll at 10 seconds. No reader who waits on a result they started SHALL get a slower poll.

#### Scenario: The owner sees a Scan finish within seconds

- **WHEN** a Topic's owner starts a Scan that finishes inside half a minute
- **THEN** their page polls its status every 3 seconds and reads the page once it finishes

#### Scenario: A visitor's Scan poll starts at ten seconds

- **WHEN** a visitor opens a public Topic whose Scan is running
- **THEN** their page polls the Scan's status every 10 seconds, then every 30 seconds after two minutes

### Requirement: A public subject's status is read without credentials

A status read of a subject on a public Topic SHALL be served to anyone. The web and the mobile app SHALL send it without
credentials, as they send a public Topic's counts, for every reader but the Topic's owner and editors. A status read of
any other subject SHALL pass the access check of the page that shows it, and a caller who fails it SHALL be answered as
for a subject that does not exist. An Inspection's status read SHALL follow these rules for its Topic.

#### Scenario: A watching user's poll reads no session

- **WHEN** a signed-in user who may not edit the Topic watches a public Topic's Scan
- **THEN** each status request carries no cookie, and no session is read for it

#### Scenario: The waiting reader reads with their session

- **WHEN** the Topic's owner or an editor polls a Scan's status
- **THEN** each request carries their session, so the edge never answers it

#### Scenario: A private Topic's status needs the page's access

- **WHEN** someone who may not open a private Topic requests its Scan's status
- **THEN** the response is the same as for a Scan that does not exist

#### Scenario: A public inspection Topic's Inspection status is served to anyone

- **WHEN** a visitor opens a public inspection Topic whose Inspection is running
- **THEN** the Inspection's status read is sent without credentials and returns the status and the stage

#### Scenario: A private inspection Topic's Inspection status needs the page's access

- **WHEN** someone who may not open a private inspection Topic requests its Inspection's status
- **THEN** the response is the same as for an Inspection that does not exist

### Requirement: A status read counts no view and no play

A status read SHALL count no view and no play, and a poll SHALL fetch no audio or film route.

#### Scenario: A film's status poll counts no play

- **WHEN** a page polls a rendering film's status for an hour
- **THEN** the podcast episode's play counts and its listener count do not change

### Requirement: A poll pauses while its page is hidden

Every poll for a result SHALL pause while its tab is hidden, the app is in the background, or the device is offline, and
SHALL read at once on return. The web's linked podcast episode poll and its topic image render poll SHALL pause the same
way and SHALL each stop at a time limit. The mobile app SHALL tell each film and discussion poll whether its screen is
the active one, and a poll on a covered screen SHALL stop.

#### Scenario: A hidden tab sends no status read

- **WHEN** a tab that shows a filming card is hidden for ten minutes
- **THEN** it sends no status read until it shows again, then reads at once

#### Scenario: A covered screen stops polling

- **WHEN** a user opens another screen over a podcast episode screen whose film is rendering
- **THEN** that screen's status poll stops until it is the active screen again

#### Scenario: The image render poll pauses

- **WHEN** an editor who started a topic image render hides the tab
- **THEN** the render's status is not read until the tab shows again

### Requirement: A topic page polls its Inspection's status while the Inspection is running

The topic page of an inspection Topic SHALL poll the Topic's Inspection status read while its latest Inspection's
status is `running`, on web and mobile, every 10 seconds for every reader. The poll SHALL keep that one interval until
the status leaves `running`. The page SHALL show the stage that each poll returns and SHALL read its page once when
the status leaves `running`, so the new podcast episode and its Inspection Findings show with no reload. A `failed`
status SHALL stop the poll.

#### Scenario: The first poll comes after 10 seconds

- **WHEN** the Topic's owner starts an Inspection from the topic page
- **THEN** the page sends its first status read 10 seconds later

#### Scenario: The interval stays at 10 seconds

- **GIVEN** a topic page that has shown one Inspection as `running` for an hour
- **WHEN** the page polls again
- **THEN** the status read is sent 10 seconds after the one before it, for the owner and for a visitor alike

#### Scenario: A running Inspection reads no page

- **WHEN** a status poll returns `running` with the stage `finding`
- **THEN** the page shows that stage, and no page read is sent

#### Scenario: A finished Inspection shows with no reload

- **GIVEN** a topic page that shows an Inspection at the stage `recording`
- **WHEN** a status poll returns `succeeded`
- **THEN** the page reads its page once and shows the new podcast episode and the Inspection Findings, with no reload

#### Scenario: A failed Inspection stops the poll

- **WHEN** a status poll returns `failed`
- **THEN** the page reads its page once, shows that the Inspection failed, and sends no further status read

### Requirement: The Inspection's poll stops once its podcast episode publishes

An Inspection is `succeeded` once its podcast episode publishes, while its stage is still `rendering`. The topic
page's poll of the Inspection's status SHALL stop at that status and SHALL NOT wait for the stage `done`. The topic
video's render SHALL be polled by a film's status read, as any topic video's is.

#### Scenario: A succeeded Inspection at its rendering stage stops the poll

- **GIVEN** a topic page that polls an Inspection at the stage `recording`
- **WHEN** a status poll returns `succeeded` with the stage `rendering`
- **THEN** the page reads its page once and sends no further read of the Inspection's status

#### Scenario: The topic video's render has its own poll

- **GIVEN** a topic page whose latest Inspection is `succeeded` and whose topic video is rendering
- **WHEN** the page waits for the topic video
- **THEN** it polls the film's status read at a film's interval and sends no read of the Inspection's status

### Requirement: A stage that an app does not know reads as a label

The stage in an Inspection's status read is an enum that a later change may extend. An app that reads a stage
it does not know SHALL show a generic label for it, SHALL NOT fail the read, and SHALL keep polling while the status
is `running`.

#### Scenario: A released app reads a later stage

- **GIVEN** an app released before a later change added a stage
- **WHEN** a status poll returns `running` with that stage
- **THEN** the page shows a generic label for the stage and polls again 10 seconds later
