# topic-detail-page Specification

## Purpose

Describe what a reader can see and do on a Topic page, including the controls and content specific to Skill and Inspection Topics.

## Requirements

### Requirement: The topic page renders a Topic's detail view

`/topics/:id` SHALL render the Topic detail view in the homepage's visual system.

#### Scenario: A reader loads the Topic page

- **WHEN** a reader opens a Topic
- **THEN** first show a control row aligned with the homepage's — the shared All/Unread toggle left and the owner's Run-now block right (per scan-history) — then `← All topics` as a plain text link, then a full-width title row with the Topic name in the display font and the unread-Findings count ("N new") right-aligned — the count opening the same Topic info popover the homepage's count does, anchored to itself — and a tags row with the Topic's tag pills left-aligned. The control row and back link SHALL render statically before the payload loads — never animating in — with the Run-now trigger disabled until the quota is known and its quota line hydrating in once it is. The header, findings, and history sections SHALL play the homepage's staggered hydrate entrance (honoring prefers-reduced-motion), the homepage's ambient steam background SHALL sit behind the page, and the loading skeleton SHALL mirror the body below the static controls: header, findings rows, and the history-plus-card layout.
- **AND** Action icons SHALL sit right-aligned on the `← All topics` back-link line as bare glyphs matching the ⓘ icon weight, styled without button chrome but implemented as keyboard-focusable icon buttons with accessible labels and a visible focus ring: for the owner a ✎ edit and 🗑 delete icon; for a non-owner a 🔔 subscribe bell when visibility is public or invite. An owner never gets a bell, since they already hold the Topic, and private topics SHALL never show the bell.

#### Scenario: Owner sees edit and delete, no bell
- **WHEN** the owner views their invite-visibility Topic
- **THEN** the back-link line shows ✎ and 🗑 as bare glyphs (no bell, since the owner already holds the Topic), and the title row shows the unread count

#### Scenario: Non-owner sees only the bell
- **WHEN** a non-owner views a public Topic
- **THEN** only the 🔔 bell renders, with no ✎ or 🗑

### Requirement: A right-rail info card summarizes the Topic

A single info card SHALL show the Topic’s details beside the History list.

#### Scenario: The card lists the Topic settings

- **WHEN** the Topic page shows the information card
- **THEN** Beside the History list (top-aligned with it, not with Findings), a single info card SHALL show, separated by thin dashed rules: Carl's Notes (the latest succeeded Scan's recap, when one exists); Carl's Prompt; Sources; Attachments as links where a url opens its page and a file downloads for the owner only; Schedule as the frequency, a muted "last scan" age, and how long that scan took; Visibility with its glyph (🔒 private, 🌐 public, ✉ invite); and, for the owner or an admin, this calendar month's total scan spend.
- **AND** The Sources section SHALL lead with one line per kind in the shared default-Source registry — today Carl's built-in web scout (the search Source, whose ingester derives queries from the topic prompt), labeled `web` — each shown as on or muted off, followed by one line per custom Source with a type glyph, its kind, and a config summary (feed host, subreddit, channel/playlist id, or a podcast's podcast id).

Carl's Notes, and the same recap wherever the scan-history and activity drill-downs render it, SHALL render through the sanitized markdown subset `injection-defense` requires: bold, lists, and headings render, a citation of a kept Finding's stored url renders as a real link, and every other link, image, or piece of raw HTML is neutralized into inert text — because a model wrote it from attacker-reachable content. A recap citing an item pruned since (or shown on a surface without the findings in hand, like the Activity drill-down) renders that citation inert rather than guessing.

#### Scenario: The info card renders every section
- **WHEN** the owner views a Topic with sources and a finished Scan
- **THEN** the card shows Carl's notes, the prompt, one line per registered default source plus per-custom-source kind + summary lines, the schedule with its last-scan age and duration, and the visibility glyph

#### Scenario: A topic without a search source shows the scout as off
- **WHEN** the user views a Topic that has no search Source
- **THEN** the Sources section still leads with the web scout line, muted and marked off

#### Scenario: A podcast source is listed as a custom one
- **WHEN** the user views a Topic carrying a `podcast` Source
- **THEN** it renders in the custom list with its own glyph and its show's podcast id, not in the default group

#### Scenario: Carl's notes link only to kept findings
- **WHEN** the latest Scan's recap cites a kept Finding's url and also contains a link elsewhere or HTML syntax
- **THEN** the kept citation renders as a real link, everything else shows as inert text with no clickable link and no embedded markup, and the recap's bold and lists still render

#### Scenario: A topic without a search source shows the web search as off
- **WHEN** the user views a Topic that has no search Source
- **THEN** the Sources section still leads with the web search line, muted and marked off

#### Scenario: A Google News source reads as its publisher
- **WHEN** the user views a Topic holding a Google News Source
- **THEN** it is listed among the custom Sources summarized by the publisher it covers, not by `news.google.com`

#### Scenario: A topic missing a default source shows it as off
- **WHEN** the user views a Topic that has no Source of a preselected kind
- **THEN** the Sources section still leads with that kind's line, muted and marked off

#### Scenario: A Bluesky account source shows its handle
- **WHEN** the user views a Topic with a bluesky Source
- **THEN** that custom source line summarizes it as the account's `@handle`

### Requirement: Access to the page follows Topic visibility

The topic page payload SHALL be served to the owner always, to an admin for any Topic (the single platform override, so an admin can open any Topic to edit or delete it), to anyone for public Topics, and for invite Topics only to users whose account email is invited or who already subscribe.

#### Scenario: A request for a restricted Topic

- **WHEN** a reader requests a private or invite Topic
- **THEN** Private Topics SHALL be served only to the owner or an admin. Access SHALL be decided through `isAllowed(user, "topic:view", topic)`.
- **AND** A request for a Topic that exists but is not visible to the caller SHALL be told how it is gated (`invite` or `private`), plus the Topic's name when the gate is `invite` — its owner hands that link out knowingly — and nothing else. A `private` answer SHALL reveal neither name, owner, nor content, since a private Topic's name alone can tell a stranger what its owner watches. A request naming a Topic id that matches no row SHALL get a bare not-found answer.

#### Scenario: An uninvited user cannot open an invite topic

