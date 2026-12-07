# Spec Delta

## ADDED Requirements

### Requirement: A visitor's shared copy of an inspection podcast episode's page holds nothing member-only

A visitor's read of a public inspection Topic's podcast episode page SHALL be the page's 30-second copy that every
visitor shares. That copy SHALL hold no permission to read a Fix Prompt, no permission to update an Inspection Finding,
and no Fix Prompt. The html that the server renders from it SHALL show no Fix Prompt button and no control that needs
one of those permissions.

#### Scenario: A visitor's html has no button

- **WHEN** a visitor opens a public inspection Topic's podcast episode page
- **THEN** the html holds the chapters' table and the whole transcript, and no Fix Prompt button

#### Scenario: A member's permission never reaches the shared copy

- **GIVEN** a user who passes `fixPrompt:read` on a public inspection Topic and has just read its podcast episode page
- **WHEN** a visitor reads the same page inside the copy's 30 seconds
- **THEN** the visitor's read holds neither permission and no Fix Prompt

### Requirement: The podcast episode page read tells a user what they may do with an inspection

The page read of an inspection podcast episode SHALL include two optional fields in the read that is built for a
signed-in user, and never in the copy that every visitor shares: whether the user may read a Fix Prompt, by
`fixPrompt:read`, and whether the user may update the Topic's Inspection Findings, by `inspectionFinding:update`. The
page's released route SHALL stay as it is.

#### Scenario: A user who passes both may do both

- **GIVEN** a user who passes `fixPrompt:read` and `inspectionFinding:update` on an inspection Topic
- **WHEN** the user reads one of its podcast episode pages
- **THEN** the read says the user may read a Fix Prompt and may update Inspection Findings

#### Scenario: A user who passes neither may do neither

- **GIVEN** a signed-in user who may view a public inspection Topic and passes neither on it
- **WHEN** the user reads one of its podcast episode pages
- **THEN** both fields are false

#### Scenario: A user whose Topic's owner left the Enterprise plan

- **GIVEN** a user who passes `fixPrompt:read` and `inspectionFinding:update` on an inspection Topic whose owner left
  the Enterprise plan
- **WHEN** the user reads one of its podcast episode pages
- **THEN** the read says the user may read a Fix Prompt and may update Inspection Findings

#### Scenario: A visitor's read has none of the fields

- **WHEN** a visitor reads a public inspection Topic's podcast episode page
- **THEN** the read is the shared copy, and it holds neither field

### Requirement: No read of an inspection podcast episode's page holds a Fix Prompt

No read of an inspection podcast episode's page SHALL hold a Fix Prompt, in the copy that every visitor shares or in
the read that is built for a signed-in user. The Fix Prompt read alone SHALL return one, as the fix-prompts capability
states, and building a page read SHALL send no request to GitHub.

#### Scenario: A page read with twelve actionable chapters asks GitHub nothing

- **GIVEN** an inspection podcast episode with twelve actionable chapters
- **WHEN** a user who passes `fixPrompt:read` reads its page
- **THEN** the read holds the two permission fields and which chapters are actionable, and no Fix Prompt
- **AND** building the read sends no request to GitHub

### Requirement: The podcast episode page read says which chapters are actionable as of the read

The page read of an inspection podcast episode SHALL say which finding chapters are actionable from each Inspection
Finding's status when the read is built, never from its status when the Podcast Episode published. Which statuses
make a chapter actionable is the inspection-podcast-episodes capability's rule. A change of an Inspection Finding's
status SHALL clear the Topic's shared page copies, so the next visitor's read is built from the new status.

#### Scenario: A finding marked fixed is no longer actionable at the next read

- **GIVEN** a finding chapter whose Inspection Finding was `open` when the Podcast Episode published
- **WHEN** a user who passes `inspectionFinding:update` marks the finding fixed and reads the page again
- **THEN** the user's read says that the chapter is not actionable

#### Scenario: A finding that a later Inspection reopened is actionable again

- **GIVEN** a finding chapter of an earlier podcast episode whose Inspection Finding a later Inspection set to
  `reopened`
- **WHEN** the earlier podcast episode's page is read
- **THEN** the read says that the chapter is actionable

#### Scenario: A visitor's shared copy does not outlast a status change

- **GIVEN** a visitor's shared copy of a public inspection Topic's podcast episode page that says a finding chapter is
  actionable
- **WHEN** a user who passes `inspectionFinding:update` marks that chapter's finding fixed, and a visitor reads the page
  five seconds later
- **THEN** the Topic's shared page copies were cleared at the change, and the visitor's read says that the chapter is
  not actionable, with no wait for the copy's 30 seconds

### Requirement: An inspection podcast episode's page shows its repository line under the description

