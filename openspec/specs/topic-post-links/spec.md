# topic-post-links Specification

## Purpose
A link Topic Post shares an article from another site on a Topic: a link card, Carl's summary of why it matters for the
Topic, the author's note, and a Coffee Break Discussion, on a page that opens on CarlNotes and links out to the article.

## Requirements

### Requirement: A Topic Post stores its kind

Every Topic Post SHALL store its kind, `written` or `link`, and every read SHALL tell a written from a link Topic
Post by that kind, never by which columns are null. Check constraints SHALL hold each kind's shape: a link Topic Post
has a link, and a written Topic Post has none. Every existing Topic Post SHALL be written.

#### Scenario: A link without its url is refused

- **WHEN** a write sets a Topic Post's kind to `link` with no link
- **THEN** the database rejects the row, and the Topic Post keeps what it held

#### Scenario: Existing Topic Posts are written

- **WHEN** the change deploys
- **THEN** every existing Topic Post reads as written, and its editor, page, and card are unchanged

### Requirement: A new draft offers two forms until its first save

A new draft's editor, with no title, link, or words, SHALL show two cards: Share a post with the link field, then or,
then Write your own with the title, the toolbar, and the body. Its first save SHALL keep the form it used: a written
draft then shows no link field, and a link draft keeps its link. An unpublished Topic Post's editor SHALL be headed New
post and a published Topic Post's Edit post.

#### Scenario: A new draft offers both forms

- **WHEN** an author opens a new draft
- **THEN** the editor is headed New post and shows Share a post, or, and Write your own

#### Scenario: A saved written draft keeps the written form

- **WHEN** an author types a title in a new draft and it saves
- **THEN** Share a post and the or are gone and the written form shows no link field

### Requirement: A draft's editor offers a link field under the title

A new draft's editor, a saved link draft's, and a published link Topic Post's, and no other, SHALL show a link field
with the placeholder Paste a link and no visible label, named Share an article for a screen reader, on the web and in
the mobile app. The formatting toolbar SHALL sit inside the editor's card, under the title and above the body. While
the field is empty the editor SHALL be in written mode and SHALL behave as it did before the field.

#### Scenario: An empty field writes a written Topic Post

- **WHEN** an author opens a new draft, leaves the link field empty, and types 320 words
- **THEN** the toolbar, the word count, and Publish behave as they did before the field

#### Scenario: A published written Topic Post has no link field

- **WHEN** an author edits their published written Topic Post
- **THEN** the editor shows the title, the toolbar, and the body, and no link field

### Requirement: A link in the field switches the editor to link mode

A value in the link field that reads as an http or https url, pasted or typed, SHALL switch the editor to link mode: the
toolbar SHALL hide, the body SHALL take plain text with the placeholder Your take (optional) in a box a few lines tall
that grows with what is typed up to the lines 500 characters fill on a phone and scrolls past them, and the link card
SHALL show once its preview loads. An empty title SHALL take the page's title, cut to 120 characters, and SHALL stay
editable.

#### Scenario: A pasted link fills the card and the title

- **WHEN** an author pastes `https://example.com/essay` into an empty draft's link field
- **THEN** the toolbar hides, the link card shows the page's image, title, favicon, and domain, and the title field
  holds the page's title

#### Scenario: A title the author wrote is kept

- **WHEN** an author who already wrote a title pastes a link
- **THEN** the title field keeps the author's title

#### Scenario: Typing that is not yet a url stays written

- **WHEN** an author types `example` into the link field
- **THEN** the editor stays in written mode with its toolbar

### Requirement: The field's × returns a draft to written mode

The link field of a new draft SHALL hold an × while it holds a value, until its first save keeps the link. Pressing
it SHALL clear the link and return the editor to written mode, keeping the title and the body as typed.

#### Scenario: Clearing keeps the words

- **WHEN** an author in link mode has typed a title and a two-sentence note, then presses the ×
- **THEN** the toolbar returns, the link card is gone, and the title and the two sentences remain

### Requirement: A url in a written body stays a link

A url pasted or typed into a written Topic Post's body SHALL stay an ordinary link in the body and SHALL never switch
the editor's mode.

#### Scenario: A pasted url in the body

- **WHEN** an author in written mode pastes `https://example.com/essay` into the body
- **THEN** the body holds the link, and the editor stays in written mode with an empty link field