- **WHEN** a signed-in user who is neither invited nor subscribed requests an invite Topic
- **THEN** the api answers that the Topic is gated as `invite`, and the page offers a way in rather than the Topic itself

#### Scenario: An admin can open any topic

- **WHEN** an admin requests a private Topic they do not own
- **THEN** the api serves the payload so the admin can edit or delete it

#### Scenario: A nonexistent topic reveals nothing

- **WHEN** a request names a Topic id that matches no row
- **THEN** the api answers not-found, the same answer a gated Topic's id would never give

### Requirement: The bell toggles this user's Subscription
The 🔔 bell SHALL toggle a Subscription for the current user through the api, rendering filled when subscribed and outline when not. Subscribing SHALL be permitted on public Topics for anyone and on invite Topics for invited users — where subscribing IS accepting the invite, activating the subscription from that moment and carrying the same next-scan disclaimer as the Activity page's accept control. The api SHALL reject subscription writes on private Topics.

#### Scenario: Subscribing persists
- **WHEN** a non-owner activates the bell on a public Topic and reloads
- **THEN** the bell renders filled and a Subscription row exists for that user

#### Scenario: The bell accepts an invite
- **WHEN** an invited user activates the bell on an invite Topic
- **THEN** their pending invite becomes an active subscription, and the next-scan expectation is shown

### Requirement: A failed last Scan is surfaced on the topic page

When a Topic's most recent Scan ended `failed`, the topic page SHALL say so and SHALL show that Scan's recorded error, so a Topic whose Sources have all stopped working is distinguishable from one that legitimately found nothing. The Scan history SHALL show the same error on a failed row. The rest of the page SHALL keep describing the last `succeeded` Scan — its recap, age, and duration — so a failed day does not erase the last real result.

#### Scenario: A topic whose newest Scan failed says so

- **WHEN** the owner opens a Topic whose most recent Scan ended `failed`
- **THEN** the page states that the last scan failed and shows the error recorded on that Scan

#### Scenario: A failed newest Scan does not replace the last succeeded recap

- **WHEN** a Topic has an older `succeeded` Scan with a recap and a newer `failed` Scan
- **THEN** the page still shows the succeeded Scan's recap and last-scan time, alongside the failure notice

#### Scenario: A quiet Topic is not mistaken for a failing one

- **WHEN** a Topic's most recent Scan `succeeded` but kept nothing
- **THEN** no failure notice is shown

### Requirement: The info card shows the Max results row
The topic info card SHALL show a "Max results" row rendering "Carl's top {max_results}" through the same shared info component its other rows use, with wording identical to the edit-topic modal's select.

#### Scenario: The row reflects the stored value
- **WHEN** a topic with `max_results` 15 renders its info card
- **THEN** a "Max results" row reads "Carl's top 15"

### Requirement: The topic page carries the same filter and sort as the feed
The topic page SHALL honor the same All / Unread / Bookmarked view — set through the shared search bar's Filters menu — and offer the same "Sort" menu (relevant / newest / trending) as the homepage feed, with the pinned bookmark group above the auto-kept Findings in every mode.

#### Scenario: The topic page sorts and filters like the feed
- **WHEN** a user switches the sort or filter on a topic page
- **THEN** the findings section behaves exactly as the homepage feed does for that mode

### Requirement: The topic page carries a docked Coffee Talk panel with three states

The topic page SHALL carry a chat panel labeled "Coffee Talk", docked bottom-right, in one of three states: collapsed to a pill, open, or enlarged to full screen.

#### Scenario: Initial panel size and conversation history

- **WHEN** the Topic page opens Coffee Talk
- **THEN** An empty conversation SHALL open by default on wide screens as the invitation to talk, and SHALL start at the collapsed pill on narrow screens, where the open panel would take the whole page. Once the conversation holds any exchange, every page load SHALL start at the pill, so a return visit gets the page and summons Carl on demand. The collapsed and open states SHALL NOT dim the page behind them, so the Findings a reply cites stay readable; only the enlarged state SHALL dim, since it occupies the page.

#### Scenario: The panel opens by default on a wide screen
- **WHEN** a user loads a topic page they may chat about on a wide screen, with no conversation yet
- **THEN** the Coffee Talk panel is docked bottom-right in its open state, with no page scrim

#### Scenario: An existing conversation starts at the pill
- **WHEN** a user loads a topic page where their conversation already holds an exchange
- **THEN** the panel starts as the collapsed pill on any screen size

#### Scenario: A narrow screen starts at the pill
- **WHEN** a user loads a topic page they may chat about on a narrow screen
- **THEN** the panel starts as the collapsed pill and opens on tap

#### Scenario: Collapsing leaves a pill and a fully usable page
- **WHEN** the user collapses the panel
- **THEN** it becomes a labeled pill bottom-right, the page is undimmed, and nothing on the page is obscured

#### Scenario: Enlarging fills the screen
- **WHEN** the user enlarges the panel
- **THEN** it fills the screen and the page behind it is dimmed

### Requirement: The message list grows to a maximum height and then scrolls
The open panel's message list SHALL start short and grow with the conversation up to a maximum height, after which it SHALL scroll internally rather than growing further.

#### Scenario: A short conversation renders short
- **WHEN** a conversation has one or two turns
- **THEN** the message list occupies only the height its messages need

#### Scenario: A long conversation scrolls internally
- **WHEN** a conversation's messages exceed the panel's maximum height
- **THEN** the panel keeps that height and the message list scrolls inside it

### Requirement: The composer placeholder names the Topic
The composer input's placeholder SHALL read `Chat about <topic name>` using the Topic's name, and SHALL fall back to `Chat about this topic` when the name is missing.

#### Scenario: The placeholder interpolates the name
- **WHEN** the panel renders for a Topic named "AI startups worth applying to"
- **THEN** the composer placeholder reads "Chat about AI startups worth applying to"

#### Scenario: A missing name falls back
- **WHEN** the panel renders for a Topic with no name
- **THEN** the composer placeholder reads "Chat about this topic"

### Requirement: The composer keys read like a chat

The composer SHALL be multiline: Enter SHALL send the draft, Shift+Enter SHALL break a line, and the box SHALL grow with
the draft to a cap before scrolling internally.

#### Scenario: Clearing a draft and closing the panel

