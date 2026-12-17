# topic-widgets Specification

## Purpose
The topic widget puts a live card for one public topic on another site, inside a frame that the site embeds, and hands
out the snippet that embeds it. Every link in the card opens CarlNotes and says it came from the widget.

## Requirements

### Requirement: The widget route renders a public topic's card

`GET /embed/topics/<topicId>` SHALL render a public topic’s image, name and short description from the page head.
The card SHALL show one **Follow** link, followed by its five newest findings with their titles, Carl’s
relevance lines and chapter pills, film first. The latest Coffee Break film and podcast episode SHALL appear below
in the same two labeled rows as the topic popover. The brand mark SHALL link to CarlNotes on every plan.
The embedded card and both live previews SHALL place **Follow** at the top right beside CarlNotes at every width.

#### Scenario: Follow shares the brand row

- **WHEN** a public widget opens in a narrow, medium or wide frame
- **THEN** **Follow** sits at the right of the CarlNotes header on the same row
- **AND** the linked topic name starts level with the top of the image below the brand row

#### Scenario: The description wraps below the topic image

- **WHEN** the description extends past the bottom of the image
- **THEN** it starts immediately below the title and continues at the left edge beneath the image without a line limit
- **AND** the findings begin below both the text and image, even when the description is absent

#### Scenario: A reader resizes the widget

- **WHEN** the reader widens or narrows the widget while **Follow** has keyboard focus
- **THEN** the same link stays focused at the top right with the same destination
- **AND** exactly one Follow link appears in the document and in the tab order

#### Scenario: A public topic renders its card

- **WHEN** a browser requests `/embed/topics/<topicId>` for a public topic with findings and a published podcast episode
- **THEN** the response is a 200 page with the topic's image, name, Carl's short line, Follow, the five newest
  findings with their relevance lines in a card, and below them the film and podcast episode rows

#### Scenario: A topic with no findings yet

- **WHEN** the widget renders a public topic that has no findings
- **THEN** the card shows Carl's line that the first findings land after the first scan, and no empty table

#### Scenario: A topic with no podcast episode

- **WHEN** the widget renders a public topic with no published podcast episode
- **THEN** the card leaves out the film and podcast episode rows and the findings' chapter pills

#### Scenario: A podcast episode with no film

- **WHEN** the latest podcast episode has no ready film
- **THEN** the card shows the podcast episode's row and no film row

#### Scenario: A finding row has no table columns

- **WHEN** the widget lists its findings
- **THEN** each row shows the title, the relevance line, and the chapter pills, with no header, source, or date

### Requirement: The widget shows public topics alone

The widget SHALL show a topic only if the topic is public and its owner is under no admin block. For an invite topic,
a private topic, a deleted or unknown topic, and a topic whose owner is under an admin block, the widget route SHALL
respond 404 with Carl's not-found line, the same line for every case, and SHALL render nothing of the topic.

#### Scenario: An invite topic is not found

- **WHEN** a browser requests the widget of an invite topic
- **THEN** the response is a 404 with Carl's not-found line, and neither the topic's name nor its image appears

#### Scenario: A private topic is not found

- **WHEN** a browser requests the widget of a private topic
- **THEN** the response is a 404 with the same not-found line

#### Scenario: A deleted topic is not found

- **WHEN** a browser requests the widget of a deleted topic or an id no topic has
- **THEN** the response is a 404 with the same not-found line

#### Scenario: An admin-blocked owner's topic is not found

- **WHEN** a browser requests the widget of a public topic whose owner is under an admin block
- **THEN** the response is a 404 with the same not-found line

#### Scenario: A topic made private leaves its widget

- **WHEN** an owner makes a public topic private and a browser then requests its widget without a session
- **THEN** the request reaches the origin and responds 404 with the not-found line

### Requirement: The widget reads the public topic page read

The widget SHALL read the topic page read a visitor reads, from the topic's visitor copy, and SHALL render on the
server as a visitor whatever cookie the request brings. The widget route SHALL pass the page render rate limit that
every rendered page passes. The topic page read SHALL say whether a widget shows the topic, an optional field a client
that predates it may leave unread.

#### Scenario: A signed-in browser gets the visitor's card