### Requirement: A link Topic Post's note is plain text of at most 500 characters

A link Topic Post's body SHALL be its author's note: plain text paragraphs of at most 500 characters. The server SHALL
store it with every mark, link, heading, list, code block, and image removed. The editor SHALL show the note's length
against the limit where a written Topic Post shows its word count, and SHALL keep Publish disabled past the limit.

#### Scenario: Formatting is dropped

- **WHEN** an author saves a link Topic Post whose note holds a bold word and a pasted image
- **THEN** the stored note holds the word as plain text and no image

#### Scenario: A long note cannot publish

- **WHEN** a link Topic Post's note holds 501 characters
- **THEN** Publish is disabled beside the length, and a publish request sent anyway is rejected

### Requirement: A link Topic Post publishes with a title and a link

Publishing a link Topic Post SHALL need a title of 1 to 120 characters, a link, and a note within its limit. It SHALL
NOT need 300 words, and an empty note SHALL publish. Publishing SHALL count toward the daily social write limit as a
written Topic Post's does. The polls of one publish SHALL count once. A client that polls SHALL get a pending response
after three seconds while the page's screen runs, and its last request SHALL treat an unfinished screen as an unchecked
page.

#### Scenario: A link with no note publishes

- **WHEN** an author publishes a link Topic Post with a title, a link, and an empty note
- **THEN** the Topic Post is published and is the first card of the Topic's Open Mic section on the next read

#### Scenario: A slow page's screen is polled

- **WHEN** an author publishes a link whose page takes eight seconds to screen
- **THEN** the app polls until the screen ends, the Topic Post publishes once, and the publish counts once toward the
  daily limit

### Requirement: The guard refuses an unusable link at once

A link that is malformed, not http or https, or names an internal address SHALL be rejected when the draft saves, with
the editor's error "Carl can't open this link.", shown as the editor shows its other errors. The draft SHALL keep its
saved link, or none, and the editor SHALL stay in the mode that link sets.

#### Scenario: A loopback link is refused

- **WHEN** an author pastes `http://127.0.0.1/admin` into the link field
- **THEN** no request is made to it, the editor shows "Carl can't open this link.", and the editor stays written

### Requirement: The page is fetched once as the link Topic Post publishes

Publishing a link Topic Post, and publishing an edit that changes a published one's link, SHALL fetch the page through
the fetch the url Source screen uses, within 20 seconds and with no request left running past them, billed to the author
as a url attachment's fetch is, and SHALL store its text on the page's Resource, deduped by canonical url. A Resource
whose text was fetched within the url Source's content window, a day by default, SHALL be read without a second fetch.

#### Scenario: A page another Topic scanned is not fetched again

- **WHEN** an author publishes a link to a page that a Scan fetched three hours ago
- **THEN** no fetch is made, and the stored text is the page text the Topic Post reads

#### Scenario: The fetch bills the author

- **WHEN** an author publishes a link to a page never fetched before
- **THEN** one fetch is made and its cost is recorded against the author's monthly spend

### Requirement: An unsafe page cannot be published

A link whose page the safety judgment finds unsafe, or whose Resource is already marked unsafe, SHALL be rejected at
publish and at the publish of an edit that changes a published Topic Post's link with the message "Carl can't share this
page.", and the request SHALL change nothing. A rejected link SHALL be rejected again without a fetch or a judgment.

#### Scenario: An explicit page is refused

- **WHEN** an author publishes a link to a page the safety judgment finds sexually explicit
- **THEN** the Topic Post stays a draft, and the editor shows "Carl can't share this page."

#### Scenario: A second try costs nothing

- **WHEN** the author presses Publish again with the same link
- **THEN** the publish is rejected with the same message, with no fetch and no judgment

### Requirement: A page that cannot be read still publishes

A link whose page cannot be fetched, times out, or holds no readable text SHALL still publish, on its preview alone.
Every publish of a link Topic Post, and every edit's publish that changes its link, SHALL classify the preview's title
and description with the title and the note, and a flagged text SHALL be rejected as a written Topic Post's is.

#### Scenario: A dead host publishes

- **WHEN** an author publishes a link to a host that does not answer
- **THEN** the Topic Post is published with a domain-only link card

#### Scenario: A flagged preview title is rejected

- **WHEN** a page cannot be read and its preview title is flagged by the text classification
- **THEN** the publish is rejected with the response flagged content gets, and the draft is kept

