# news Specification

## Purpose
The news is the list of what happened on a person's Topics inside a window of time. It shows as Brews News at the top
of the signed-in home and of every profile page.

## Requirements

### Requirement: The news lists six kinds of News Event inside a window

The news SHALL list the News Events of one window: a Podcast Episode published, a Topic Post published, a Comment or a
reply posted, a reaction saved, a Finding kept, and a Schedule Change saved. A window SHALL be the last week, day, or
hour, measured back from the request, and a request that names none SHALL read the week. Each event SHALL be one row
that links to its page, its Finding or, for a Schedule Change, the calendar.

#### Scenario: A day's window leaves out older events

- **WHEN** a user's Topic published a Podcast Episode three days ago and gained a Comment two hours ago
- **THEN** the day's news holds the Comment's row alone, and the week's news holds both rows

#### Scenario: A Finding's row links to the Finding

- **WHEN** a Scan keeps a new Finding on a Topic the user follows
- **THEN** the news holds one row for it that opens that Finding on its Topic's page

### Requirement: Reactions on one Comment are one row

Reactions on a Comment SHALL show as one row per Comment, with the count of the reactions saved in the window and the
time of the newest of them. A reaction on a Topic, a Finding, a Podcast Episode, or a Topic Post SHALL show as its own
row.

#### Scenario: Twelve reactions read as one row

- **WHEN** twelve users react to one of a user's Comments inside the window
- **THEN** that user's news holds one row reading "12 reactions on your hot take", dated by the newest reaction

#### Scenario: A reaction on a Finding is its own row

- **WHEN** two users react to a Finding on a user's Topic inside the window
- **THEN** the news holds two rows, each linking to that Finding

### Requirement: Home and profile Topic updates order the person's own events, their Teams' events, then followed Topics

Home and profile Topic updates SHALL hold three groups in this order. The own group is the events on the Topics the person owns, on their
Topic Posts, and on their Comments. The team group is the events on the Topics their active Teams hold. The followed
group is the events on the Topics they subscribe to. An event SHALL show once, in the first group it fits.
A Team page SHALL list events on the visible Topics that Team owns or holds through a share.

#### Scenario: An older own event leads a newer followed one

- **WHEN** a user's own Topic gained a Comment yesterday and a Topic they follow gained a Finding an hour ago
- **THEN** the Comment's row comes before the Finding's row

#### Scenario: A team's Topic the person owns shows once

- **WHEN** a Topic the person owns is also held by one of their Teams
- **THEN** its events show in the own group and not again in the team group

### Requirement: A group reads newest first, with ties ordered by kind

Within a group the rows SHALL read newest first. Rows of the same time SHALL read in the order Podcast Episode, Topic
Post, Comment, reaction, Finding.

#### Scenario: A tie puts the Podcast Episode first

- **WHEN** a Podcast Episode and a Finding of one Topic hold the same time
- **THEN** the Podcast Episode's row comes first

### Requirement: A person's own news holds everything they may open

On the signed-in home and on their own profile page, a user's news SHALL hold every event of the three groups that the
user may open. A Finding the Topic's Feed leaves out for that user SHALL be left out with its Comments and reactions: a
Finding rated thumbs down, and an invite Topic's Finding from a Scan before the user's activation.

#### Scenario: A private Topic's events show to its owner

- **WHEN** a user's private Topic gains a Finding
- **THEN** the Finding's row is in that user's news on the home and on their own profile page

#### Scenario: A Finding rated thumbs down leaves the news

- **WHEN** a Finding inside the window is rated thumbs down
- **THEN** its row, and the rows of its Comments and reactions, are gone from the next read

### Requirement: Someone else's profile shows public events only

For anyone but the person and an admin, a visitor included, a profile's news SHALL hold only events on public Topics.
It SHALL hold the person's own group, and the team group only for public Teams where the person's membership is shown,
read from the one query the Café's Teams come from. It SHALL hold nothing from the Topics the person follows.

#### Scenario: A visitor's first page is up to a minute old