- **WHEN** a browser with a CarlNotes session cookie requests a public topic's widget
- **THEN** the page renders on the server from the visitor's page read and shows no state of that user

#### Scenario: The page read says whether the widget shows the topic

- **WHEN** the api builds a topic's page read
- **THEN** it holds `isTopicWidgetShown`, true for a public topic whose owner is under no admin block, false otherwise

#### Scenario: Widget renders share the page render limit

- **WHEN** one address requests more widget renders than the page render rate limit allows
- **THEN** the requests past the limit are rejected as every other page render past it is

### Requirement: Only the widget route may be framed by another site

Every widget route response SHALL send a content security policy with `frame-ancestors *` in place of
`frame-ancestors 'none'`, with the default policy's other directives unchanged, and SHALL send
`X-Robots-Tag: noindex`. It SHALL set no cookie. No other route SHALL change its framing rule.

#### Scenario: The widget may be framed

- **WHEN** a browser requests `/embed/topics/<topicId>`
- **THEN** the response's policy sends `frame-ancestors *`, keeps `object-src 'none'`, and the page renders inside a
  frame on another site

#### Scenario: The topic page still blocks framing

- **WHEN** a browser requests the same topic's page at `/topics/<topicId>/<slug>`
- **THEN** its policy sends `frame-ancestors 'none'`

#### Scenario: The widget sets no cookie

- **WHEN** a browser requests a widget, found or not found
- **THEN** the response has no `Set-Cookie` header

#### Scenario: The widget is not indexed

- **WHEN** a crawler fetches a widget url
- **THEN** the response has `X-Robots-Tag: noindex`, and the sitemap and the llms files name no widget url

### Requirement: Only the embed routes skip the root's session read

A page after `/embed` SHALL render without reading the session, so a widget view sends no request to the auth api.
Every other route SHALL read the session in the root as it does today, signed in or not.

#### Scenario: A widget view reads no session

- **WHEN** a browser renders `/embed/topics/<topicId>`
- **THEN** the page sends no request to the auth api and renders with no signed-in user

#### Scenario: Every other route keeps the root's session read

- **WHEN** a browser renders the home, a topic page, the sign-in page, or a signed-in route
- **THEN** the root reads the session as it does today, and a signed-in user's pages show that user

### Requirement: The widget keeps the topic page's cache lifetime

A shared widget response SHALL be held exactly as long as the public topic page is: the topic's visitor copy for 30
seconds, and the edge's copy under the same `Cache-Control` and `CDN-Cache-Control` the rendered topic page is sent
with. It SHALL carry the topic's page tag. A finished Scan or a published Podcast Episode SHALL reach the widget
when those copies expire, within about two and a half minutes, with no purge of its own.

#### Scenario: The widget's headers match the topic page's

- **WHEN** the origin sends a shared widget response and a shared topic page response for the same public topic
- **THEN** both send the same `Cache-Control` and `CDN-Cache-Control`, and both `Cache-Tag` headers name the topic's
  page tag

#### Scenario: A brew reaches the widget when its copies expire

- **WHEN** a Scan of a public topic finishes with new findings while the edge holds a widget copy
- **THEN** no purge request is sent, and a widget request a few minutes later renders the new findings

### Requirement: Every widget link opens CarlNotes in a new tab with the widget ref

Every link in the widget SHALL open its CarlNotes page in a new tab, never inside the frame, and SHALL carry
`ref=topic-widget` in its url. Follow SHALL open the topic's page, where a visitor signs in and follows. Each finding
SHALL open the finding on its topic's page. The film and podcast episode rows' titles SHALL open the podcast
episode's page.

#### Scenario: Follow opens the topic page

- **WHEN** a visitor activates Follow in the widget
- **THEN** a new tab opens the topic's page with `ref=topic-widget`, and the frame stays on the widget

#### Scenario: A finding opens on CarlNotes

- **WHEN** a visitor activates a finding's title in the widget
- **THEN** a new tab opens the topic's page at that finding with `ref=topic-widget`, never the Resource's own url

#### Scenario: Subscribe opens the feed dialog on CarlNotes

- **WHEN** a visitor activates Subscribe under the film row's details or at the podcast episode row's end
- **THEN** a new tab opens the podcast episode's page with `ref=topic-widget` and its Subscribe dialog open on the film
  feed or the podcast feed

