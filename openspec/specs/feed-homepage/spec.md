# feed-homepage Specification

## Purpose
TBD - created by archiving change add-feed-homepage. Update Purpose after archive.

## Requirements

### Requirement: The homepage renders the Feed from the committed design export
The Topics page at `/topics` SHALL implement the committed design export at `apps/docs/design/homepage.html`: the dark
hero band with Carl's headline, the overlapping search field (visual for now), and the collapsible Topic sections **Your
topics**, **Popular topics**, and **Staff pick topics**. Display type SHALL use Architects Daughter and body type SHALL use Karla. The
export is the source of truth for layout and interaction; the shipped theming and ambient background have since evolved
past it. The home route `/` renders the home page instead, which the `home-page` capability describes.

#### Scenario: Homepage shows the hero and topic sections
- **WHEN** the Topics page loads against the seeded dev data
- **THEN** it renders the hero band with the headline and the Your topics / Popular topics / Staff pick topics sections, each
  collapsible

### Requirement: A Topic shows its identity, tags, new count, and info popover
Each Topic SHALL show its title in the display font and its tag pills, keeping the Topic's prompt distinct from its title, plus a "N new" count. A click/tap ⓘ popover SHALL show Title, Carl's Prompt, Attachments, Additional sources, and Schedule (frequency, last scan, created date). Attachment download SHALL be offered only on the user's own Topics.

#### Scenario: Topic info popover opens with details
- **WHEN** the user activates a Topic's ⓘ control
- **THEN** a popover shows the Topic's prompt, attachments, sources, and schedule, with attachment downloads present only for the user's own Topics

### Requirement: A Resource's rating persists through the Feed API
Each Resource's ⓘ popover SHALL offer thumbs up/down that write the underlying Finding's rating through the Feed API, and that rating SHALL survive a reload.

#### Scenario: A rating persists across reload
- **WHEN** the user rates a Resource from its ⓘ popover and reloads the homepage
- **THEN** the rating is still shown, read back from the Feed API

### Requirement: The homepage is a per-user inbox with read items muted
The homepage SHALL present the Feed as a per-user inbox: by default it SHALL show every Finding with read (consumed) rows visually muted and unread rows emphasized, and each Topic's "N new" count SHALL be its number of unread Findings. An **All / Unread** toggle SHALL switch between the full inbox and unread-only. The Resource ⓘ popover SHALL offer a mark-read/unread control; opening a Resource SHALL mark it read, and marking unread SHALL restore its emphasis. Read state SHALL persist per user through the Feed API.

#### Scenario: Opening a resource marks it read and mutes its row
- **WHEN** the user opens a Resource
- **THEN** its Finding is marked read for that user and its row is shown muted in the inbox

#### Scenario: The Unread view narrows to unread findings
- **WHEN** the user selects Unread
- **THEN** only unread Findings show, and selecting All returns to the full inbox with read rows muted

#### Scenario: N new counts unread findings
- **WHEN** a Topic has unread Findings
- **THEN** its "N new" count equals the number of unread Findings

### Requirement: The homepage themes, animates, and adapts responsively
The homepage SHALL support the Latte (light) and Dark-roast (dark) palettes toggled by the ☀/☾ control, SHALL adapt between the wide and narrow layouts — collapsing the theme and sign-in controls into a menu on narrow — and SHALL play its entrance motion at most once per Topic per visit. An ambient animated background SHALL sit behind the feed, and a loading skeleton mirroring the feed's section/topic/row shape SHALL show while the Feed loads. A Refresh control SHALL re-fetch the Feed and replay the entrance motion. All motion SHALL honor prefers-reduced-motion.

#### Scenario: Theme toggle switches palettes
- **WHEN** the user activates the theme control
- **THEN** the homepage switches between the Latte and Dark-roast palettes

#### Scenario: Narrow layout collapses the header controls
- **WHEN** the viewport is at the narrow layout
- **THEN** the theme and sign-in controls collapse into a menu

#### Scenario: The loading state shows a skeleton
- **WHEN** the Feed has not yet loaded
- **THEN** a skeleton mirroring the feed's section, topic, and row shape shows in its place

#### Scenario: Reduced motion is honored
- **WHEN** the user has prefers-reduced-motion set
- **THEN** the entrance motion and the ambient background animation do not play

### Requirement: The homepage offers topic creation beside Refresh
The homepage's control row SHALL show an Add Topic primary button beside Refresh, opening the shared topic modal in create mode. Under the button, a remaining line ("N left", the topic limit is on held topics, never per day) SHALL link to the pricing page with an "Upgrade for more" tooltip, hydrate in once the feed payload lands (with a same-height placeholder while loading), and the button SHALL be disabled while loading and at zero remaining. A successful create, from the modal or from Carl in the new-topic chat, SHALL refresh the feed and navigate to the new topic's page. A signed-in user who owns no Topic and follows none SHALL also find the chat panel open on the new-topic chat when they land.