- **WHEN** a reader edits a Coffee Talk draft
- **THEN** A non-empty draft SHALL offer a clear control that wipes it and returns
focus to the box, and the control SHALL hide while the draft is empty. Escape anywhere inside the panel SHALL collapse
it to the pill, and the composer SHALL take focus when the panel opens.

While the draft is empty and there is no attachment, voice chat is configured, and nothing is on its way, the send slot
SHALL hold the mic that starts a recording, at the send button's size, and a typed character or an attachment SHALL
bring the send button back.

#### Scenario: A draft clears from its own control
- **WHEN** a user with a non-empty draft clicks its clear control
- **THEN** the draft empties, focus returns to the composer, and the control hides

#### Scenario: Files attach from the paperclip or a paste
- **WHEN** a user picks files from the composer's attach control or pastes an image
- **THEN** each becomes a removable chip above the draft — a tiny thumbnail for an image, a named chip for text — until
  the send carries them

#### Scenario: A long paste folds into a chip
- **WHEN** a user pastes text past the chip threshold
- **THEN** the paste becomes a "Pasted text" chip with its size instead of filling the draft box

#### Scenario: Enter sends and Shift+Enter breaks a line
- **WHEN** the reader presses Enter with a non-empty draft
- **THEN** the turn sends, while Shift+Enter inserts a line break instead

#### Scenario: Escape collapses the panel
- **WHEN** the reader presses Escape with focus inside the panel
- **THEN** the panel collapses to its pill

#### Scenario: The composer takes focus on open
- **WHEN** the panel opens
- **THEN** the composer is focused and typing lands in it immediately

#### Scenario: The empty composer offers the mic
- **WHEN** the draft is empty
- **THEN** the send slot shows the mic, and a typed character replaces it with the arrow

### Requirement: Replies render full Markdown with sanitized links

Replies SHALL render Markdown formatting — emphasis, lists, code, tables, and headings — rather than raw text.

#### Scenario: Reply links, images and message bubbles

- **WHEN** a reply contains Markdown
- **THEN** A Markdown link SHALL render as a live link only for `http` and `https` destinations, routed through the shared link component so an external destination opens in a new tab with `noopener`; any other scheme SHALL render as inert text. Raw HTML SHALL NOT parse, and an image SHALL NOT auto-load — it SHALL render as a link to itself, since an auto-fetched image URL is an exfiltration channel for injected instructions. Messages SHALL render as bubbles rounded on three corners with the corner nearest their speaker squared.

#### Scenario: Formatting renders
- **WHEN** a reply contains Markdown lists, emphasis, code, tables, or headings
- **THEN** the panel renders them as formatted elements, not as literal Markdown source

#### Scenario: A web link is live and sandboxed
- **WHEN** a reply links an `https` URL
- **THEN** the panel renders a clickable link that opens in a new tab with `noopener noreferrer`

#### Scenario: A script scheme renders inert
- **WHEN** a reply contains a link whose destination is not `http` or `https`
- **THEN** the panel renders the link's text with no clickable destination

#### Scenario: Raw HTML does not render as markup
- **WHEN** a reply contains raw HTML
- **THEN** the panel renders it as text rather than parsing it as markup

#### Scenario: An image never auto-loads
- **WHEN** a reply contains a Markdown image
- **THEN** the panel renders a link to the image rather than fetching it

#### Scenario: Bubbles distinguish speaker
- **WHEN** the message list holds both a sent question and a received reply
- **THEN** each bubble is rounded with one squared corner on its own speaker's side

### Requirement: Waiting and streaming states use the coffee mug and a shimmer
While a turn is awaiting its first token, the panel SHALL show the animated steaming coffee mug rather than a generic spinner. While reply text is streaming in, the incoming line SHALL carry a shimmer.

#### Scenario: Waiting shows the steaming mug
- **WHEN** a turn has been sent and no reply token has arrived
- **THEN** the panel shows the animated steaming coffee mug

#### Scenario: Streaming text shimmers
- **WHEN** reply text is arriving incrementally
- **THEN** the incoming line carries a shimmer until the reply completes

### Requirement: The panel surfaces rejections in place of replies
A turn rejected for budget SHALL show an upgrade prompt in the message list, never a silent failure or a generic error.

#### Scenario: A budget rejection prompts an upgrade
- **WHEN** a turn is rejected because the user's remaining monthly budget cannot cover it
- **THEN** the panel shows an upgrade prompt in place of a reply

### Requirement: A signed-out visitor's composer is a signup funnel
A signed-out visitor on a visible Topic SHALL see the panel and type freely into its composer, and sending — Enter or
the arrow button — SHALL route to the signup page instead of posting a turn. The arrow SHALL stay enabled and SHALL show
a "Sign up to chit-chat" tooltip on hover. No anonymous request SHALL be posted to the chat api.

The visitor's mic SHALL route to signup the same way and SHALL never request the microphone.

#### Scenario: A visitor's send routes to signup
- **WHEN** a signed-out visitor types into the composer and presses Enter or the arrow
- **THEN** the app navigates to the signup page and no chat request is sent

#### Scenario: The visitor's arrow carries the signup tooltip
- **WHEN** a signed-out visitor hovers the enabled arrow button
- **THEN** a tooltip reads "Sign up to chit-chat"

#### Scenario: A visitor's mic routes to signup
- **WHEN** a visitor taps the mic
- **THEN** the browser goes to signup, and no permission prompt appears

### Requirement: The panel marks where word-for-word memory begins

When a conversation outgrows the verbatim character budget, the panel SHALL show a divider at the exchange where the model's word-for-word window starts, positioned by the same shared boundary walk the send uses.

#### Scenario: The reader reaches the memory divider

- **WHEN** the panel shows older messages above the divider
- **THEN** The copy SHALL be placement-relative so it stays true wherever the budget lands the boundary: "Carl has a lot on his mind. Everything above this line he skims, everything below he holds word for word." The line SHALL announce itself with a single shimmer sweep on render, then rest, honoring a reduced-motion preference by staying still. Exchanges above the divider SHALL still display and still ride to the model compacted, so the copy says skimmed rather than forgotten.