#### Scenario: A read page's flagged preview is rejected

- **WHEN** a page is read and judged safe, and its preview description is flagged by the text classification
- **THEN** the publish is rejected with the response flagged content gets, and the draft is kept

### Requirement: A page Carl cannot check is not published

A link Topic Post SHALL NOT publish, nor an edit that changes its link, while the safety judgment cannot run. A spent
budget SHALL be refused with the response a spent budget gets, and a failed judgment with "Carl couldn't check this page
just now. Try again in a minute." The draft, or the published Topic Post, SHALL keep what it held.

#### Scenario: A spent budget keeps the draft

- **WHEN** an author whose monthly budget is spent publishes a link Topic Post
- **THEN** the publish is refused with the spent-budget response, no fetch and no judgment run, and the draft is kept

#### Scenario: A failed judgment keeps the draft

- **WHEN** the safety judgment's model call fails during a link Topic Post's publish
- **THEN** the publish is refused with "Carl couldn't check this page just now. Try again in a minute."

### Requirement: A failed preview shows a domain-only card

A link whose preview cannot be fetched, or whose fetch times out, SHALL show a link card with the globe and the
domain alone, in the editor and on the page. Publishing SHALL still work.

#### Scenario: A preview that times out

- **WHEN** an author pastes a link whose page does not answer within the preview's time limit
- **THEN** the link card shows the globe and the domain, and Publish is enabled once the title is written

### Requirement: A published link Topic Post edits its link, title, and note

A published link Topic Post's editor SHALL open in link mode with its link, title, and note, and the author SHALL be
able to change each of them. Its field SHALL hold no ×. A changed link SHALL be screened when the edit publishes,
SHALL clear Carl's Take until the summary is written again from the new page, and SHALL NOT record a new Coffee Break
Discussion.

#### Scenario: A changed link rewrites the summary

- **WHEN** an author changes a published link Topic Post's link to another article
- **THEN** the new page is fetched and screened, Carl's Take reads "Carl is reading…" until the summary is written
  again from it, and the Discussion stays as it was

#### Scenario: An unsafe new link keeps the old one

- **WHEN** an author changes the link to a page the safety judgment finds unsafe and publishes the edit
- **THEN** the publish is rejected with "Carl can't share this page.", and the page still shows the old link

### Requirement: Carl summarizes why the article matters for the Topic

A link Topic Post's summary, Carl's Take, SHALL be at most 900 characters, billed to the author, written from the
Topic's name and prompt, the page's text, and the note, each fenced as untrusted. It SHALL say in a few sentences why
the article matters for the Topic, and SHALL NOT retell it section by section or quote more than a short phrase of it.

#### Scenario: The summary speaks to the Topic

- **WHEN** an author on a home espresso Topic shares an article about grinder burrs
- **THEN** the summary says what the article offers a home espresso reader, in a few sentences

### Requirement: A summary that quotes the page is written again

A link Topic Post's summary that repeats ten or more words of the page's text in a row, or a page sentence of eight or
more words with at least three in four of its words kept in order, outside the article's title, SHALL be written again
once with the reason. A second one that does SHALL NOT be stored.

#### Scenario: A quoting summary is rewritten

- **WHEN** the first summary repeats a twelve word sentence of the page
- **THEN** a second summary is written, and the stored one repeats no run of ten words

### Requirement: A teaser's summary says it is a preview

If the page's text is only a teaser, a paywall notice, or a page that blocks reading, the summary SHALL summarize
what was read and SHALL say that it is a preview of the article.

#### Scenario: A paywalled article

- **WHEN** an author shares a paywalled article whose fetched text is its first two paragraphs and a subscribe notice
- **THEN** the summary covers those paragraphs and says it is a preview

### Requirement: An unread page's take is written from its preview

A link Topic Post whose page was not read SHALL have Carl's Take written from its link preview's title and description
in the page text's place, with no article reading time. A page with neither SHALL have no take. The page's own
description SHALL never be stored or shown as Carl's Take, at publish or after.

#### Scenario: A failed fetch is read from its preview

- **WHEN** a link Topic Post's page could not be read and its preview holds a title and a description
- **THEN** Carl's Take is written from them in Carl's words, and the description itself is never shown as Carl's Take

### Requirement: A link Topic Post's image is its page's preview image