The page of an inspection podcast episode SHALL show, under its description, the repository line the Topic's header
shows: GitHub's icon, the repository's `owner/name`, and the short commit SHA of the podcast episode's own Inspection,
each linked to GitHub. It SHALL show no Inspection's stage. The page read SHALL hold the line in its `topic`, and both
apps SHALL show it.

#### Scenario: A podcast episode keeps its own commit

- **GIVEN** an inspection podcast episode recorded at commit `08dcada` and a later Inspection at `60d5ef1`
- **WHEN** a visitor opens the podcast episode's page
- **THEN** the line under its description reads `owner/name` at `08dcada`, while the Topic's header reads `60d5ef1`

#### Scenario: A Scan's podcast episode has no line

- **WHEN** a user opens the page of a Scan's podcast episode
- **THEN** no repository line shows, and the page read holds none

#### Scenario: The app matches the web

- **WHEN** the same inspection podcast episode is opened in the mobile app
- **THEN** the same line shows under its description, above the byline

### Requirement: A chapter row's pills wrap whole under a narrow source line

On a Podcast Episode's chapter rows, on its page and in its player card, in both apps, the chapter's pills SHALL follow
its source line. If the line is too narrow for them, they SHALL wrap whole onto the next line, aligned left. A pill
SHALL never shrink or break inside.

#### Scenario: A long file path pushes the pill to the next line

- **GIVEN** an inspection podcast episode's chapter whose source line reads `src/orders/list.ts, lines 40 to 52`
- **WHEN** a listener opens its chapter rows on a phone, on the web or in the app
- **THEN** the chapter's pill sits whole at the left of the next line under the source line, at its full width

#### Scenario: A wide row keeps the pill on the source line

- **WHEN** the same row is wide enough for the source line and the pill
- **THEN** the pill follows the source line on the same line

## MODIFIED Requirements

### Requirement: Each Podcast Episode of a public Topic has its own server-rendered page

Each published Podcast Episode of a public Topic SHALL have a page at a path after the Topic's slugged url,
`/episodes/<season>/<number>`, rendered on the server like the other public pages. The page SHALL show the Podcast
Episode's title as its heading with the Podcast Episode's cover beside it, the Topic's byline under the Podcast
Episode's description on a phone, a player for the Podcast Episode, a table of the chapters under the heading "Episode
chapters", and the full transcript as readable text under the heading "Episode transcript". The byline SHALL credit the
Topic's team to anyone who can open the team's page, and the Topic's owner otherwise. The chapters' section SHALL
collapse and expand on a press of its heading, SHALL be open when the page loads, and SHALL stay open in a browser
without JavaScript. On a narrow screen the page SHALL hide the cover, and SHALL hide the chapters' section if JavaScript
runs, and its html SHALL still include both. A browser without JavaScript SHALL show the chapters' section at every
width, with every chapter's row and no pagination. The table SHALL show each chapter's play button, title, start time,
length, and Topic Finding, a last row with the totals, and the pagination that the app's other tables use. A chapter's
play button SHALL play the Podcast Episode from that chapter, SHALL pause it while that chapter plays, and SHALL be in
the primary color on the chapter that the player is at. For a chapter of a Podcast Episode of a Scan, the Topic Finding
column SHALL show the chapter's Finding by its title and its source's favicon, host, and age. The title SHALL be a link
to the Finding's source, marked as user content, which a browser without JavaScript opens in a new tab. In a browser
with JavaScript a press on the row or on the title SHALL open the Finding's note, the same note that the topic page
opens. A chapter whose Finding a later Scan filtered out SHALL show its source's favicon and host as a link, and its row
SHALL open no note. A chapter of an inspection podcast episode has no Finding. Its Topic Finding column SHALL show the
link that the inspection-podcast-episodes capability gives the chapter, and its row SHALL open no note. The totals row
of an inspection podcast episode SHALL count its chapters, their total length, and the Inspection Findings that its
finding chapters narrate, where the row of a Podcast Episode of a Scan counts sources. The transcript SHALL start each
chapter with a dashed rule that holds the chapter's title. An inspection podcast episode's transcript blocks, their
links, and their Fix Prompt buttons SHALL follow the inspection-podcast-episodes capability. The server's html SHALL
include the whole transcript, and a browser with JavaScript SHALL collapse it behind a control reading "read more".
Expanded, the transcript SHALL scroll within a limited height, and the control SHALL read "read less". While the Podcast
Episode is not loaded in the player, the player's details line SHALL say that Carl and Vienna are AI hosts, and once it
is loaded the line SHALL show the player's chapter instead. A request under a stale slug SHALL redirect to the current
one, as the topic page does.

#### Scenario: A narrow screen hides the cover and the chapters