#### Scenario: A long conversation shows the memory line
- **WHEN** a conversation's exchanges outweigh the verbatim character budget
- **THEN** the divider sits at the boundary the shared walk computes, and older exchanges remain visible above it

#### Scenario: A short conversation shows no memory line
- **WHEN** a conversation fits inside the verbatim budget
- **THEN** no divider appears

### Requirement: Message footers offer copy and time on hover
Hovering a settled message on either side SHALL reveal a quiet footer: a copy control carrying a "Copy message" tooltip, and the turn's relative time. A reply's copy SHALL carry its raw Markdown, and a question's its text.

#### Scenario: A reply's footer shows copy and time
- **WHEN** the reader hovers a settled reply
- **THEN** a copy control with a "Copy message" tooltip and a relative time like "2 minutes ago" appear

#### Scenario: The reader's own message has the same footer
- **WHEN** the reader hovers one of their own messages
- **THEN** the same copy control and relative time appear

### Requirement: A gated topic's page offers a way in instead of a dead end

When a reader may not view a Topic, the topic page SHALL keep its own loading skeleton behind a notice naming how the Topic is gated (invite-only or private), so a pasted link never looks broken.

#### Scenario: Signed-in and signed-out readers at the gate

- **WHEN** a reader encounters a Topic access notice
- **THEN** The notice SHALL NOT dismiss into an empty page: closing it SHALL navigate to the homepage instead.

An invite Topic's name SHALL show in the page's own title position behind the notice, dimmed like a page almost there, while the notice itself stays generic — the gate reads like the invitation that linked there, and its owner hands the link out knowingly. A private Topic's name SHALL NOT appear in the gated page's content, and the gated api answer SHALL NOT include it, since a private Topic's name alone can tell a stranger what its owner watches. The page's head is the exception: like every Topic's page and every published Podcast Episode's page, a private Topic's page has its link-preview card, so a shared link previews, and the card and the page's title name the Topic.

The invite gate's Sign up action SHALL carry a signup attribution tag: the `src` marker stamped on the invitation email's link when the reader arrived through one, and the gate's own tag otherwise, so `signup_completed` counts what converted.
- **AND** A signed-out reader SHALL be offered a way in as the notice's action buttons, each carrying a return path back to the Topic, so completing one lands the reader back where they started. On an invite Topic the lead says to sign up and Sign up is the primary action, since the invitation email probably reached somebody new — with Log in beside it as the quiet secondary, because the invited address may already belong to an account the reader is not signed into. On a private Topic the only action SHALL be Log in, since only its owner and its teams can see it and a fresh account offers no way in. The notice SHALL NOT carry a close button or any action that merely leaves, beyond closing it.
- **AND** A signed-in reader who lacks access SHALL NOT be offered to log in, since that is not what stands between them and the Topic. They SHALL instead be told to ask the Topic's owner.

#### Scenario: A signed-out reader can sign in and return to the topic

- **WHEN** a signed-out reader opens an invite or private Topic they are not shown
- **THEN** the notice's actions offer a way in — Sign up leading with Log in beside it on an invite Topic, Log in alone on a private one — each carrying a return path to the Topic

#### Scenario: A signed-in reader without access is told to ask the owner

- **WHEN** a signed-in reader who lacks access opens a gated Topic
- **THEN** the notice asks them to reach the owner, and offers no sign-in link

#### Scenario: Closing the notice never leaves an empty page

- **WHEN** a reader closes the gate notice
- **THEN** they land on the homepage rather than on the Topic page with nothing to show

#### Scenario: A private Topic's gate never names the Topic

- **WHEN** a visitor opens a private Topic's page or one of its podcast episode pages
- **THEN** the notice and the page's content show no name and the gated api answer has none, while the page's head
  still has the Topic's card

### Requirement: The info card and popover number the findings under Carl's Top N

The topic info SHALL render the Topic's Findings as a numbered list under the scan note, in the info card and the info
popover alike — the scan email's list in app form: the rank, the linked title, the host, and the model's relevance
explanation at the note's own size.

#### Scenario: Findings in the card and history popover

- **WHEN** a reader opens the Topic card or a Scan’s popover
- **THEN** The explanations read inline there, where the findings feed keeps them behind a
hover a phone does not have. The section SHALL be titled `Carl's Top N`, N the finding count, and fall back to `Carl's
Notes` when the Topic has none.

In the card, Read more SHALL expand the note and its findings into the bounded scroll box the popover already uses, with
Read less sitting just below the box, so the card keeps its height and collapsing never needs a page-scroll back. The
popover SHALL show the same content in its scroll box outright.
- **AND** The clip and its Read more SHALL exist only with
JavaScript, which measures the note, so a client with no JavaScript reads the whole note and the whole list with no
toggle.
- **AND** The scan history's popover SHALL list the findings its own scan produced the same way, under that scan's note. Each
finding names its producing scan, so a scan's popover never borrows another scan's findings. A scan whose findings
are no longer among the topic's kept rows lists none.

#### Scenario: Expanding the card reveals the numbered findings

- **WHEN** a reader expands the info card's Read more on a Topic with Findings
- **THEN** the full note and the numbered finding list scroll together inside a bounded box, each entry linking its
  title and stating why Carl kept it, with Read less just below the box

#### Scenario: The popover carries the same list

- **WHEN** a reader opens the topic info popover on a Topic with Findings
- **THEN** its scroll box holds the note followed by the same numbered finding list, under the same Carl's Top N title

#### Scenario: A topic with no findings lists nothing

- **WHEN** the Topic has no Findings
- **THEN** the section stays titled Carl's Notes and renders the note alone, with no empty list under it

#### Scenario: The note shows whole without JavaScript

- **WHEN** a client with no JavaScript fetches a public Topic's page with a long scan note
- **THEN** the info card holds the whole note and the whole numbered list, unclipped, with no Read more

### Requirement: Every notes scroll box offers its content as Markdown for an AI

Each notes scroll box — Carl's Top N in the info card and popover, the brew diary popover, and the topic finding popover, on the topic page, the feed, the profile popup, and the Activity drill-down alike — SHALL show a copy control on hover or keyboard focus, tooltip `Copy Markdown for AI`.

#### Scenario: A reader copies a note