#### Scenario: A podcast episode row opens on CarlNotes

- **WHEN** a visitor activates the title of the film's or the podcast episode's row
- **THEN** a new tab opens the podcast episode's page with `ref=topic-widget`

#### Scenario: A copied link keeps the ref

- **WHEN** a visitor copies a widget link's address or opens it with a middle click
- **THEN** the url holds `ref=topic-widget`

#### Scenario: The landing page reports the ref

- **WHEN** a page opens from a url with `ref=topic-widget`
- **THEN** its visit is reported with the widget ref, and the reported url still has no query string

### Requirement: The Coffee Break podcast episode plays inside the widget

The podcast episode row's play button and a finding's podcast pill SHALL play the latest podcast episode's audio
inside the frame. The film row's play button and a finding's film pill SHALL open the film's Video dialog inside the
frame. If the audio fails, the widget SHALL link to the podcast episode's page in place of the player.

#### Scenario: The podcast episode plays in the frame

- **WHEN** a visitor activates the widget's play button
- **THEN** the podcast episode's audio plays inside the frame, and the frame grows to show the player

#### Scenario: The film plays in the frame

- **WHEN** a visitor activates the film row's play button
- **THEN** the film's Video dialog opens inside the frame and plays the film

#### Scenario: A blocked player falls back to a link

- **WHEN** the browser blocks the podcast episode's audio
- **THEN** the widget shows a link that opens the podcast episode's page in a new tab with `ref=topic-widget`

### Requirement: The widget follows the visitor's theme unless the snippet forces one

With no `theme` in its url, the widget SHALL render in the visitor's operating system color scheme, whatever theme a
CarlNotes page saved. With `theme=light` or `theme=dark`, it SHALL render in that theme. Any other value SHALL render
as if no theme were given.

#### Scenario: A dark visitor sees a dark widget

- **WHEN** a visitor whose system prefers dark opens a page that embeds the widget with no theme
- **THEN** the widget renders dark before first paint

#### Scenario: The snippet forces light

- **WHEN** the widget url holds `theme=light` and the visitor's system prefers dark
- **THEN** the widget renders light

#### Scenario: An unknown theme falls back to the visitor's

- **WHEN** the widget url holds `theme=sepia`
- **THEN** the widget renders in the visitor's system color scheme

### Requirement: The resize script sizes each widget frame to its content

`GET /topic-widget.js` SHALL return a script that resizes every widget frame on the embedding page to the height its
frame reports. The widget SHALL report its document's height to its parent whenever that height changes. The script
SHALL accept a height only from a message sent by the CarlNotes origin, of the widget's message type, from the window
of a widget frame on the page, and SHALL ignore a height that is not a finite number in its allowed range.

#### Scenario: A frame grows to its content

- **WHEN** a widget frame reports a height of 640
- **THEN** the script sets that frame's height to 640 pixels and leaves every other frame alone

#### Scenario: Two widgets size independently

- **WHEN** a page embeds two widgets and each reports its own height
- **THEN** each frame takes the height its own window reported

#### Scenario: A message from another origin is ignored

- **WHEN** a window of another origin posts a message of the widget's type
- **THEN** no frame changes height

#### Scenario: A malformed height is ignored

- **WHEN** a widget frame reports a height that is negative, not a number, or past the allowed range
- **THEN** its frame keeps its height

#### Scenario: The script is cached

- **WHEN** a browser requests `/topic-widget.js`
- **THEN** the response is JavaScript sent with `Cache-Control: public, max-age=3600` and the edge headers of every
  unhashed public file, under the `rendered` tag that a release purges

### Requirement: The widget takes the embedding site's font

Each time the resize script sizes a widget frame, it SHALL send that frame's window the font family of the element
around the frame, with the CarlNotes origin as the message's target. Every element of the widget, its headings and
buttons included, SHALL then show that font. Until a font arrives, the widget SHALL show the system sans-serif font.

#### Scenario: A sized widget takes the site's font

- **WHEN** a page whose text is in Georgia embeds the widget with the resize script
- **THEN** the widget's headings, findings, and buttons show Georgia

#### Scenario: A frame without the script keeps the system font