- **WHEN** two visitors open the same profile's news for the week within a minute
- **THEN** the second is served the first one's page, and a signed-in reader's page is always read new

#### Scenario: A private Topic's event is absent

- **WHEN** a visitor opens the profile of a person whose private Topic gained a Comment
- **THEN** the news holds no row for that Comment

#### Scenario: A hidden membership's Team is absent

- **WHEN** a person hid their membership of a public Team and another user opens their profile
- **THEN** the news holds no event from that Team's Topics

#### Scenario: A followed Topic's event is absent

- **WHEN** a person follows a public Topic that gained a Finding, and another user opens their profile
- **THEN** the news holds no row for that Finding

### Requirement: A blocked person's events never show

The news SHALL leave out every Comment, reaction, and Topic Post by an author in a block with the reader in either
direction, and by an author under an admin block. A reaction row's count SHALL leave those reactions out.

#### Scenario: A blocked author's Comment is absent

- **WHEN** a person the reader blocked comments on a Topic the reader follows
- **THEN** the reader's news holds no row for that Comment

#### Scenario: A count leaves a blocked person's reaction out

- **WHEN** three users react to the reader's Comment and the reader blocked one of them
- **THEN** the row reads two reactions

### Requirement: Five rows show a page, with the search results' page buttons

The list SHALL show five rows a page, each numbered across the window's pages as a search result is, with the search
results' numbered page buttons under the card. A closed list SHALL hide the page buttons. A window that fits one page
SHALL show no page buttons. A window with no event SHALL show one empty line in Carl's voice and no page buttons.

#### Scenario: A long window is paged

- **WHEN** a week's news holds 32 rows
- **THEN** rows 1 to 5 show with the page buttons 1, 2, 3, a gap, and 7 under the card, and the second page shows
  rows 6 to 10

#### Scenario: A closed list hides its page buttons

- **WHEN** a reader closes a list whose week holds 32 rows
- **THEN** the card shows its heading alone, with no page buttons under it

#### Scenario: A quiet hour shows the empty line

- **WHEN** the hour's news holds no event
- **THEN** the list shows its empty line, the picker, and no page buttons

### Requirement: The heading opens and closes the list

The list's heading SHALL hold a caret and SHALL open and close the list, which starts open. A closed list SHALL show the heading controls, including its picker and any available reel Play action. Choosing a window in a closed list SHALL open it on that window. Pressing Play SHALL leave the expansion state alone.

#### Scenario: A closed list opens from the picker

- **WHEN** a user closes the list from its heading and then chooses Day
- **THEN** the list opens on the day's rows

#### Scenario: Play in a closed heading

- **WHEN** a reader presses Play on a closed heading with an eligible clip
- **THEN** the Video dialog opens and closing it returns to the closed list

### Requirement: A Podcast Episode's row and a narrated Finding's row hold a play button

A Podcast Episode's row SHALL read as its search result does: the episode's title, then a line with Podcast, how long
ago it was published, its listeners, its Topic's link, and the play button. It SHALL open no Topic note. A Finding's
row SHALL hold the chapter play button the Topic's Feed shows on that Finding, if a chapter of a
Podcast Episode the reader may listen to narrates it.

#### Scenario: A Podcast Episode's row reads as its search result

- **WHEN** the Topic Home espresso published the Podcast Episode Burrs, measured two hours ago, and three people listened
- **THEN** its row's title reads "Burrs, measured" and its line reads "Podcast · 2 hours ago · 3 listeners · Home espresso"

#### Scenario: A Podcast Episode's row plays the episode

- **WHEN** a user presses the play button on a Podcast Episode's row
- **THEN** the episode plays in the player, and no Topic note opens

#### Scenario: A narrated Finding's row plays its chapter

- **WHEN** a Finding in the news is narrated by a chapter of its Topic's latest Podcast Episode
- **THEN** its row holds that chapter's play button

### Requirement: A picker selects the week, the day, or the hour