A link Topic Post's image SHALL be its page's stored link preview image, with no second fetch. An image at least 600
pixels wide that the image moderation finds clean SHALL show whole in the 3:2 frame over a blurred copy of itself, and
its origin SHALL be recorded as `linkPreview`. A page with no stored preview image, a smaller one, an unsafe Resource,
or an image the moderation flags or cannot check SHALL get the drawn image a written Topic Post gets.

#### Scenario: The card shows the article's image

- **WHEN** an author publishes a link to a page whose 1200 by 630 link preview image the moderation finds clean
- **THEN** the Topic Post's card shows that image, and its image origin is `linkPreview`

#### Scenario: A page with no image gets a drawn one

- **WHEN** an author publishes a link to a page with no link preview image
- **THEN** the Topic Post's image is drawn as a written Topic Post's is

#### Scenario: A flagged preview image is not used

- **WHEN** the image moderation flags a page's link preview image
- **THEN** the Topic Post's image is drawn, and the flagged image is stored nowhere under the Topic Post

### Requirement: A changed link changes only a page-sourced image

Publishing an edit that changes a published link Topic Post's link SHALL take the new page's link preview image as the
Topic Post's image while its origin is `linkPreview`. An image the author regenerated or uploaded SHALL stay.

#### Scenario: An uploaded image stays

- **WHEN** an author who uploaded their own image changes the Topic Post's link
- **THEN** the Topic Post keeps the uploaded image

### Requirement: The link Topic Post page leads with the article

A link Topic Post's page SHALL show the title, the byline row with Posted by and the Topic, and the details line with
the publish date, with no header image and no info popup. It SHALL then show the article's link card with the page's
image, the Coffee Break Discussion card, and the takes card: Carl's Take, then the author's note under "<username>'s
Take". The comment thread and the Visitors line SHALL follow, on the web and in the mobile app.

#### Scenario: The order of a link Topic Post's page

- **WHEN** a reader opens a published link Topic Post with a recording, a summary, and a note
- **THEN** the page shows the title, Posted by with the Topic, the details line with the date, the link card, the
  Discussion, Carl's Take, and the author's take, then the comments

#### Scenario: The image shows once

- **WHEN** a reader opens a link Topic Post whose image is its page's preview image
- **THEN** the image shows in the link card alone, and the header shows none

#### Scenario: A Topic Post with no note

- **WHEN** a reader opens a link Topic Post whose author wrote no note
- **THEN** the takes card shows Carl's Take alone

### Requirement: A link Topic Post's page reads without JavaScript

A public Topic's link Topic Post page SHALL render on the server for a visitor and a crawler with its link card, its
takes, and its comments. Its BlogPosting structured data SHALL name the article it shares as isBasedOn. A visitor who
may not read a Topic Post SHALL get its missing line from the server, never a loading state.

#### Scenario: A crawler reads a link Topic Post

- **WHEN** a crawler requests a public Topic's link Topic Post page
- **THEN** the html holds the link card with its link out, Carl's Take, the note, and isBasedOn with the article's url

#### Scenario: A visitor may not read the Topic Post

- **WHEN** a visitor without JavaScript requests a private Topic's Topic Post page
- **THEN** the page shows the missing line

### Requirement: The link card opens the article

The page's link card SHALL show the page's title, favicon, and domain, or the Topic Post's title without a preview
title, and the page's image only while it is the Topic Post's image, which passed the image moderation. A press SHALL
open the article in a new tab on the web and in the in-app browser in the mobile app.

#### Scenario: The card opens the article

- **WHEN** a reader presses the link card of a link Topic Post that shares a medium.com article
- **THEN** the article opens in a new tab, and the Topic Post page stays open

#### Scenario: An image the moderation did not pass is not shown

- **WHEN** a reader opens a link Topic Post whose page's preview image is narrower than 600 pixels or was flagged
- **THEN** the link card shows the title, the favicon, and the domain with no image

#### Scenario: A changed link's image waits for its moderation

- **WHEN** an author publishes an edit that changes a link Topic Post's link, and the new page's image is checked
- **THEN** the link card shows the new page with no image until that image passes and becomes the Topic Post's image

#### Scenario: A video link shows no player

- **WHEN** a reader opens a link Topic Post that shares a YouTube video
- **THEN** the link card names the video and youtube.com and opens the video on YouTube, with no embedded player