- **WHEN** a reader uses Copy Markdown for AI
- **THEN** Clicking it SHALL put the box's content on the clipboard as Markdown: the topic title as a link to its page, the topic prompt where the surface has it, the note, and the numbered findings as Markdown links with their relevance explanations; a finding popover copies its finding's linked title and explanation. The control SHALL confirm as a checkmark reading copied, then offer to copy again.

#### Scenario: Copying the notes hands an AI the full context

- **WHEN** a reader clicks the copy control on Carl's Top N
- **THEN** the clipboard holds the linked topic title, the prompt, the note, and the numbered finding links, and the control confirms with a checkmark

#### Scenario: A finding copies as a link

- **WHEN** a reader copies from a topic finding popover
- **THEN** the clipboard's Markdown includes the finding's title and url as a Markdown link above its relevance explanation

### Requirement: A poll reload of the topic page is served from a two-second cache

The topic page's reload while a Scan runs SHALL mark itself as a poll, and only a request marked as a poll SHALL be
served from the Redis store's read-through cache, keyed by the Topic and by the user, or by one key every visitor
shares, for two seconds.

#### Scenario: Updates during a Scan

- **WHEN** a reader follows a Scan while it runs
- **THEN** Two seconds is under the poll's shortest delay of three seconds, so one tab never reads the
same cached page twice and a second tab of the same user on the same Topic shares one page build.
- **AND** The web's poll while a
Scan runs SHALL read the Scan's status, as the status-reads capability states, and SHALL send the reload marked as a
poll once, if that status leaves in progress. A released app's poll SHALL keep reloading the page on its own interval. A
visitor's poll reload SHALL be sent with a three-second edge lifetime, as the edge-caching capability states. A reload
the page makes after the user's own edit SHALL NOT be marked as a poll and SHALL never be served from the cache, so a
save is never followed by a page from before the save. While Redis is unreachable every reload SHALL build the page
fresh.

#### Scenario: Two tabs share one build

- **WHEN** a user watches one Topic's scan in two tabs and both poll inside two seconds
- **THEN** the page is built once and both tabs receive it

#### Scenario: A save reloads fresh

- **WHEN** a user edits the Topic and the page reloads
- **THEN** the reload is not marked as a poll, is built fresh, and shows the edit

#### Scenario: A visitor's poll never serves a user's page

- **WHEN** a signed-out visitor and a signed-in user poll the same Topic inside two seconds
- **THEN** each receives the page built for them, because the cache is keyed by who asked

#### Scenario: The web's poll reads the Scan's status

- **WHEN** a user watches a Scan on the web until it finishes
- **THEN** each poll reads the Scan's status, and reads the page, marked as a poll, only when the status shows what the
  page does not: a new count while the Scan runs, and the Scan leaving running

### Requirement: Findings render as a five-row, collapsible list reusing the homepage row

A `▾ Findings` accordion (default expanded) SHALL list the Topic's Findings with the homepage row anatomy: title
(emphasized when unread, muted when read), muted source + age meta, and a right-aligned ⓘ popover with Carl's notes,
the fetched date, the view count, a mark-read/unread control, and thumbs.

#### Scenario: Filtering and revealing more rows

- **WHEN** a reader opens the Findings list
- **THEN** The list SHALL honor the app's shared view
filters — the All/Unread toggle and the resource-kind filters — exactly as the homepage does. The Findings SHALL be in
the HTML, up to fifty. At most five rows SHALL show with JavaScript, with a "+ N more / show less" expander for the
rest, and the expander SHALL be hidden without JavaScript, where every row shows. Row actions SHALL persist through the
api and refresh the page's own payload.

#### Scenario: Five findings show with an expander
- **WHEN** a Topic has seven Findings
- **THEN** five rows show and "+ 2 more" reveals the rest in place

#### Scenario: The Unread view narrows the findings
- **WHEN** the user selects Unread on the topic page
- **THEN** only unread Findings show, and selecting All restores the full list with read rows muted

#### Scenario: A reader without JavaScript sees the findings whole
- **WHEN** a client with no JavaScript fetches a public Topic with seven Findings
- **THEN** all seven rows are in the HTML and shown, with no expander

### Requirement: Carl's Notes show the newest recap that was written

The Topic's info card and the feed card SHALL show the recap of the newest succeeded Scan that wrote one, with
stopped Scans skipped, as the page's meta description already does. A later Scan that succeeded with an empty recap,
because it reviewed nothing or its recap call failed, SHALL NOT blank the note.

#### Scenario: A Scan that reviewed nothing keeps the note

- **GIVEN** a Topic whose last Scan wrote a recap, and a newer Scan that rediscovered only pages it already judged
- **WHEN** the topic page loads
- **THEN** Carl's Notes show the earlier Scan's recap

#### Scenario: A newer recap replaces the note

- **GIVEN** a Topic whose note shows an earlier Scan's recap
- **WHEN** a newer Scan succeeds and writes a recap
- **THEN** Carl's Notes and the feed card show the newer recap

### Requirement: The topic page arrives in one page read

`GET /api/topics/:id/page` SHALL return the topic page's head with the page, the head built from rows the page already
loads. A visitor's read SHALL be served from the Topic's 30-second copy, head included, as the page-reads capability
states. `GET /api/topics/:id` SHALL stay as it is, with no head in it, for a released app and for a poll reload.

#### Scenario: A topic render is one request

- **WHEN** the server renders a public topic page
- **THEN** its loader sends the page read alone, where it sent the head and the page as two

#### Scenario: A warm render costs no query

- **WHEN** the server renders one public topic page twice inside 30 seconds
- **THEN** the second render's read sends no query, where the head alone sent eight

#### Scenario: A poll and a released app read no head

- **WHEN** a released app or a poll reload reads `GET /api/topics/:id`
- **THEN** the response holds the page as before and no head

#### Scenario: A gated Topic still has its card

- **WHEN** a visitor's page read names a private or an invite Topic
- **THEN** the response holds the head that the gated page has, the Topic's card with no Finding, recap, or prompt in
  it, beside the gated answer, whose content still names no private Topic

### Requirement: A reload that changes nothing keeps the shown Topic

On the web, a reload of the topic page whose payload equals the Topic shown SHALL keep the shown Topic as it is, so
nothing on the page renders again, and a reload that changes one part SHALL replace that part alone. The mobile app
SHALL keep doing the same through its query cache.