The list's header SHALL hold a picker of Week, Day, and Hour, with Week selected at first. Choosing one SHALL load that
window's news in place and mark the choice as selected. The list SHALL show no notice, warning, or guideline text.

#### Scenario: A user narrows to the hour

- **WHEN** a user chooses Hour
- **THEN** the list loads the last hour's rows in place, and the picker marks Hour as selected

### Requirement: A row is the search results' row, with its image

A row of the news SHALL be drawn by the search results' row component: its line as the title, then a line with its
image and, on every row but a Podcast Episode's, its Topic's name and how long ago it happened. The image SHALL be the
Podcast Episode's own for a row about a Podcast Episode that has one, the post's own for a published Topic Post's row,
and the Topic's image for every other row. A row with no image SHALL show its kind's icon in the image's place.

#### Scenario: A Podcast Episode's row shows the episode's image

- **WHEN** a Podcast Episode with its own image is published on a Topic
- **THEN** its row shows that image, and a Finding's row on the same Topic shows the Topic's image

#### Scenario: A Topic with no image shows the kind's icon

- **WHEN** a Comment is posted on a Topic with no image yet
- **THEN** its row shows the Comment icon where the image would be

### Requirement: A row's title and image open the event, and the rest of the row opens its Topic's note

A row's title and its image SHALL open what the row is about: the Comment on its page, the Finding, the Podcast
Episode, or the Topic Post. On every row but a Podcast Episode's and a published Topic Post's, a click or a tap
anywhere else on the row SHALL open its Topic's note, the note the Topic page's header opens, loaded when it opens, in
a popover on the web and a sheet in the mobile app. Such a row SHALL hold a note button that opens the same note from
a keyboard and a screen reader.

#### Scenario: A row click opens the Topic's note

- **WHEN** a user clicks a row beside its title
- **THEN** its Topic's note opens over the list, and the page stays open

#### Scenario: The title opens the event

- **WHEN** a user clicks the title or the image of a Comment's row
- **THEN** the Comment's page opens at that Comment

### Requirement: A published Topic Post's row shows the post's own image

The row of a published Topic Post SHALL show the post's own image at the row's thumbnail size, and its Topic's image
while the post has none. A row about a Comment or a reaction on a Topic Post SHALL keep its Topic's image.

#### Scenario: A post with an image shows it

- **WHEN** a Topic Post with its own image is published on a Topic
- **THEN** its row shows the post's image, and a Comment's row on that post shows the Topic's image

#### Scenario: A post with no image yet shows its Topic's

- **WHEN** a Topic Post is published and its image is not drawn yet
- **THEN** its row shows its Topic's image

### Requirement: A published Topic Post's row opens the post's info popup

The row of a published Topic Post SHALL hold a notebook-pen button beside its title in the note button's place. The
button, and a click or a tap anywhere else on the row, SHALL open that post's info popup, loaded when it opens, in a
popover on the web and a sheet in the mobile app. A row about a Comment or a reaction on a Topic Post SHALL open its
Topic's note.

#### Scenario: A row click opens the post's popup

- **WHEN** a user clicks a published Topic Post's row beside its title
- **THEN** the post's info popup opens over the list, and the page stays open

#### Scenario: A Comment on a post opens the Topic's note

- **WHEN** a user clicks the row of a Comment on a Topic Post beside its title
- **THEN** its Topic's note opens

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

### Requirement: A Comment's row shows its first line as plain text

A Comment's row SHALL show its author's username and the Comment's first line as plain text, cut to 140 characters,
with no link made from its text. The row's title SHALL link to the Comment on its page.

#### Scenario: A url in a Comment stays text

- **WHEN** a Comment in the news begins with a url
- **THEN** its row shows the url as text, and the row's title opens the Comment on its page

### Requirement: The news is read in numbered pages of five under a rate limit

A news read SHALL return one numbered page of up to five rows, the Podcast Episodes they play, the window's total and
its cursor. A read with a cursor SHALL use the original window and total. Only a read without a cursor SHALL count the
window. Each signed-in user or visitor address MAY make up to 120 reads per minute. The server SHALL reject further reads.