### Requirement: A link Topic Post's byline says Posted by

A link Topic Post's byline SHALL read Posted by <author> for <Topic> on its page, its card, and its card's info popup,
on the web and in the mobile app. A written Topic Post SHALL keep Written by.

#### Scenario: The two bylines

- **WHEN** a Topic shows a written and a link Topic Post by the same author
- **THEN** the written card reads Written by and the link card reads Posted by

### Requirement: A link Topic Post's card times its article

A link Topic Post's card SHALL show its image, and where a written Topic Post's card shows its reading time, the
article's reading time once Carl has read the page, or `<domain> ↗` until then, everywhere a Topic Post card shows: Open
Mic, Staff pick posts, New posts this week, Signature posts, House pick posts, and the Open Mic MCP view. The news and
the search results SHALL list it in the row they list every Topic Post in, with its image. A press SHALL open the Topic
Post's page on CarlNotes.

#### Scenario: A link card in New posts this week

- **WHEN** the home lists a link Topic Post that shares a medium.com article
- **THEN** its card reads the date and the article's reading time, or `medium.com ↗` until Carl reads the article,
  and a press opens the Topic Post's page

#### Scenario: A link Topic Post in the search results

- **WHEN** a search matches a link Topic Post's title
- **THEN** the result is the row every Topic Post gets, with the Topic Post's image, and a press opens the Topic Post's
  page

### Requirement: The page text stays private

A link Topic Post's page text SHALL be read only by its summary, its Coffee Break Discussion, and its safety judgment.
No page, card, popup, page head, feed, sitemap, search result, MCP result, email, or api response SHALL hold any of it.

#### Scenario: A sentence of the page appears nowhere

- **WHEN** a link Topic Post's page text holds a sentence found in neither its title, its note, nor its preview
- **THEN** that sentence is absent from the Topic Post's page html, its api read, the search results, the MCP reads, and
  the Topic's feed

### Requirement: A link Topic Post's publish is reported as one

`social_topic_post_publish` SHALL include whether the Topic Post is a link Topic Post, as `isLinkTopicPost`, with no
url and no text.

#### Scenario: A link publish is counted

- **WHEN** a team member publishes a link Topic Post
- **THEN** one `social_topic_post_publish` event is sent with the two ids, `isOwner` false, and `isLinkTopicPost` true

### Requirement: A Topic's actions menu offers New post

A Topic's actions menu SHALL offer New post with the edit icon, right above Share topic, to whoever may publish on the
Topic, on the web and in the mobile app. It SHALL create a draft and open it, as the Open Mic section's Post does.

#### Scenario: A team member starts a Topic Post from the menu

- **WHEN** a member of a team that holds the Topic chooses New post in the Topic's menu
- **THEN** a new draft opens in its editor

#### Scenario: A follower sees no New post

- **WHEN** a follower who may not publish opens the Topic's menu
- **THEN** the menu has no New post

### Requirement: A Topic Post's page loads in its kind's frame

While a Topic Post's page loads in the browser or the mobile app, it SHALL show a link Topic Post's loading frame for a
Topic Post the reader last opened or loaded as a link Topic Post, kept for the newest 200 in the web's local storage,
and a written Topic Post's frame otherwise. A draft the reader just created SHALL open in its editor with no loading
frame.

#### Scenario: A link card opens the link frame

- **WHEN** a reader presses a link Topic Post's card
- **THEN** the page shows the link Topic Post's loading frame until the Topic Post loads

#### Scenario: A Topic Post never opened shows the written frame

- **WHEN** a reader opens a link Topic Post's url for the first time from a pasted link
- **THEN** the page shows the written Topic Post's loading frame until the Topic Post loads

#### Scenario: A new draft opens with no frame

- **WHEN** an author chooses New post
- **THEN** the draft opens in its editor with no loading frame

### Requirement: Ground the takeaway in the shared article
A link Topic Post summary SHALL identify the main point and its audience, explain a connection to the Topic when supported and avoid adding unsupported claims, quoting the article or retelling it point by point.

#### Scenario: A source leaves a cause unexplained
- **WHEN** the article records a result without explaining its cause
- **THEN** Carl keeps the key facts and leaves that cause open

#### Scenario: An unrelated article
- **WHEN** the shared article is unrelated to its Topic
- **THEN** Carl explains the article without guessing why the reader shared it or inventing a connection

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