#### Scenario: An unchanged reload renders nothing

- **WHEN** a reload returns the payload the page already shows
- **THEN** the page keeps the Topic it holds, and no section renders again

#### Scenario: A changed part is replaced alone

- **WHEN** a reload returns a new Scan row and the same Findings
- **THEN** the Scan's row changes, and the Findings list keeps the objects it held

### Requirement: The server-rendered header and first film card image show without an entrance animation

On a server-rendered Topic page the header and the first film card image SHALL appear at full opacity in their final
positions from first paint. Neither SHALL start transparent or blurred.

#### Scenario: The header shows at once

- **WHEN** a visitor opens a server-rendered topic page
- **THEN** the header's image and title are at full opacity with no blur in the first paint

#### Scenario: The first film card is visible before hydration

- **WHEN** a visitor opens a server-rendered Topic page with ready films
- **THEN** the first film card image is at full opacity with no blur in the first paint

### Requirement: A Topic roast offers separate playback for the opening summary and each Topic Finding

On web, iOS and Android, the Topic roast popup and the Topic page's roast card SHALL offer one independent playback control for the opening scan summary and one for each Topic Finding's relevance explanation. Each control SHALL speak only its own text in Carl's voice and SHALL follow the same Play, Pause, Resume and Replay behavior as chat.

#### Scenario: A roast has twenty results

- **WHEN** a visitor or signed-in user with voice available opens a Topic roast popup with a summary and 20 speakable explanations
- **THEN** the popup offers 21 speech controls, one beside the summary heading and one beside each result
- **AND** opening or scrolling through the popup makes no speech requests

#### Scenario: Play just the opening summary

- **WHEN** the user plays the opening summary
- **THEN** Carl reads the summary once and finishes without continuing into the numbered list
- **AND** the prompt, sources, private annotations and copy text stay outside the speech request

#### Scenario: Hear one numbered result

- **WHEN** the user plays result 7
- **THEN** Carl reads only result 7's explanation and stops at its end
- **AND** the title link, copy button, scroll position and podcast chapter remain unchanged

#### Scenario: The page card keeps the same choices

- **WHEN** the user opens the Topic page's roast card with a long summary
- **THEN** the summary control can play the whole summary from the clipped preview
- **AND** Read more reveals each result's control with its explanation in the existing scroll box
- **AND** expanding or collapsing the card preserves the current playback position and state

#### Scenario: Some text is missing

- **WHEN** the opening summary is absent or a result has no speakable explanation
- **THEN** the view omits only the corresponding control and leaves the other choices available
- **AND** a summary with no Topic Findings still has its own control

### Requirement: A Topic Finding popup plays its Topic finding note

Each Topic Finding popup or native sheet SHALL offer one playback control beside the “Carl’s notes” heading for the same relevance explanation shown in the roast. The control SHALL operate independently of the podcast chapter button.

#### Scenario: Resume a Topic Finding in another view

- **WHEN** the user pauses a numbered explanation in the roast and opens the same Topic Finding's popup
- **THEN** the popup offers Resume at the saved position
- **AND** resuming plays only the explanation without opening the source or starting the podcast

#### Scenario: A placeholder has no speech

- **WHEN** the Topic Finding shows “No notes yet.” or contains only unspeakable markup or URLs
- **THEN** the popup has no summary playback control

### Requirement: Summary playback follows Topic access and voice availability

The apps SHALL offer playback to visitors reading public Topics and to signed-in users with Topic access when voice and interactive playback are available. Signed-in playback SHALL retain the user’s spending limits. Public Topic speech SHALL use a separate rate-limited platform allowance and recheck the published passage before serving cached audio.

#### Scenario: Visitors share public Topic speech

- **WHEN** two visitors play the same published part of a public summary or Topic Finding
- **THEN** they hear Carl read that passage from the same cached Topic audio
- **AND** neither needs a chat account or spends the Topic owner’s allowance

#### Scenario: A visitor requests unavailable words

- **WHEN** a request names private, missing, hidden, stale or invented content, or a Topic Finding from another Topic
- **THEN** the service returns no audio and makes no speech call even when it has cached the same words
- **AND** the visitor still cannot use the free-text chat endpoint

#### Scenario: A reader can listen without editing

- **WHEN** a signed-in user can view a Topic and use voice but cannot rate its Topic Findings
- **THEN** the user can play the summary and its explanations

#### Scenario: Text remains available without playback

- **WHEN** voice is disabled, JavaScript is off, or an embedded MCP view displays a Topic Finding
- **THEN** the reader sees the available text without unusable speech buttons or audio requests

#### Scenario: Access changes after the popup opens

- **WHEN** the speech service rejects playback for lost access or an exhausted budget
- **THEN** the selected control leaves its pending state, the text stays readable and no further parts are requested for that playback

### Requirement: Summary controls identify their text and action

Each control SHALL expose its current action and the associated summary or Topic Finding to assistive technology. The web SHALL support keyboard activation. Both apps SHALL keep the control separate from links and copy actions.

#### Scenario: A reader navigates a long list

- **WHEN** the user moves through controls with the keyboard or screen reader
- **THEN** the opening summary and each result have distinct names that include the action and the result's title or rank where applicable
- **AND** the opening control uses “summary” and each Topic finding note uses “explanation” for Play, Pause, Resume and Replay
- **AND** activating a control keeps focus on it as the action changes
- **AND** clipped results stay out of the focus order until the user expands them

### Requirement: An inspection Topic's page leaves out the Scan sections and the private chat panel

An inspection Topic has no Sources, no Scans, no Findings, and no private chat panel, and its frequency is never read.
The `repository-inspections` capability states what its page shows and hides. Each requirement of this capability that
describes a Scan, a Source, a Finding, the chat panel, the Topic's frequency, or its max results, which limit its
Findings, SHALL apply to a Topic that is not an inspection Topic, on the web and in the mobile app.

#### Scenario: The Scan sections are absent from an inspection Topic's page

- **WHEN** the owner opens an inspection Topic's page
- **THEN** the page shows no Scan button, no Sources section, and no Findings list

#### Scenario: An inspection Topic's page has no private chat panel

- **WHEN** a user who may edit an inspection Topic opens its page on a wide screen
- **THEN** the page shows no private chat panel, open or collapsed