#### Scenario: A window is paged

- **WHEN** a week's news holds 12 rows
- **THEN** the first page returns 5 rows and a total of 12, and the second and third pages return the other 7

#### Scenario: A cursor with an impossible time is rejected

- **WHEN** a read passes back a cursor whose time is later than a day from now
- **THEN** the read is rejected as an invalid cursor, and nothing is read

#### Scenario: A scraper is slowed

- **WHEN** one address sends 121 news reads inside a minute
- **THEN** the 121st is rejected as rate limited

#### Scenario: A later page does not count the window again

- **WHEN** the second page of a week's news that holds 12 rows is read with the first page's cursor
- **THEN** the response's total is the 12 that the cursor holds, and the read sends no count of the window

### Requirement: A profile's server render holds the first page

A profile page's server render SHALL hold the first page of the week's news in its HTML, so a reader without
JavaScript and a crawler see the newest rows and their links.

#### Scenario: A crawler reads the newest rows

- **WHEN** a request with no session fetches a profile whose week holds 32 public rows
- **THEN** the HTML holds the first five rows and their links

### Requirement: The home and every profile show one news component

The signed-in home and every profile page SHALL show the news titled "Brews News". Both SHALL be one shared component
that the web and the mobile app render through a platform adapter.

#### Scenario: The home and a profile render the same list

- **WHEN** a user opens the signed-in home and then their own profile page, on the web and in the mobile app
- **THEN** each shows the same rows from the one component, under the same title

### Requirement: The news reports its window changes and its page opens

The browser and the app SHALL send `social_news_window_change` with the chosen window and the place, home or profile,
and `social_news_page_open` with the page and the place. A profile's events SHALL hold the profile's user id. No event
SHALL hold text.

#### Scenario: A window change is counted

- **WHEN** a user chooses Day on a profile's news
- **THEN** one `social_news_window_change` event is sent with the window, the place, and the profile's user id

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

### Requirement: A person's own first page of news is cached for a minute and cleared by their own writes

The first page of a signed-in person's own news, in each window, SHALL be served from a copy of that person's own for 60
seconds, never shared with another reader. That person's own Comment, reaction, Topic Post publish or delete, and follow
or unfollow SHALL clear it, and the client SHALL read its news again after the same writes, so a person sees their own
activity at once.

#### Scenario: A reload inside a minute reads no news rows

- **WHEN** a signed-in user loads their home twice inside a minute with no write between
- **THEN** the second read of the week's first page is served from their copy and reads no news row

#### Scenario: A person's own Comment shows at once

- **WHEN** a person posts a Comment and then reads their own news
- **THEN** the first page holds the Comment's event, in the session that posted it and after a reload

#### Scenario: Another reader never gets a person's copy

- **WHEN** a signed-in user reads the news on another person's profile
- **THEN** it is read for that reader with the reader's user blocks applied, never from the profile's person's copy

#### Scenario: A later page is read each time

- **WHEN** a person opens the second page of their news
- **THEN** it is read from the database, and no copy of it is stored

### Requirement: The own group finds its events through indexes and returns the same rows

The own group's reads of Comments, reactions, and Topic Posts SHALL find their candidate rows through indexes inside the
window, starting from the person's Topics, Topic Posts, and Comments, and SHALL NOT walk every Comment and reaction of
the window. Each kind SHALL keep the filter that decides a row, so the read SHALL return the rows it returned before,
each once.

#### Scenario: A row that fits two ways shows once

- **WHEN** someone replies to a person's Comment on that person's own Topic
- **THEN** the person's own group holds the reply once

#### Scenario: An event on someone else's Topic still shows

- **WHEN** someone reacts to a person's Comment on a Topic that the person does not own
- **THEN** the person's own group holds the reaction's row, as before

#### Scenario: A busy site costs a person their own rows

- **WHEN** a person's own group is read on a site whose week holds 50,000 Comments by other people on other Topics
- **THEN** the read's plan starts from the person's own Topics, Topic Posts, and Comments, and reads none of those other
  rows