#### Scenario: Creating a topic lands on its page
- **WHEN** the user saves the Add Topic modal within the limit, or says yes to Carl in the new-topic chat
- **THEN** the topic is created and the app navigates to its detail page

#### Scenario: A reached topic cap disables the button
- **WHEN** the user holds as many topics as their limit allows
- **THEN** the remaining line shows "0 left" and Add Topic is disabled

#### Scenario: A first visit opens Carl
- **WHEN** a signed-in user who owns no Topic and follows none lands on the homepage
- **THEN** the chat panel is open on the new-topic chat beside the empty feed

### Requirement: The homepage filters topics by tag
Below the control row and above the sections, the homepage SHALL show a tag filter built on the shared tag picker without tag creation: a "Tags:" text label leading the selected tag pills — solid like the topic tag pills — and a "+" opening the search picker over the feed's known tags. Far right in the same row, a Tag Filters button styled like the search bar's Filters control (same icon) SHALL open a menu of match modes — Any Match (default), All Match, Exclude Tags, and Off, the active one checked: with tags selected, sections narrow to topics carrying at least one, every one, or none of them respectively, while Off ignores the tag filter and shows every topic without clearing the selected pills; with no tags selected, all topics show regardless of mode. A filter or mode change SHALL replay the sections' entrance motion, like the other view filters.

#### Scenario: Selecting a tag narrows the sections
- **WHEN** the user selects a tag from the picker under the Any mode
- **THEN** every section shows only topics carrying that tag, and clearing the pills restores the full feed

#### Scenario: The match mode changes what the tags mean
- **WHEN** the user selects two tags and switches the mode to All, then to Exclude Tags
- **THEN** sections first narrow to topics carrying both tags, then to topics carrying neither

#### Scenario: Off ignores the tag filter
- **WHEN** the user has tags selected and switches the mode to Off
- **THEN** every topic shows again while the selected pills stay in place

#### Scenario: The homepage picker cannot create tags
- **WHEN** the user types text matching no known tag in the homepage picker
- **THEN** no Create row is offered

### Requirement: The feed bar offers three sort modes

The feed bar SHALL offer a "Sort"-labelled menu with three modes: relevant (the default, by relevance score), newest (by
resource recency), and trending (by views, every open of a Finding). Sorting SHALL be pure read-side ranking over the
delivered Topics and Findings, and the chosen mode SHALL be a UI concern, never persisted.

Relevant sort SHALL settle equal scores by resource recency, and any remaining tie by a stable per-Finding key, so the
ordering is total. Relevance scores bunch at the top of the scale and most of a first page ties outright, which leaves
the tiebreak — not the score — deciding what a reader actually sees first. An ordering that instead falls through to the
order rows arrived in is not reproducible: the homepage and the topic page build a topic's list from separately queried
rows, so the same Findings under the same sort would present in two different orders.

Trending SHALL order Findings by their view count, then by resource recency, then by the stable per-Finding key, with
bookmarked Findings pinned above the rest in each mode. Trending SHALL order the Topics in the Yours, Subscribed, and
Popular sections by their viewer count, then their follower count, then the time of their newest Finding or, with none,
their creation time, then by Topic id. The Featured section SHALL keep its hand-set order under every mode, and relevant
and newest SHALL keep every section's Topic order as it is delivered.

#### Scenario: Newest reorders by recency
- **WHEN** the user switches the sort to newest
- **THEN** Findings order by resource recency without any new data being fetched

#### Scenario: Trending falls back to newest without a signal
- **WHEN** the user switches to trending on a feed where several Findings share a view count, including Findings
  nobody opened
- **THEN** each group with the same view count orders newest first, behind every Finding with more views

#### Scenario: Equally relevant Findings order by recency
- **WHEN** several Findings share the same relevance score
- **THEN** they order among themselves newest first, instead of in the order they were delivered

#### Scenario: One topic sorts identically wherever it is rendered
- **WHEN** the same Findings are sorted by relevance on the homepage and on the topic page
- **THEN** the Findings common to both appear in the same relative order on each

#### Scenario: A bookmarked Finding stays pinned under trending
- **WHEN** the user switches to trending and a bookmarked Finding has fewer views than an unbookmarked one
- **THEN** the bookmarked Finding still shows above it, in the pinned group