#### Scenario: An inspection Topic shows no web search line

- **GIVEN** an inspection Topic, which has no search Source
- **WHEN** a user views its page
- **THEN** the page shows no Sources section and no muted web search line marked off

#### Scenario: A Topic that is not an inspection Topic keeps its sections

- **WHEN** the owner views a Topic that is not an inspection Topic, with Sources and a finished Scan
- **THEN** the page shows the Scan button, the Sources section, the Findings list, and the chat panel as before

### Requirement: An inspection Topic's Clipboard card shows no prompt row, and its schedule line reads its schedule

An inspection Topic's Clipboard card SHALL take the place of the info card and the settings card. It SHALL show
"Inspection by" and the owner, the Schedule, "Workspaces · n of n" over the picked paths, then the visibility and the
cost row, with dashed lines between them. It SHALL show no Carl's Prompt row, no Sources, no Max results row, and no
team or follower counts. Its Schedule SHALL read the Topic's inspection schedule in the Topic's time zone and name that
time zone. Both apps SHALL match.

#### Scenario: The Clipboard card has no prompt row

- **WHEN** the owner opens an inspection Topic's page
- **THEN** the page shows the Clipboard card and no info card or settings card
- **AND** the Clipboard card reads "Inspection by" with the owner, and shows no Carl's Prompt row, no Sources, no
  Max results row, and no team or follower counts

#### Scenario: The Clipboard names the workspaces

- **GIVEN** an inspection Topic whose Inspection Repository has five workspaces and reads `apps/storefront` and
  `apps/checkout-api`
- **WHEN** a user views its page
- **THEN** the Clipboard card reads "Workspaces · 2 of 5" over the two paths, right before the visibility and cost row
- **AND** an Inspection Repository with no module paths reads "Workspaces · 5 of 5" over "Whole repository"

#### Scenario: The schedule line reads the Topic's monthly schedule

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday at 09:00 in `UTC`
- **WHEN** a user whose browser is in `UTC` views its page
- **THEN** the Clipboard card's Schedule line reads "Monthly on the first Monday at 9:00 AM UTC", with no Scan
  frequency and no last Scan age

#### Scenario: The schedule line names another time zone

- **GIVEN** a `performance` inspection Topic scheduled on the first Monday at 09:00 in `America/Los_Angeles`
- **WHEN** a user in any time zone views its page
- **THEN** the Clipboard card's Schedule line reads "Monthly on the first Monday at 9:00 AM PT"

#### Scenario: A Topic that is not an inspection Topic keeps its rows

- **WHEN** the owner views a daily Topic that is not an inspection Topic
- **THEN** the page shows the info card with Carl's Prompt, the Sources, the Max results row, and the Schedule, and the
  settings card, as before

### Requirement: A Topic's cost this month counts its Inspections

The Cost this month row of a Topic's info card SHALL add the month's Inspection cost of the Topic to the month's Scan
cost, for whoever sees that row. A Scan's cost SHALL include the Podcast Episode and the film it led to, as an
Inspection's already does. The topic feed's month cost, the settings card's, the activity page's and the calendar's
SHALL come from the same one read. A Fix Prompt costs nothing and adds nothing.

#### Scenario: The cost row counts the Inspections

- **GIVEN** an inspection Topic whose Inspection cost $25.00 this month, and whose members read three Fix Prompts
- **WHEN** its owner views its page
- **THEN** the info card's Cost this month row reads $25.00

#### Scenario: A member of the owning team sees no cost row

- **WHEN** a member of the inspection Topic's owning team views its page
- **THEN** the info card shows no Cost this month row, as on a Topic that runs Scans

#### Scenario: A Scan's Podcast Episode and film count

- **GIVEN** a Topic whose two Scans this month cost $0.20 each, one of which led to a Podcast Episode that cost
  $0.30 and a film that cost $0.50
- **WHEN** its owner views its page, its activity row and its calendar breakdown
- **THEN** each reads $1.20 this month

### Requirement: The topic page read tells a signed-in user what they may do with an inspection

The page read of an inspection Topic SHALL include three optional fields in the read that is built for a signed-in
user, and never in the copy that every visitor shares: whether the user may read a Fix Prompt, by `fixPrompt:read`,
whether the user may update the Topic's Inspection Findings, by `inspectionFinding:update`, and whether the user may
start an Inspection, by `inspection:start`. The podcast episode page's read holds the first two. The read SHALL hold no
Fix Prompt.

#### Scenario: A user who passes all three may do all three

- **GIVEN** a user who passes `fixPrompt:read`, `inspectionFinding:update`, and `inspection:start` on an inspection
  Topic
- **WHEN** the user reads the Topic's page
- **THEN** the read says the user may read a Fix Prompt, may update Inspection Findings, and may start an Inspection

#### Scenario: A member of a Team the Topic is only shared into may do none

- **GIVEN** a public inspection Topic that a user shared into their own Team, which is not the Topic's owning Team
- **WHEN** a member of that Team reads the Topic's page
- **THEN** all three fields are false

#### Scenario: A visitor's read has none of the fields

- **WHEN** a visitor reads a public inspection Topic's page
- **THEN** the read is the shared copy, and it holds none of the three fields

#### Scenario: The read holds no Fix Prompt

- **WHEN** a user who passes `fixPrompt:read` reads the page of an inspection Topic with four `open` findings
- **THEN** the read holds no Fix Prompt for any finding

### Requirement: A signed-in refresh shows the loading state of the page asked for

A page request that brings a session cookie renders in the browser, so its html SHALL hold the loading state of the
page asked for: the topic feed's skeleton for the home and `/topics`, the steeping line for an inspection Topic's page,
the Topic skeleton for another Topic's page, and the steeping line for any other page. An inspection Topic's page SHALL
steep until its read returns and never show the Topic skeleton. The app tells it from its slug, which ends in its kind.

#### Scenario: A refresh of an inspection Topic's page

- **WHEN** a signed-in user refreshes `/topics/<id>/acme-shop-performance-inspection`
- **THEN** the html shows the steeping line at the page's width and no skeleton
- **AND** the page keeps steeping until the Topic's read returns

#### Scenario: A refresh of another Topic's page