- **WHEN** a visitor opens the page on a narrow screen in a browser with JavaScript
- **THEN** the cover and the "Episode chapters" section do not show, and the page's html still includes them

#### Scenario: A narrow screen with no JavaScript shows the chapters' table

- **GIVEN** a Podcast Episode with twelve chapters
- **WHEN** a visitor opens the page on a narrow screen in a browser without JavaScript
- **THEN** the "Episode chapters" section shows its table with all twelve rows, each Topic Finding a link to its source,
  and no pagination

#### Scenario: A podcast episode page renders for a crawler

- **WHEN** a crawler requests a public Topic's `/episodes/2026/14`
- **THEN** the response's html includes the Podcast Episode's title as the heading, its chapters, and its transcript,
  without running any JavaScript

#### Scenario: A chapter shows its Finding

- **WHEN** the table lists a chapter of a Podcast Episode of a Scan whose Finding the Topic still has
- **THEN** the chapter's row shows its start time, its length, and the Finding's title, favicon, host, and age, and the
  title links to the Finding's source, marked as user content

#### Scenario: A chapter's button plays the Podcast Episode from the chapter

- **GIVEN** a Podcast Episode that is not playing
- **WHEN** a listener presses the play button of the third chapter's row
- **THEN** the Podcast Episode plays from the third chapter, that button shows pause in the primary color, and no note
  opens

#### Scenario: The chapters stay open without JavaScript

- **WHEN** a visitor whose browser runs no script opens the page
- **THEN** the "Episode chapters" section shows its table, and pressing its heading does not close it

#### Scenario: A row opens the Finding's note

- **GIVEN** a browser with JavaScript
- **WHEN** a visitor presses a chapter's row of a Podcast Episode of a Scan
- **THEN** the Finding's note opens with its link, its link preview, and Carl's notes, and the page does not change

#### Scenario: A filtered-out Finding leaves its source

- **WHEN** the table lists a chapter whose Finding a later Scan filtered out
- **THEN** the chapter's row shows its source's favicon and host as a link, and pressing the row opens no note

#### Scenario: The table totals its chapters

- **WHEN** the page shows a Podcast Episode with twelve chapters from five hosts
- **THEN** the table's last row reads "12 chapters", the chapters' total length, and "5 sources"

#### Scenario: The transcript is whole without JavaScript

- **WHEN** a visitor whose browser runs no script opens the page
- **THEN** the whole transcript shows, with no control to expand it

#### Scenario: The transcript collapses with JavaScript

- **WHEN** a visitor whose browser runs JavaScript opens the page
- **THEN** the transcript shows its first lines and a control reading "read more", and pressing it shows the rest in a
  box that scrolls

#### Scenario: A stale slug redirects

- **WHEN** a client requests a podcast episode page at a path after the Topic's old slug
- **THEN** it is redirected permanently to the same podcast episode at a path after the current slug

#### Scenario: A removed Podcast Episode's page is missing

- **WHEN** a client requests the page of a Podcast Episode that its Topic's owner removed
- **THEN** the response is not found, and the sitemap no longer lists the page once its cached copy ends

#### Scenario: An unknown number is missing

- **WHEN** a client requests a podcast episode number that the season does not have
- **THEN** the response is not found

#### Scenario: A row of an inspection podcast episode opens no note

- **GIVEN** a browser with JavaScript
- **WHEN** a user presses a chapter's row of an inspection podcast episode
- **THEN** no note opens, and its Topic Finding column shows the chapter's link in place of a Finding

#### Scenario: The table of an inspection podcast episode totals its findings

- **WHEN** the page shows an inspection podcast episode with eight chapters, six of them finding chapters
- **THEN** the table's last row reads "8 chapters", the chapters' total length, and "6 findings"

### Requirement: Mobile chapter ratings keep the web's targets and permissions

Chapter ratings SHALL use the same eligibility, rating target, selected state, and failure rollback as the web. An
available Finding SHALL open the existing Finding reader and its rating controls. For an eligible chapter whose Finding
was filtered out, an accessible chapter action SHALL offer its episode-chapter rating without inventing a Finding.
People without rating permission SHALL see no actionable rating control. A chapter of an inspection podcast episode
has no Finding identifier and is never eligible, as the inspection-podcast-episodes capability states.

#### Scenario: A chapter still has its Finding

- **WHEN** an eligible listener opens the chapter's Finding and rates it
- **THEN** the existing Finding rating flow updates the same target as web and restores the previous state if the write
  fails

#### Scenario: A filtered-out Finding still permits a chapter rating

- **WHEN** an eligible listener opens the rating action for a chapter whose Finding identifier is absent
- **THEN** the app offers the web's chapter rating choices and submits an episode-chapter rating
- **AND** a rejected write restores the previous rating and shows the error