#### Scenario: Trending orders Topics by viewers
- **WHEN** the user switches to trending and the Popular section holds Topics with different viewer counts
- **THEN** the Topic with the most viewers shows first, without any new data being fetched

#### Scenario: A tie on viewers falls to followers, then to recency
- **WHEN** two Topics in one section have the same viewer count, and two others the same viewer and follower counts
- **THEN** the first pair orders by follower count, and the second by the time of their newest Finding

#### Scenario: Featured keeps its order
- **WHEN** the user switches to trending
- **THEN** the Featured section keeps the order an admin set

### Requirement: The view filter lives in the search bar's Filters menu
The search bar's Filters menu SHALL offer the All, Unread, and Bookmarked views as a radio group above a divider, with the resource-kind checks below it. One view is active at a time. Bookmarked shows only the requesting user's bookmarked Findings and SHALL render only for a signed-in user; All and Unread keep their existing behavior.

#### Scenario: The menu cycles all three views
- **WHEN** the user moves the view radio through All, Unread, and Bookmarked
- **THEN** each view renders and the sort menu keeps working in every one

#### Scenario: A visitor sees no Bookmarked view
- **WHEN** a signed-out visitor opens the Filters menu
- **THEN** the view radios offer only All and Unread

### Requirement: The homepage opens the section that has something in it
For a signed-in user the Topics page SHALL open the "Your topics" section first, except when the user owns no Topic and
follows at least one, when it SHALL open "Your followed topics" instead. A visitor SHALL see “Popular topics” directly above “Staff pick topics”, with “Staff pick topics” initially expanded. A closed section SHALL be in the html and SHALL show without JavaScript, so a reader who cannot open it still
reads it, and SHALL hide with JavaScript until opened.

#### Scenario: A follower who owns nothing lands on what they follow
- **WHEN** a user who follows a Topic but owns none loads the Topics page
- **THEN** "Your followed topics" is the open section

#### Scenario: An owner lands on their own topics
- **WHEN** a user who owns a Topic loads the Topics page
- **THEN** "Your topics" is the open section, whatever they follow

#### Scenario: A closed section shows without JavaScript
- **WHEN** a client with no JavaScript loads a visitor's Topics page
- **THEN** the Popular topics rows appear above the Staff pick topics rows, and both sections are readable without JavaScript
- **AND** with JavaScript the Popular topics rows appear when the visitor expands that section

#### Scenario: The directory shows the staff selection below popular Topics

- **WHEN** a user or visitor opens the Topics directory
- **THEN** “Popular topics” appears immediately above “Staff pick topics”, and the latter shows the Topics in the admin’s chosen order

### Requirement: Resources are read/watch/listen rows limited to five with an expander
Each Topic SHALL list its Findings' Resources as rows, each with the Resource title, an ⓘ control, and source + age
meta, with dashed rules between rows. A row SHALL show no Resource kind icon. Activating a row SHALL open the Resource
link in a new tab. At most five rows SHALL show, with a "+ N more / show less" expander for the rest. Without JavaScript
the expander SHALL be a plain link to the Topic's page, where every Finding is in the html, and the expander button
SHALL be hidden. The Resource ⓘ popover SHALL show Carl's summary, a mark-read/unread control, and thumbs up/down.

#### Scenario: Only five resources show until expanded
- **WHEN** a Topic has more than five Findings in view
- **THEN** five Resource rows show with no Resource kind icon, and a "+ N more" expander reveals the rest

#### Scenario: The resource info popover shows summary, read state, and thumbs
- **WHEN** the user activates a Resource's ⓘ control
- **THEN** a popover shows Carl's summary, a mark-read/unread control, and thumbs up/down

#### Scenario: The expander is a link without JavaScript
- **WHEN** a client with no JavaScript reads a homepage card with more than five Findings
- **THEN** "+ N more" is a link to the Topic's page, and no button is shown

### Requirement: The featured and popular order is shared across replicas

The ids of the featured and popular sections SHALL be read through the Redis store's read-through cache under one shared
key with a 60-second time to live, so every api replica serves the same order. Every change to a Topic's feature order,
setting one or releasing one, SHALL delete the shared key, so the next request on any replica reads the new order. While
Redis is unreachable the ids SHALL load from Postgres on each request.

#### Scenario: Two replicas read the same order after a featuring change

- **WHEN** an admin sets a Topic's feature order through one api replica and the homepage loads through another
- **THEN** both replicas serve the new order on their next request

#### Scenario: A released feature order clears the shared key

- **WHEN** a featured Topic's feature order is released by a visibility change or its deletion
- **THEN** the shared key is deleted, and the next request reads the order without that Topic

#### Scenario: Redis down reads Postgres