- **WHEN** a signed-in user refreshes the page of a Topic that runs Scans
- **THEN** the html shows the Topic skeleton, which the page keeps until its read returns

#### Scenario: A refresh of the home

- **WHEN** a signed-in user refreshes the home
- **THEN** the html shows the topic feed's skeleton

### Requirement: Every topic page read holds one page of each long list

`GET /api/topics/:id` and `GET /api/topics/:id/page` SHALL hold the Topic's newest fifty Scans and one page of six Topic
Post cards, each with the count of its whole list, whether or not the read names a page. A read that names no page
SHALL hold the first page of each, and no read SHALL select more rows of either list than one page. A later page SHALL
be a read of its own.

#### Scenario: A released app's read holds one page of each list

- **GIVEN** a Topic with 320 Scans and 30 published Topic Posts
- **WHEN** a released app reads `GET /api/topics/:id` without naming a page
- **THEN** the response holds the newest 50 Scans with a count of 320, and the first 6 Topic Post cards with a count
  of 30

#### Scenario: The web's read names its Topic Post page

- **WHEN** the web reads the second page of a Topic's Open Mic section
- **THEN** the read holds the seventh to the twelfth Topic Post cards and the newest 50 Scans

### Requirement: A Skill Topic explains what readers can install

Both clients SHALL show Skill only for an assigned package with published entries. Put it between New discoveries and
comments. Open it by default. Put CpuAi after Skill and keep the highlighted copy action at the right. Above the guide
show "Tested changes in this package, so your coding agent works from the version you have installed." Show the package,
each entry’s verified range, newest checked version and source, the published folder link and the Skills CLI command for
that Skill alone. Keep all Scan sections. Omit candidates, diagnostics, invented ranges and links to missing Skills.

#### Scenario: No entry has landed
- **WHEN** a marked Topic has no publication or its publication has no entries
- **THEN** omit the whole Skill section, including its heading and the standalone package name
- **AND** keep its Skill identity and ordinary Topic content

#### Scenario: Two disjoint ranges
- **WHEN** the published entries apply to two distinct intervals
- **THEN** preserve the gap and show each entry’s own range, consequence, fix and source
- **AND** leave an extra space before the lowercase **source** link and show the same decorative ExternalLink icon as
  **View on GitHub**
- **AND** copy the published install command exactly, without any guide text or icons

#### Scenario: Unmarked Topic
- **WHEN** a reader opens an ordinary Topic
- **THEN** keep its current sections, controls and labels

#### Scenario: Narrow window
- **WHEN** the window is narrower than 640 pixels
- **THEN** shorten Copy install command to Copy while retaining the full accessible label and the same command

#### Scenario: Confirm a copy
- **WHEN** the clipboard accepts the install command
- **THEN** show Copied install command or, below 640 pixels, Copied
- **AND** keep the full accessible label and restore the original button text after 1.5 seconds

#### Scenario: Clipboard access fails
- **WHEN** the app cannot copy the install command
- **THEN** keep the original button label and record no successful copy

#### Scenario: Read a long Skill
- **WHEN** a reader opens a Skill with more Markdown than fits in the podcast script preview
- **THEN** render headings, emphasis, lists and code with standard links, fade the end of the preview and offer read
  more underneath
- **AND** let the reader scroll the expanded guide and return to the preview with read less
- **AND** reveal a source when keyboard focus moves into the faded part of the preview

#### Scenario: Read a short Skill
- **WHEN** the guide fits in the preview
- **THEN** show the complete guide without a fade or read more and keep the section toggle

#### Scenario: Install from the guide
- **WHEN** the reader sees a published Skill
- **THEN** show Copy install command opposite the Skill heading and View on GitHub with a decorative ExternalLink icon
  opposite the package heading inside the card
- **AND** show all changes with their ranges and no dropdown

#### Scenario: A reader can recognize the Skill sections

- **WHEN** a Topic has a Skill assignment, including before the first publication
- **THEN** show New discoveries in place of Topic findings, Specs in the card and popup, Configuration for its settings,
  Checkpoints for its history, Notebook for its Journal and Skill notes for its notes
- **AND** put New discoveries above the Skill guide when it is published, keeping the guide visible when discoveries are
  collapsed
- **AND** count updates and notes separately in Checkpoints and use Release note for one item in Notebook and Release
  notes otherwise
- **AND** keep the same permissions and actions, including the original names on ordinary Topics and the Binder on
  Inspections

#### Scenario: A reader updates an assigned Skill

- **WHEN** a reader has permission to run a Scan of a Skill, even before the guide is published
- **THEN** show the highlighted Update action with the Lucide CpuAi icon at the top right on web and mobile, including
  when a limit blocks the action
- **AND** keep the existing Scan permissions, quotas, start, cancellation, polling and failure handling
- **AND** show Carl is updating… during the start and the running Scan, with Stop this update when it can be stopped
- **AND** show the same running label in the embedded view and the calendar without changing the model response

#### Scenario: A reader watches another kind of work

- **WHEN** an Inspection is running
- **THEN** keep the waiting message until the read begins, then show Carl is inspecting… on both clients and announce
  the running Inspection on the calendar
- **AND** ordinary Topics keep Brew, their coffee icon and Carl is Brewing…

#### Scenario: Collapse the Skill
- **WHEN** the reader toggles Skill
- **THEN** hide or reveal the guide independently of New discoveries and keep Copy available without toggling the
  section

### Requirement: A Topic's name links the page about Inspections

Right under the name of a Skill, of Open Source Releases and of every Inspection, both clients SHALL show the link "How
CarlNotes inspections work" with the launch icon. It SHALL open the docs page about Inspections, in a new tab on the web
and in the app's browser on mobile. Label, place and address SHALL be the same on all three and come from one shared
place. An ordinary Topic SHALL show no such link.

#### Scenario: The three kinds

- **WHEN** a visitor opens a Skill without a published entry, Open Source Releases or a public Inspection
- **THEN** the link stands between the title row and the line with the owner

#### Scenario: The page without JavaScript

- **WHEN** a crawler reads the page of a Skill
- **THEN** the HTML holds the link without nofollow

#### Scenario: An ordinary Topic

- **WHEN** a reader opens an ordinary Topic
- **THEN** its header is the same as before