### Requirement: Home, profile and team Topic updates share the Brews News section

The three reads SHALL be named `homeTopicUpdates`, `profileTopicUpdates`, and `teamTopicUpdates`. Each SHALL use the same week, day or hour Topic updates list, branded “Brews News”. Home and personal profile reads SHALL retain their existing own, active-team-held and subscribed groups and audience rules. Listing Topic updates SHALL preserve every Finding’s read state.

#### Scenario: A reader opens Brews News before asking for Updates

- **WHEN** a reader opens a Brews News window containing an unread Finding
- **THEN** the Finding stays unread and eligible for Updates
- **AND** when `read_updates` includes that Finding in the reader’s reading budget, it marks the Finding read

#### Scenario: A team member subscribes to Topics outside the Team

- **WHEN** the member opens their personal Brews News
- **THEN** it includes their own, team-held and subscribed Topics with each event in its first matching group
- **AND** a Topic they subscribe to outside this Team contributes nothing to the Team’s updates

#### Scenario: An installed client reads an older contract

- **WHEN** it requests the released home or profile news path and keys
- **THEN** it receives the same authorized page shape from the corresponding Topic updates read

### Requirement: A Team’s held Topics contribute all five News Event kinds

For Week, Day and Hour, team Brews News SHALL reuse the existing team news group scoped to the Topics one Team owns or holds through a share. It SHALL list published Podcast Episodes, published Topic Posts, Comments, reactions and kept Findings. The team group’s ordering, tie order, Comment reaction grouping, block filters and visibility rules SHALL apply on every page.

#### Scenario: Owned, shared and unrelated Topics have activity

- **WHEN** a Team owns A and holds B through a share, all five kinds occur across A and B, and a member also subscribes to unrelated Topic C
- **THEN** the Team’s list includes all five kinds across A and B and excludes C
- **AND** the member’s own published Topic Post on A appears once in the Team’s list

#### Scenario: Events tie across a page boundary

- **WHEN** eligible News Events share a timestamp and their rows span two pages
- **THEN** newer events appear first, and ties follow the order Podcast Episode, Topic Post, Comment, reaction, Finding
- **AND** ties within one kind follow ascending record ID across both pages

#### Scenario: A blocked person reacts to the same Comment as two visible people

- **WHEN** the two visible people react to a visible Comment and the blocked person reacts last
- **THEN** that Comment has one reaction row with a count of two at the newer visible reaction’s time
- **AND** eligible reactions to targets other than Comments each have their own row

### Requirement: The team page uses the profile’s Brews News section

The web and mobile team pages SHALL show Brews News above their card sections with the profile’s spacing, numbered rows, picker, pagination and empty state. Visible events SHALL appear whether or not an episode has a playable film.

#### Scenario: A Team has only Comments in the hour

- **WHEN** the only eligible events in the selected hour are Comments and the Team has no eligible clips
- **THEN** its Brews News section lists the Comments and shows no Play button

#### Scenario: A Team has no News Events or clips in the hour

- **WHEN** an authorized reader selects Hour and the Team has neither eligible News Events nor eligible clips
- **THEN** the same Brews News section shows the hour’s empty text and no Play button

### Requirement: Team visibility applies to every read of updates and reel media

Anyone SHALL be able to read a public Team’s updates for its public held Topics. Active members SHALL also receive held Topics they may open. Only active members SHALL receive a private Team’s updates. These rules SHALL apply to the initial page, every later page, availability, clip and caption URLs, Finding links and the spoken bookends.

#### Scenario: A public Team holds a public Topic and an invite Topic

- **WHEN** a visitor, a signed-in non-member and an active member read the same window
- **THEN** the visitor and non-member see only the public Topic, and an authorized member can also see the invite Topic

#### Scenario: A private Team sends an invitation

- **WHEN** a pending invitee, a person waiting to join, or a former member requests the private Team’s updates or reel
- **THEN** the response exposes no member-only section, count, clip, caption, or host recording

