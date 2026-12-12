# Spec Delta

## MODIFIED Requirements

### Requirement: Publishing needs a title and 300 words

Publishing a written Topic Post SHALL need a title of 1 to 120 characters and a body of at least 300 words, counted over
the body's text. A publish below either SHALL be rejected and SHALL keep the draft. The editor SHALL show the word
count, and the page's Publish SHALL stay disabled until the draft holds 300 words. A link Topic Post SHALL need a title
and a link instead, as the topic-post-links capability states. A published Topic Post SHALL show at once, with no
approval step.

#### Scenario: A short draft cannot publish

- **WHEN** an author's written draft holds 240 words
- **THEN** Publish is disabled beside the count, and a publish request sent anyway is rejected

#### Scenario: A post publishes at once

- **WHEN** an author publishes a draft of 320 words
- **THEN** the Topic Post is the first card of the Topic's section on the next read

#### Scenario: A link Topic Post needs no word count

- **WHEN** an author publishes a link Topic Post with a title, a link, and a 40 word note
- **THEN** the Topic Post is published

### Requirement: The body is rich text cleaned on the server

A written Topic Post's body SHALL be rich text held to the Tasting Notes editor's tag set, plus the Topic Post's own
body images with their places, a code block's language, and a block's left, center, or right alignment. Every save SHALL
pass the body through the sanitizer on the server, so markup outside that set is dropped whether it was typed or
pasted. A link Topic Post's body SHALL be its plain-text note, as the topic-post-links capability states. A Tasting
Note's body SHALL keep the editor's tag set alone. The editor SHALL be the Tasting Notes editor without its comment
thread.

#### Scenario: Pasted markup is cleaned

- **WHEN** an author pastes text holding a script tag and a styled table and saves
- **THEN** the stored body holds neither, and the words inside them that the tag set allows remain

#### Scenario: The editor has no comment thread

- **WHEN** an author opens the Topic Post editor in written mode on the web or in the mobile app
- **THEN** it shows the toolbar and the body, and no comment thread control

#### Scenario: A Tasting Note keeps no image

- **WHEN** a Tasting Note's body is saved holding an `img` with a url to a Topic Post's body image
- **THEN** the stored note body holds no `img`

### Requirement: A Topic Post has a page nested in its Topic's route

A published Topic Post SHALL have a page at `/topics/<topicId>/<topicSlug>/posts/<topicPostId>/<postSlug>`, the slug
being its title as url-safe words. The id alone SHALL resolve it, and a url with a missing or stale slug SHALL redirect
to the current one. A written Topic Post's page SHALL show, in order, the top row, the image, the title, the author's
byline with the reactions, the details line with the date, the discussion card, Carl's Take, the body, and the comment
thread. A link Topic Post's page SHALL show the order the topic-post-links capability states. It SHALL hold no chat of
its own.

#### Scenario: The discussion card sits above the body

- **WHEN** a reader opens a published Topic Post that has a discussion
- **THEN** the discussion card shows under the header and above the body, the comment thread shows under the body,
  and no chat panel shows on the page

#### Scenario: A renamed post redirects

- **WHEN** a request names a Topic Post's id with the slug of its earlier title
- **THEN** the response redirects to the url with the current slug

#### Scenario: A draft's url shows its author the editor

- **WHEN** an author opens their draft's url, and then another user opens it
- **THEN** the author sees the editor, and the other user is answered as for a Topic Post that does not exist

### Requirement: Every published Topic Post gets a generated image

Publishing SHALL draw a written Topic Post an image as a Topic's is drawn: a scene written from the Topic Post's fenced
text, the house style, and the same sizes. A link Topic Post SHALL take its page's link preview image, or the drawn
image without one, as the topic-post-links capability states. Until the image is stored, a card and the page SHALL show
the image's empty frame pulsing, still if the user asked for reduced motion. An image url SHALL be immutable and gated
by the Topic's visibility.

#### Scenario: A new post's card gains its image

- **WHEN** an author publishes a written Topic Post
- **THEN** its card shows the empty frame pulsing at once and the generated image once the render stores it

### Requirement: An AI summary shows in the Topic Post's info popup

Publishing SHALL write a summary of the Topic Post of at most 900 characters, billed to the publisher, from a written
Topic Post's text fenced as untrusted, or from a link Topic Post's page and note as the topic-post-links capability
states. A published edit that changes the text, or a link Topic Post's link, SHALL write it again, once for the edits
published within 30 seconds, at any time after the publish. The card's info popup SHALL show it, and SHALL say that
there are no notes yet while there is none. The page shows it as Carl's Take.