- **WHEN** Redis is unreachable
- **THEN** each homepage request reads the section ids from Postgres, and the order is correct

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

### Requirement: A visitor's hero opens the topic tutorial video beside its headline
The hero SHALL show YouTube's red play button right after the headline "He already read it. All of it.", in the
server-rendered html, with a tooltip reading "Watch Brew with Carl" that is also its accessible name. A primary click
with no modifier key SHALL open the topic tutorial video's dialog, the one the menus open. The button SHALL be a link to
the video's YouTube page, so a visitor without JavaScript and a click with a modifier key open the video on YouTube
instead. The hero shows only to a visitor on the homepage, so a signed-in user never sees the button.

The dialog's player and the link preview card's YouTube player SHALL be one player, so a YouTube link preview in a
chat or a finding plays the same way and links the same way, with the app's own play button over a dimmed thumbnail.

#### Scenario: A visitor sees the button beside the headline
- **WHEN** a visitor opens the homepage
- **THEN** the server-rendered html includes YouTube's play button after "All of it.", linked to the video's YouTube
  page

#### Scenario: Pressing the button opens the dialog
- **WHEN** a visitor presses the button
- **THEN** the video's dialog opens on its thumbnail, and the page stays on the homepage

#### Scenario: A visitor without JavaScript opens the video on YouTube
- **WHEN** a visitor without JavaScript presses the button
- **THEN** the browser opens the video's YouTube page

### Requirement: The directory lives on the Topics page

The Topics page at `/topics` SHALL keep the homepage’s Tags and New Topic row, sections, sort and view menus, paging and opening rules. On web and mobile, the signed-in user menu SHALL show Home, Topics and, when available, Specials, followed by the existing divider. Home SHALL open `/` with the Lucide Home icon and use the same icon size, active state, gap and padding as Topics.

#### Scenario: The directory moved whole

- **WHEN** a user opens `/topics`
- **THEN** they see the sections, controls, and paging the homepage showed before this change

#### Scenario: Topics is in the user menu

- **WHEN** a signed-in user opens the user menu
- **THEN** a Topics entry opens `/topics`

#### Scenario: Home is selected only at the signed-in home

- **WHEN** a signed-in user opens the menu at `/`
- **THEN** Home has the same selected treatment Topics receives at `/topics`, and Topics is unselected

#### Scenario: Home opens from Topics

- **WHEN** a signed-in user on the Topics page selects Home from the user menu on desktop web, narrow web or the mobile app
- **THEN** the menu closes and the signed-in home opens

#### Scenario: The user menu reserves a position for Specials

- **WHEN** a signed-in user opens the user menu at 375 pixels or desktop width in either theme
- **THEN** Home sits directly above Topics and its icon size, gap, row height and focus treatment match Topics
- **AND** before Specials ships the divider follows Topics with no empty row
- **AND** when Specials is available the order is Home, Topics, Specials, divider

### Requirement: A Topic row carries its image

Each Topic row on the Topics page SHALL show the Topic's `page` image at the row's width at its left, beside the title,
the byline and reactions, and the tags, and the placeholder ground when the Topic has no image yet.

#### Scenario: A row shows its image

- **WHEN** a Topic with an image is listed
- **THEN** its row shows the `page` image beside its title

### Requirement: The topic page counts its sections on a details line

The topic page SHALL show a details line directly under its byline and reactions, on the web and in the mobile app,
counting in order its films, podcast episodes, findings, Comments, Topic Posts, notes, and similar topics. Each count
SHALL be the number its section of the page lists for the reader: the latest season's films and podcast episodes,
the findings under the reader's feed filters, and the notes the reader may read. A count SHALL join the line once its
section loads.

#### Scenario: The line counts each section in order

- **WHEN** a user opens a topic with one film, 17 podcast episodes, 30 listed findings, four Comments and replies, two
  Topic Posts, five notes, and six similar topics
- **THEN** the line under the byline reads "1 film · 17 podcast episodes · 30 findings · 4 hot takes · 2 posts ·
  5 notes · 6 similar topics"

#### Scenario: An empty section is left out

- **WHEN** a visitor opens a public topic with no film, no Comment, and no similar topic
- **THEN** the line counts the podcast episodes, the findings, the Topic Posts, and the notes alone

#### Scenario: The findings count follows the feed filters

- **WHEN** a user whose feed filter shows unread findings opens a topic with 30 findings, seven of them unread
- **THEN** the line reads "7 findings", as the Topic findings section lists seven

#### Scenario: The notes join once they load

- **WHEN** a topic page opens before its notes load
- **THEN** the line shows its other counts, and the note count joins it once the notes section lists its notes