- **WHEN** a site adds the frame from the Embed URL without the resize script
- **THEN** the widget shows the system sans-serif font

### Requirement: The widget accepts only a plain font list

The widget SHALL accept a font only from its parent window, of the font message's type, and only if it is a plain font
list of letters, digits, quotes, commas, periods, hyphens, and spaces.

#### Scenario: A value that is not a font list is ignored

- **WHEN** the parent window sends a font message whose value holds a semicolon, a url, or is not a string
- **THEN** the widget keeps the font it had

### Requirement: The resize script asks loaded frames for their height

When it loads, the resize script SHALL ask every widget frame already on the page for its height, with the CarlNotes
origin as the message's target. The widget SHALL answer a request from its parent window with its height.

#### Scenario: A frame that reported before the script loaded still resizes

- **WHEN** a widget reports its height before the script on its page has loaded
- **THEN** the script asks that frame for its height on load, and the frame takes the height it answers

### Requirement: The format builder writes the widget's three formats for a chosen theme

One builder, shared by web and mobile, SHALL return the widget's formats for a topic and a theme of Auto, Light, or
Dark: HTML, the frame and the resize script; Embed URL, the frame's url alone; and Prompt, an instruction for a coding
agent. Light and Dark SHALL add `theme=light` or `theme=dark` to the frame's url in every format, and Auto SHALL add
no theme.

#### Scenario: Auto writes no theme

- **WHEN** the builder writes the formats with Auto
- **THEN** the Embed URL is `https://carlnotes.com/embed/topics/<topicId>`, and the HTML's frame names the same url

#### Scenario: Dark reaches every format

- **WHEN** the builder writes the formats with Dark
- **THEN** the Embed URL, the HTML's frame, and the HTML inside the Prompt each end the frame url with `?theme=dark`

#### Scenario: The HTML names the topic

- **WHEN** the builder writes the HTML for a topic whose name holds a quote or an angle bracket
- **THEN** the frame's title names the topic on CarlNotes with those characters escaped, and the script tag loads
  `https://carlnotes.com/topic-widget.js`

### Requirement: The Prompt includes the HTML snippet verbatim

The Prompt format SHALL hold the HTML format verbatim, with the chosen theme, and SHALL tell the agent to add it on the
page the person names, or else where the site shows news, press, or updates; to fit the site's framework, a component
in React, Next.js, Vue, Svelte, or Astro that loads the script once, or the snippet as is in plain HTML; to allow the
CarlNotes origin in the site's Content-Security-Policy `frame-src` and `script-src` if the site sets one; and to change
nothing else.

#### Scenario: The prompt holds the snippet

- **WHEN** the builder writes the Prompt for any theme
- **THEN** the Prompt contains the HTML format of the same theme exactly, character for character

#### Scenario: The prompt names placement, framework, policy, and scope

- **WHEN** a coding agent reads the Prompt
- **THEN** it reads where to put the widget, how to fit each named framework and plain HTML, which policy directives
  to extend with `https://carlnotes.com`, and to change nothing else

### Requirement: A topic's name reaches the formats on one line

The topic's name SHALL reach the Prompt and the frame's title on one line, quoted in the Prompt as a label, because
the topic's owner wrote it and the person copying the Prompt may be someone else.

#### Scenario: A topic name cannot add an instruction

- **WHEN** a topic's name holds a line break followed by an instruction
- **THEN** the Prompt and the HTML's frame title show the name on one line, and the Prompt quotes it as a label

### Requirement: A follow clicked before sign-up is kept

A signed-out visitor's Follow on a topic page SHALL keep that topic in the tab's session storage before sending them to
sign up. Once they return to that topic's page signed in, the page SHALL follow the topic, unless they follow it
already, and clear the kept topic. A url SHALL NOT follow a topic, so another site cannot follow one for a visitor.

#### Scenario: Signing up from Follow follows the topic

- **WHEN** a signed-out visitor clicks Follow on a public topic's page, signs up in the same tab, and returns to it
- **THEN** the page follows the topic and shows the Following toast

#### Scenario: The kept follow is used once

- **WHEN** the visitor unfollows the topic and reloads its page
- **THEN** the page does not follow it again

### Requirement: A follow after an unfollow turns the topic's email back on