#### Scenario: A Team loses a shared Topic

- **WHEN** a reader reuses an earlier Team cursor or recording reference after the share is removed
- **THEN** the removed Topic cannot return through the list, clip availability or a cached intro

### Requirement: The news read reports reel availability for the whole window

The selected window’s news response SHALL include whether any chapter qualifies for its reel across all pages, using the same time bounds, Topic visibility, episode permissions and trim rules as playback. It SHALL require no separate client request, media fetch, or speech generation. Cached responses from before this field existed SHALL remain readable.

#### Scenario: The playable episode is beyond page one

- **WHEN** the first five News Events have no films but a later page has an eligible chapter
- **THEN** the first page reports that the window can play

#### Scenario: A ready film has no eligible Finding

- **WHEN** every chapter is inaccessible, lacks its Finding, or has no time left after trimming
- **THEN** the response reports that the window has no reel

### Requirement: The home, profile and team headings play the selected window

On web and mobile, home, profile and eligible team pages SHALL show Play between the Brews News title and the window picker exactly when that audience’s selected window has clips. Play SHALL sit beside the title. Play SHALL have the accessible name “Play Brews News reel”.

#### Scenario: The period picker adapts to the screen width

- **WHEN** the heading appears in either theme
- **THEN** Week, Day and Hour use standard small-button padding and sit together on a second row at the left on narrow screens or on the title row at the right on wider screens

#### Scenario: Changing the window clears the previous action

- **WHEN** a reader switches from a playable week to an hour with no playable chapter
- **THEN** the week’s action disappears and the hour shows only its normal heading controls

#### Scenario: Reading a public profile

- **WHEN** a visitor opens a profile whose only playable chapters are in the profile owner’s subscribed group
- **THEN** the visitor sees no Play button for those chapters

### Requirement: Profiles and teams show Carl’s note for the reader’s updates

Both apps SHALL show Carl’s note from the selected window’s visible Topics and titles. Only a reader’s own Café MAY fall back to a dated note on budget denial. The loading card SHALL use the updates heading, space for the pending note and the updates rows. With scripting enabled the web page SHALL reserve that space from first paint through hydration. With scripting disabled it SHALL show neither the note skeleton nor its reserved space.

#### Scenario: Reading a public team as a visitor

- **WHEN** a visitor opens a public Team with public and member-only activity
- **THEN** the note draws only on that Team’s visible public activity

#### Scenario: Reading a profile or team as a signed-in reader

- **WHEN** the reader opens a profile or Team with visible updates
- **THEN** the note draws on that reader’s visible updates, and a change in access excludes any note written using subjects the reader can no longer see

#### Scenario: A visitor reads the profile in a browser with scripting disabled

- **WHEN** the server renders the first news rows and has no recap to supply
- **THEN** the rows follow the Brews News heading and controls with ordinary section spacing. The initial HTML contains neither the note's loading bars nor a wrapper reserving their height.

#### Scenario: Updates rows stay in place when the pending note appears

- **GIVEN** a browser with JavaScript enabled shows the first updates rows while Carl's note is pending
- **WHEN** the page hydrates, the recap request runs, and the pending note arrives
- **THEN** the updates rows stay at their first-paint positions while the skeleton is visible and when the note appears in the reserved space.

#### Scenario: A signed-in reader returns to their own Café without a budget

- **WHEN** the selected period has updates and the budget prevents a new note
- **THEN** the reader can see the last successful note for that period with its original UTC date for up to 31 days
- **AND** the original subjects must still be visible and unchanged under current permissions

#### Scenario: The audience or period changes

- **WHEN** a reader changes period, views as a visitor, opens another Café or reads a Team’s updates
- **THEN** the fallback from the original Café and period never appears

### Requirement: Carl’s notes appear word by word

On web and mobile, Brews News and Specials SHALL reveal an available note one word at a time, including a note returned from cache. The note SHALL occupy its final space from the first word. Reduced motion and assistive technology SHALL provide immediate access to the full text. Without JavaScript a web reader SHALL see the full available note or Weekly and Daily Specials' count fallback, with no note skeleton or reserved loading gap.