#### Scenario: Quick edits share one rewrite

- **WHEN** an author publishes three edits of a published Topic Post within 30 seconds
- **THEN** the summary is written once from the last published text

#### Scenario: An edit of the formatting alone writes no summary

- **WHEN** an author makes a published Topic Post's sentence bold, changes no word, and publishes the edit
- **THEN** the summary stays as it is

#### Scenario: The popup shows the summary

- **WHEN** a reader opens the info popup of a published Topic Post's card
- **THEN** it shows the summary under Carl's Notes

#### Scenario: A failed summary blocks nothing

- **WHEN** the summary call fails or the publisher's budget is spent
- **THEN** the Topic Post stays published and its popup says that there are no notes yet

### Requirement: The info popup follows the Topic's popup

A Topic Post's info popup SHALL show, in order: the title, a Written by section, or Posted by for a link Topic Post,
with the author's link, the reactions, and Share at the row's right, a Topic section with the Topic's image and link,
the Topic Post's image at full width, a Coffee Break Discussion section with the play button, then the recording's
date, length, and hosts, and Carl's Notes with the summary and a copy button. It SHALL leave out a missing image and
an unfinished recording.

#### Scenario: A published post shows every section

- **WHEN** a reader opens the popup of a published Topic Post with an image, a recording, and a summary
- **THEN** the popup shows the author with the reactions and Share, the Topic, the image, the discussion, and the notes

#### Scenario: A draft shows what it has

- **WHEN** an author opens the popup of their draft
- **THEN** the popup shows the author and the Topic, with no reactions, no Share, no discussion, and no notes yet

### Requirement: Published Topic Posts join the Topic's Scan context

A Scan's review context SHALL include the Topic's published Topic Posts after its attachments, newest first, each under
its title and cut at the length an attachment is read to, with the cut marked: a written Topic Post's text, and a link
Topic Post's summary and note, never its page text. They SHALL sit inside the review context's existing length limit
and its untrusted data fence. A draft and a deleted Topic Post SHALL never be included.

#### Scenario: A post steers the next Scan

- **WHEN** a Topic's owner publishes a Topic Post and the Topic's next Scan scores a page
- **THEN** the scoring context holds the Topic Post's title and text inside the fence

#### Scenario: A long post is cut

- **WHEN** a Topic Post's text is longer than the attachment read length
- **THEN** the context holds its text up to that length and a mark that it was cut

#### Scenario: A link Topic Post steers with its summary and note

- **WHEN** a Topic's next Scan follows the publish of a link Topic Post whose summary is written
- **THEN** the scoring context holds the Topic Post's title, its summary, and its note, and no sentence of the page text

### Requirement: The Topic Post page shows its details on their own line

A published Topic Post's page SHALL show its date, its reading time, or a link Topic Post's article's reading time in
its place, with the article's domain until Carl reads the article, the count of Comments and replies on its thread, on a
details line directly under the row of its byline and reactions, on the web and in the mobile app. The count SHALL show
only above zero, right after the reading time, and SHALL follow a Comment posted or deleted on the page. The Topic
Post's card and info popup SHALL keep their own lines.

#### Scenario: The details sit under the byline's row

- **WHEN** a reader opens a Topic Post published on November 10, 2026 that takes three minutes to read and has four
  Comments and replies
- **THEN** the row reads "Written by" with the author, the Topic, and the reactions, and the line under it reads
  "Nov 10, 2026 · 3 min read · 4 hot takes"

#### Scenario: A post with no Comment shows no count

- **WHEN** a reader opens a published Topic Post whose thread is empty
- **THEN** the details line reads the date and the reading time alone

#### Scenario: A posted Comment raises the count

- **WHEN** a user posts the first Comment on a Topic Post's page
- **THEN** the details line reads "1 hot take" after the reading time without a reload

#### Scenario: A link Topic Post's details time its article

- **WHEN** a reader opens a link Topic Post published on November 10, 2026 that shares a medium.com article of 2,500
  words
- **THEN** the row reads "Posted by" with the author and the Topic, and the line under it reads
  "Nov 10, 2026 · 10 min read", or "Nov 10, 2026 · medium.com ↗" until Carl reads the article

### Requirement: A published Topic Post is editable by its author at any time