An unfollow SHALL turn the subscription's email preference off. A Follow from a topic page, the topic widget's return,
the MCP server, or an invite's acceptance SHALL turn the email back on if the subscription was inactive, and SHALL leave
an active subscription's preference as it is. The Activity page's Active switch SHALL keep the preference as it was,
because its own Emails switch sits beside it.

#### Scenario: Following again sends the topic's emails again

- **WHEN** a user unfollows a topic and then clicks Follow on its page
- **THEN** the subscription is active with its email on, and the next scan's email reaches them

#### Scenario: A follower who turned the email off keeps it off

- **WHEN** an active follower with the email turned off follows the topic again through the MCP server
- **THEN** the email stays off

#### Scenario: The Activity page's Active switch leaves the email off

- **WHEN** a user switches a deactivated subscription's Active back on from the Activity page
- **THEN** the subscription is active and its email stays off

### Requirement: A url opens the podcast episode page's Subscribe dialog

A podcast episode's page SHALL open its Subscribe dialog on arrival if its url's `subscribe` value is `audio` or
`video`, on the podcast feed or the film feed. Any other value SHALL leave the dialog closed.

#### Scenario: The film feed opens from a url

- **WHEN** a browser opens a podcast episode's page with `?subscribe=video`
- **THEN** the Subscribe dialog shows with Films chosen

#### Scenario: An unknown value opens nothing

- **WHEN** a browser opens a podcast episode's page with `?subscribe=film`
- **THEN** the page shows with no dialog open

### Requirement: The widget dialog copies a chosen format and theme

The Add Widget option SHALL open a dialog titled **Inspection Widget** for an inspection Topic and **Topic Widget**
for any other Topic. The dialog SHALL offer a theme choice of Auto, Light, and Dark that
starts on Auto above the live widget in the chosen theme, a format choice of HTML, Embed URL, and Prompt that starts
on HTML, the chosen format's text, and a Copy button that confirms a copy only after the clipboard took it.

#### Scenario: The title follows the Topic type on web and mobile

- **WHEN** a user activates Add Widget on a public inspection Topic
- **THEN** the heading reads **Inspection Widget** even when the client does not recognize the Inspection kind
- **AND** a Topic with no Inspection kind opens **Topic Widget**

#### Scenario: The dialog shows the theme above the live widget

- **WHEN** a user activates Add Widget on a public topic
- **THEN** the dialog shows Auto, Light, and Dark above the topic's live widget

#### Scenario: The live widget follows the theme

- **WHEN** the user chooses Dark
- **THEN** the live widget reloads at the widget path with `?theme=dark`

#### Scenario: The dialog opens on Auto and HTML

- **WHEN** a user activates Add Widget on a public topic
- **THEN** the dialog shows Auto and HTML chosen and the HTML snippet with no theme

#### Scenario: Changing the theme rewrites the shown format

- **WHEN** the user chooses Dark and then Prompt
- **THEN** the dialog shows the Prompt holding the HTML snippet with `?theme=dark`

#### Scenario: Copy confirms a copy that happened

- **WHEN** the user activates Copy and the clipboard takes the text
- **THEN** the button reads Copied, and it does not if the clipboard rejected the copy

### Requirement: The dialog's live widget loads from this app

The dialog's live widget SHALL load from this app's own origin, in a frame of fixed height that scrolls. On web it
SHALL take the dialog's font, the way an embedding site's widget takes the site's.

#### Scenario: A theme change keeps the tabs in place

- **WHEN** the user switches between Light and Dark
- **THEN** the live widget reloads in its fixed-height frame and the tabs below it do not move

### Requirement: Web and mobile share one copy dialog

Web and mobile SHALL render the widget dialog from one shared implementation over each app's own controls, and the
mobile share sheet SHALL open it as the web share menu does. The inspection README badge's dialog SHALL be the same
copy dialog on both apps, unchanged for its reader.

#### Scenario: The mobile app opens the same dialog

- **WHEN** a user presses Add Widget in the mobile share sheet of a public topic
- **THEN** the sheet closes and the same dialog opens, with the same choices, formats, and text as on the web

#### Scenario: The README badge dialog is unchanged

- **WHEN** a user opens an inspection's README badge dialog on web or mobile
- **THEN** it shows the same title, line, formats, and Copy as before