#### Scenario: The reader changes the news window during a note

- **WHEN** a different note arrives before the previous note finishes
- **THEN** the new note starts at its first word and the previous note stops updating

#### Scenario: A Specials page opens

- **WHEN** a Topic, Podcast, or Team Dashboard has a paragraph from Carl
- **THEN** the paragraph uses the same word-by-word presentation as Brews News

#### Scenario: The Popular card opens on a Specials page

- **WHEN** a reader can see the Popular card on a Topic, Podcast, or Team Dashboard
- **THEN** the card shows the coffee cup and “Brews News” at the upper left, on the same row as the card’s existing selector

#### Scenario: A crawler opens Specials

- **WHEN** a crawler opens Topic, Podcast, Team, or Weekly and Daily Specials with JavaScript disabled
- **THEN** all text the visitor may read appears immediately. An absent or access-restricted personal or Team paragraph adds no note or loading gap. Each public Specials window displays its count fallback when Carl's paragraph is missing.

#### Scenario: The browser can fetch a pending recap

- **WHEN** a browser finishes hydration and requests a recap for a visible news window
- **THEN** the existing pending state may appear during the request, and the permitted recap replaces it when it arrives.

### Requirement: Findings share their row and loading layout with search

Search and Brews News SHALL present a Finding with its title, Topic thumbnail, Topic name, age, and available film and audio pills. Both lists SHALL use the same responsive row skeleton.

#### Scenario: Opening a Finding

- **WHEN** a reader presses the Finding row or activates its title in either list
- **THEN** the Topic Finding popup opens in place without a separate info button
- **AND** either playback pill handles its own press

#### Scenario: Published results appear in both lists

- **WHEN** search and Topic updates show the same Podcast Episode or Topic Post
- **THEN** both render the same published result row with its thumbnail, title, Topic and age
- **AND** a published episode with a ready film offers the film pill before its audio pill in both lists
- **AND** an episode with audio alone offers its audio pill in both lists

### Requirement: An inspection podcast episode's row reads Inspection

A News Event SHALL include its Topic's inspection kind. The row of an inspection Topic's podcast episode SHALL read
"Inspection" in the place of "Podcast", as its search result does, before how long ago it was published and its
listeners. Both apps SHALL show the same.

#### Scenario: Brews News shows an inspection podcast episode

- **GIVEN** a published podcast episode of an inspection Topic
- **WHEN** its owner opens Brews News on the home
- **THEN** its row's details line reads "Inspection · 13 hours ago · 1 listener"

### Requirement: A Schedule Change is a News Event for the people who may edit its Topic

A Schedule Change's row SHALL show on the signed-in home, on the user's own profile and in a Team's news, and only to
a user who may edit its Topic. It SHALL name who made the change, the Topic and what changed, and it SHALL open the
calendar. It SHALL NOT show to a follower or on another person's profile. Among rows of the same time it SHALL read
after the five other kinds. A Schedule Change that was undone SHALL leave the news.

#### Scenario: A teammate's move reaches the Team

- **GIVEN** a Topic named "AI News" that a Team holds
- **WHEN** the member maria moves its Friday Scan to 2:00 PM
- **THEN** the Team's Brews News, and the home of each member who may edit the Topic, hold a row that reads "maria
  moved AI News's brew to Friday at 2:00 PM" and opens the calendar

#### Scenario: A skip and a move of them all

- **WHEN** maria skips the Topic's Monday Scan, and later moves all its Scans to 11:00 AM
- **THEN** the news holds one row for the skip and one row for the move of them all, each naming maria and the Topic

#### Scenario: A follower

- **WHEN** a follower of the Topic opens their Brews News
- **THEN** it holds no row for the Topic's Schedule Changes

#### Scenario: An undone change

- **WHEN** maria picks "Undo" after her move
- **THEN** the row is gone from the next read of the news