A published Topic Post's title and body SHALL be editable by its author at any time after its publish, and a link
Topic Post's link too. An edit SHALL save as an unpublished edit beside the published Topic Post: its author SHALL read
the Topic Post with the edit, and every other reader SHALL read the published Topic Post until the author presses
Publish. The publish of an edit SHALL keep the 300 word minimum of a written Topic Post, and a link Topic Post's link
and its note limit, SHALL classify the texts the edit adds and screen a changed link's page, and SHALL keep the edit
unpublished if any of them fails. A read SHALL tell the client whether the caller wrote the Topic Post and whether they
may edit it. An edit and its publish SHALL count toward no daily write limit, except an edit's publish that changes a
link Topic Post's link, which counts as a publish does.

#### Scenario: A published post's editor saves ten seconds after the last change

- **WHEN** an author stops typing in a published Topic Post
- **THEN** the editor saves ten seconds later, or at once if the page is left, and a draft still saves after one second

#### Scenario: An edit soon after the publish is saved

- **WHEN** an author corrects a sentence ten minutes after publishing
- **THEN** the author's page shows the corrected body with Edited and Publish, and other readers see the published body
  until the author presses Publish

#### Scenario: An edit a month later is saved

- **WHEN** an author corrects a sentence a month after publishing and presses Publish
- **THEN** every reader's page shows the corrected body

#### Scenario: A flagged edit stays unpublished

- **WHEN** an author's edit adds a paragraph that the moderation flags, and the author presses Publish
- **THEN** the publish is refused and readers keep the published body

#### Scenario: Edit is never disabled for the author

- **WHEN** the author opens the menu of their Topic Post a day after publishing, on the web or in the mobile app
- **THEN** Edit post is enabled and opens the editor

## ADDED Requirements

### Requirement: A Topic Post's page leads with a row of actions

A Topic Post's page SHALL lead, on the web and in the mobile app, with its Topic's Join Team, Team Up, or Follow at the
left, by the Topic page's rules. Its right SHALL hold Draft or Edited beside a highlighted Publish for the author of a
draft or an unpublished edit, and otherwise a highlighted Share on a published Topic Post. The editor SHALL lead with
New post or Edit post and a highlighted Done. Done SHALL save and open the Topic Post, and the title SHALL show no info
popup.

#### Scenario: A draft publishes from the Topic Post

- **WHEN** an author writes a new draft and presses Done
- **THEN** the Topic Post opens with Draft beside Publish, and Publish publishes it

#### Scenario: A reader shares from the page

- **WHEN** a visitor opens a published Topic Post of a public Topic
- **THEN** the row shows Follow at its left and Share at its right, and the title has no info popup

### Requirement: Carl's Take shows on every Topic Post's page

A published Topic Post's page SHALL show Carl's Take in a card after the Coffee Break Discussion card, on the web and
in the mobile app, in Carl's first person. A link Topic Post's note SHALL follow under "<username>'s Take", and a
written Topic Post's body SHALL follow the card. Within five minutes of a publish, or of an edit's publish that changed
a link Topic Post's link, with no summary yet, the card SHALL show "Carl is reading…".

#### Scenario: A written Topic Post's take comes before its body

- **WHEN** a reader opens a published written Topic Post with a summary
- **THEN** the page shows the Discussion card, then Carl's Take, then the body

#### Scenario: A new Topic Post shows Carl reading

- **WHEN** a reader opens a Topic Post two minutes after it was published, before its summary is written
- **THEN** the card shows "Carl is reading…"

### Requirement: Carl's Take plays aloud and its author may write it again

Carl's Take SHALL show a play button after its heading that reads the summary aloud in Carl's voice for a signed-in
reader. Its author SHALL see Regenerate, which writes the summary again on the author's budget and shows "Carl is
reading…" until the new one is stored. A spent budget SHALL say so and keep the summary as it was. With no
summary and Carl not reading, the author SHALL see the card read "Carl has no take on this post yet." with Regenerate,
and anyone else SHALL see no card.

#### Scenario: A reader listens to the take

- **WHEN** a signed-in reader presses the play button beside Carl's Take
- **THEN** the summary plays in Carl's voice

#### Scenario: The author writes the take again

- **WHEN** the author presses Regenerate on their published Topic Post
- **THEN** Carl's Take reads "Carl is reading…" and then the new summary

#### Scenario: A reader sees no Regenerate

- **WHEN** a reader who is not the author opens the page
- **THEN** Carl's Take shows no Regenerate

#### Scenario: An author with no take may write one

- **WHEN** the author opens their link Topic Post an hour after publishing, and Carl wrote no take
- **THEN** Carl's Take reads "Carl has no take on this post yet." with Regenerate, and a reader sees no Carl's Take
