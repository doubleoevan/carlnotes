# topic-editing Specification

## Purpose
Define how readers create and edit Topics on web and mobile, which changes they can make, and how the server validates and saves those changes.

## Requirements

### Requirement: Editing happens in a modal, not a route
The form choice SHALL open the existing Topic editor in place, with the current close control. Its ordinary create mode SHALL keep the "Your new topic" title, weekly schedule, invite visibility and default Sources. Ordinary edits SHALL retain "Edit your topic".

#### Scenario: The reader opens the shared form
- **WHEN** a reader creates or edits a Topic in the form
- **THEN** Use the same modal or sheet for New skill with the additional Package field after Title and public visibility fixed. An admin editing a public Scan Topic they may edit SHALL see the same field. Keep Title, Carl's Prompt, Tags, schedule, Max findings, sharing, Sources, Attachments, image, podcast controls and Cancel and Save wherever they apply. Retain the current order, spacing and sizing. Keep the tag pills, per-pill removal and search-and-create picker with its filter, matching rows and Create action. Only hide the visibility choice for a Skill. Preserve the independent Inspection edit rules.

#### Scenario: The form shows its Sources
- **WHEN** a reader reviews Sources in the editor
- **THEN** The Sources field SHALL split into a default group — one row per kind in the shared default-Source registry, each labeled from that registry, removable when on and offered as a turn-on control when off, Carl's built-in web scout (`web`) among them — and a custom group listing the other sources with ✕ and an add picker offering the editable source kinds, including `podcast`, which takes a show's podcast id. The `/topics/:id/edit` route SHALL NOT exist.

#### Scenario: The modal opens from the pencil
- **WHEN** the owner opens the editor and chooses the form
- **THEN** the modal opens over the dimmed page pre-filled with the Topic's current fields, with the Title input focused and its text not selected

#### Scenario: Cancel discards everything
- **WHEN** the owner edits fields, stages an upload, and then cancels
- **THEN** nothing is persisted and the page payload is unchanged

#### Scenario: Creation stages every default source
- **WHEN** the modal opens for creation
- **THEN** the default group shows one row per registered default kind, web among them, each switched on

#### Scenario: A podcast is added by its podcast id
- **WHEN** the owner adds a `podcast` source and types a show's podcast id
- **THEN** it is staged as a custom source carrying that id, and the default group is unaffected

#### Scenario: A new topic starts on invite

- **WHEN** the owner opens the ordinary new Topic form
- **THEN** visibility starts on invite with the invitee editor showing, and the owner may switch to private or public before saving

#### Scenario: A Google News source sits in the custom group
- **WHEN** the modal opens on a Topic holding a Google News Source
- **THEN** the default group shows only the web scout, and the Google News Source is listed among the custom sources as the publisher it covers

#### Scenario: Creation starts with the preselected Sources on
- **WHEN** the owner opens the modal to add a Topic
- **THEN** the default group shows every preselected kind switched on, and saving creates one configless Source for each that is still on

#### Scenario: A default source turns back on after being removed
- **WHEN** the owner removes a default source and then activates its turn-on control
- **THEN** that default source is staged again and saving restores it

#### Scenario: A Bluesky account is added as a custom source
- **WHEN** the owner picks bluesky in the add picker and enters an account handle
- **THEN** it is staged as a custom Bluesky Source carrying that handle, with any leading `@` stripped

#### Scenario: A new Topic is created with every default Source on
- **WHEN** the owner opens `Add topic` and saves without touching the Sources field
- **THEN** the created Topic holds one Source per member of the default Source set, and no `x` Source

#### Scenario: An X source is added by handle from the custom picker
- **WHEN** the owner opens the add picker, chooses `x`, and types a handle
- **THEN** a custom `x` Source is staged carrying that handle, with any leading `@` stripped, and it renders in the custom group with its `@handle` summary

#### Scenario: Turning one default Source off leaves the others on
- **WHEN** the owner removes a row from the default group and saves
- **THEN** the Topic keeps its other default Sources, holds no Source of the removed kind, and that row is offered as a turn-on control

### Requirement: Topic creation is capped per user
The api SHALL create a topic owned by the current user from the same validated payload as an update, inserting its
invitees and sources, capped at the caller's billing-plan topic limit (Free 3, Plus 10, Premium 25, Enterprise 25) —
the cap counts owned topics, so deleting one frees a slot. Requests past the cap SHALL be rejected, and the modal's
staged attachments SHALL upload against the new topic's id after creation.

#### Scenario: An Inspection uses an owned Topic slot
- **WHEN** a reader creates an Inspection
- **THEN** An inspection Topic SHALL count as an owned
topic, so it takes a slot and a create past the limit is rejected whichever kind of Topic it would make.

#### Scenario: A create past the topic cap is rejected
- **WHEN** a user already holding as many topics as their plan allows submits another
- **THEN** the api rejects it and no topic is created

#### Scenario: An Enterprise user's limit is Premium's
- **WHEN** a user on the Enterprise plan who owns 25 Topics submits another
- **THEN** the api rejects it and no topic is created

#### Scenario: An inspection Topic takes a slot
- **GIVEN** a user on the Enterprise plan who owns 24 Topics and one inspection Topic
- **WHEN** the user submits another Topic
- **THEN** the api rejects it and no topic is created

### Requirement: Attachments are managed from the modal and downloadable from the page
The modal SHALL list the Topic's attachments each on its own row with a ✕ remove control, and offer controls to upload a file or add a url; uploads and url ingestion run the real pipeline (size/type validation, object storage, context generation — a url is fetched to markdown first) and removals delete the row plus best-effort the stored object. On the topic page, the info card SHALL offer attachment downloads only to the owner, streaming the stored object with its original filename.

#### Scenario: Attachment context follows processing state
- **WHEN** the reader reviews or changes the context of an attachment
- **THEN** A `ready` attachment's row SHALL also expose its generated context as editable text, since that context steers every later Scan for the Topic. Saving the modal SHALL persist an edited context, and a `pending` or `failed` attachment SHALL show its status instead of an editor, because it has no settled context to edit.

#### Scenario: Upload and removal apply on save
- **WHEN** the owner stages a PDF upload and removes an existing attachment, then saves
- **THEN** the new attachment appears on the page, the removed one is gone, and its object is deleted from storage

#### Scenario: An edited context is saved
- **WHEN** the owner edits a ready attachment's context text and saves the modal
- **THEN** the attachment's stored context is the edited text and the Topic's next Scan uses it

#### Scenario: A pending attachment offers no editor
- **WHEN** the modal lists an attachment still being processed or one that failed
- **THEN** its row shows that status rather than an editable context field

### Requirement: Deletion is its own confirmation dialog
The 🗑 icon SHALL open a small confirmation dialog separate from the edit modal, with the copy "Delete this topic?
'{name}' and its {N} findings and {M} scans go with it." and Keep it / Delete topic (destructive) buttons. Confirming
SHALL delete the Topic through the api authorized by `isAllowed(user, "topic:delete", topic)` — the owner or an admin
(rows cascade, stored attachment objects best-effort deleted) — and return the user to the homepage.

#### Scenario: Delete an Inspection
- **WHEN** an editor opens the action menu of an Inspection
- **THEN** An inspection Topic's action menu SHALL say "Delete inspection", and its dialog SHALL count the Topic's Inspection
Findings and its Inspections and read "Delete this inspection? '{name}' and its {N} findings and {M} inspections go with
it." with Keep it / Delete inspection, in both apps. Which of its rows the delete keeps is the `domain-schema` rule.

#### Scenario: Delete confirms and navigates home
- **WHEN** the owner confirms the delete dialog
- **THEN** the Topic and its dependents are gone and the app navigates to the homepage

#### Scenario: An admin can delete any Topic
- **WHEN** an admin confirms deletion of a Topic they do not own
- **THEN** the gate allows it and the Topic and its dependents are gone

#### Scenario: An inspection Topic's dialog counts its findings and its inspections
- **GIVEN** an inspection Topic named "Shop Performance" with six Inspection Findings and two Inspections
- **WHEN** the owner picks "Delete inspection" in its action menu
- **THEN** the dialog reads "Delete this inspection? 'Shop Performance' and its 6 findings and 2 inspections go with
  it.", and it names no scans

### Requirement: Max results is chosen in the edit modal
The edit-topic modal SHALL offer a "Max results" select with the options Carl's top 5, Carl's top 10, Carl's top 15, and Carl's top 20 — wording identical to the info card's row. A new topic defaults to Carl's top 10, an existing topic shows its stored value, and the api SHALL validate the saved value against the allowed set.

#### Scenario: The select round-trips
- **WHEN** the owner picks Carl's top 15 and saves
- **THEN** the reloaded topic stores `max_results` 15 and the modal and info card both show it

#### Scenario: An invalid value is rejected
- **WHEN** a save carries a max-results value outside 5, 10, 15, or 20
- **THEN** the api rejects the payload

### Requirement: Save applies the whole edit through the gate
Save SHALL apply the edit as desired state: one update call carrying the fields, any explicit Package edit, the full invitee list, and the full source list (the api reconciles stored rows — kept by id, inserted without id, deleted when missing), then staged attachment uploads, then staged attachment removals.

#### Scenario: Validate and authorize the write
- **WHEN** the server receives the edited Topic
- **THEN** The api SHALL validate the payload (non-empty name, enum frequency/visibility, well-formed invitee emails, source kinds limited to the editable set: url, rss, reddit, youtube, podcast, search, bluesky and x. The default Web Search uses search) and SHALL authorize the write through `isAllowed(user, "topic:edit", topic)`, which enforces current owner, team and admin access. An explicit Package write also requires an admin. Commit it with the Topic fields, invitees and Sources.

#### Scenario: Apply the edit and reconcile attachment changes
- **WHEN** the form has staged changes to save or discard
- **THEN** These steps SHALL run in sequence and are not one transaction: the field, invitee, and source update commits first, then staged uploads and removals apply independently, so a failure partway leaves the committed update in place with some attachments not yet uploaded or removed. The modal SHALL show the error, keep the committed update and let a retry reconcile the lists. Cancel discards staged attachment changes.

#### Scenario: A field and source edit round-trips
- **WHEN** the owner renames the Topic, removes a source, adds an rss source, and saves
- **THEN** the reloaded page shows the new name and the reconciled source list

#### Scenario: An admin can update any Topic
- **WHEN** an admin saves an edit to a Topic they may edit but do not own
- **THEN** the gate allows it and the edit applies

#### Scenario: A non-owner cannot update
- **WHEN** a non-owner without edit rights sends an update for the Topic
- **THEN** the api rejects it as forbidden

#### Scenario: A bluesky source is accepted by validation
- **WHEN** a save carries a source of kind bluesky naming an account handle
- **THEN** the api accepts the payload and reconciles the source row

### Requirement: A Topic holds at most ten Sources

A Topic SHALL hold at most ten fetched Sources. Receiving `ai_agent` and `email` Sources SHALL be excluded from the count and displayed in a separate sender-only Personal sources group. Topic info and Artisanal Blend SHALL share a flat item list that expands in place to full details. The condensed scoring context stays internal.

#### Scenario: Count the Sources that a Scan fetches
- **WHEN** the editor counts the Sources a Topic will hold after saving
- **THEN** Every fetched kind counts toward that limit, the built-in web search included, so a reader who turns web search off frees a slot for something else. Urls written into Carl's Prompt count too, since they become Sources on save, and leaving them out would make the prompt a way around the cap.

The limit SHALL be a flat constant in shared configuration, the same on every plan. It bounds what one Scan fetches, which is a cost every plan pays, and a Topic with fifty feeds is a worse Topic at any price.

#### Scenario: Enforce the limit on write
- **WHEN** a request would add a Source
- **THEN** The cap SHALL be enforced in the save validation the payload already passes through, beside its source-kind checks, so creating and updating are both covered by one rule rather than two. First sends, imports, and accepted email SHALL remain eligible when ten fetched Sources exist.

#### Scenario: A save past the cap is rejected

- **WHEN** a save arrives holding eleven fetched Sources
- **THEN** it is rejected and nothing about the Topic changes

#### Scenario: Web search occupies a slot

- **GIVEN** a Topic holding nine custom Sources and the built-in web search
- **WHEN** the reader turns web search off
- **THEN** the Topic has a free slot and one more Source may be added

#### Scenario: Prompt urls count toward the cap

- **GIVEN** a Topic at the cap
- **WHEN** the reader writes another url into Carl's Prompt and saves
- **THEN** the save is rejected, since that url would become a Source

#### Scenario: The cap does not vary by plan

- **WHEN** the cap is read for a free reader and for a premium one
- **THEN** it is the same number

### Requirement: The editor proposes Sources and shows when it is full

The edit modal SHALL offer a **Suggest sources** control that reads the Title and Carl's Prompt as they stand and adds what comes back straight to the staged-source list, each row removable with the ✕ already on it. Nothing SHALL be persisted until Save, so a suggestion the reader does not want costs them one click to drop.

The control SHALL be disabled until the Title or the Prompt has text, since neither the reader nor a model can propose Sources for a Topic that describes nothing yet.

#### Scenario: Ask for additional Sources
- **WHEN** the reader requests suggestions
- **THEN** While suggestions are on their way the control SHALL be replaced by a moving line drawn from the same set the chat shows while a reply is coming, so waiting reads as the product thinking instead of as a stalled button.

The modal SHALL ask only for the headroom the Topic has left — the lesser of three and the free slots — so it never offers what the Topic cannot hold.

#### Scenario: Show the limit or an empty result
- **WHEN** the editor checks the available slots and the results of a request
- **THEN** At the cap, both **+ add a source** and **Suggest sources** SHALL be disabled and SHALL explain why in the product's own voice, in the treatment the frequency picker already uses for a limit, without its link to pricing. The cap is the same on every plan, so there is nothing to upgrade to and offering it would be a false promise.

When suggestions come back empty, the modal SHALL say so plainly rather than leaving the reader looking at an unchanged list wondering whether the click registered.

#### Scenario: A suggestion lands as a removable row

- **WHEN** the reader activates Suggest sources and the route returns two Sources
- **THEN** both appear in the staged-source list with their ✕, and neither is persisted until Save

#### Scenario: An empty Topic cannot ask

- **WHEN** the modal is open for a new Topic with no Title and no Prompt
- **THEN** Suggest sources is disabled

#### Scenario: Waiting reads as thinking

- **WHEN** suggestions are being fetched
- **THEN** the control is replaced by a moving line, and it returns when the suggestions arrive

#### Scenario: A nearly full Topic asks for what fits

- **GIVEN** a Topic holding nine Sources
- **WHEN** the reader asks for suggestions
- **THEN** at most one is requested and at most one is added

#### Scenario: A full Topic explains itself

- **GIVEN** a Topic at the cap
- **WHEN** the reader looks at the Sources field
- **THEN** both + add a source and Suggest sources are disabled and say why in the product's voice, with no link to pricing

#### Scenario: No suggestions says so

- **WHEN** every candidate was filtered or failed verification
- **THEN** the modal tells the reader nothing new was found, and the staged list is unchanged

### Requirement: A new invitation emails the invitee

Saving a public or invite Topic SHALL send one invitation email to each newly added address — on creation and on any edit that adds an address — and SHALL NOT email an address that was already on the list, so re-saving a Topic never re-emails it. An address invited again after being withdrawn is newly added and SHALL be emailed again. A private Topic has no invitees: only the owner can see it, so there is nobody to invite.

#### Scenario: Prepare the invitation
- **WHEN** a saved address qualifies for an invitation email
- **THEN** The email SHALL name the inviter by the Topic owner's Username (an admin's edit invites on the owner's behalf), name the Topic, and link to the topic page, where an invite Topic's gated notice carries a signed-out invitee through login or signup and back, and a public Topic simply opens. The link SHALL carry a `src` marker naming the invitation email, which the gate forwards as the signup's cta tag, so `signup_completed` counts invitations that converted.

#### Scenario: Deliver the invitation after saving
- **WHEN** an invitation is ready to send
- **THEN** It SHALL say the invitation is tied to the invited address, since an invite Topic's access is keyed to it, and SHALL close by saying that ignoring the email changes nothing. It SHALL NOT subscribe anyone: the invitee subscribes for themselves from the topic page, as the invitee requirement already states.

Sending SHALL be fire-and-forget after the save commits: a failed send is logged and reported, never failing the save, and with no configured app url the email is skipped rather than sent without a link.

#### Scenario: A newly added invitee is emailed

- **WHEN** the owner saves a Topic with a newly added invitee address
- **THEN** that address receives an invitation naming the owner's Username and the Topic, linking to the topic page

#### Scenario: Re-saving does not re-email

- **WHEN** the owner re-saves a Topic whose invitee list is unchanged
- **THEN** no invitation email is sent

#### Scenario: The invitee subscribes for themselves

- **WHEN** an invitee follows the email link and signs up with the invited address
- **THEN** they land on the topic page with view access, and no Subscription exists until they subscribe there

#### Scenario: A public topic invites too

- **WHEN** the owner saves a public Topic with a newly added invitee address
- **THEN** that address receives the same invitation email, and the topic page opens for them without a gate

### Requirement: Default Sources come from one registry

The default Source set SHALL be one shared registry rather than a comparison against the `search` kind. Each entry SHALL name its key, the Source kind it saves as, the label and summary the UI shows for it, and how its config is built. The registry SHALL hold Carl's web scout (kind `search`, labeled `web`, configless) and SHALL be the single place both the edit modal and the topic info card read the default set from, so adding a default Source means adding an entry.

#### Scenario: Match a saved Source to the defaults
- **WHEN** the editor classifies a saved Source
- **THEN** A stored Source SHALL match a registry entry by its kind.

Google News SHALL NOT be a registry entry: it is a custom Source, because it needs a publisher that only its owner — or a later change that suggests news sources — can name.

#### Scenario: A new Topic preselects every default Source

- **WHEN** the modal opens to create a Topic
- **THEN** every registry entry is switched on, so the new Topic saves with the web scout and no other Source

#### Scenario: A default Source is removable

- **WHEN** the owner removes the web scout and saves a Topic that has other Sources
- **THEN** no `search` Source is stored and the default group offers it as a turn-on control

#### Scenario: The last remaining Source cannot be removed

- **WHEN** the owner removes the only Source the Topic has left, default or custom
- **THEN** the removal is refused with the same warning the editor already gives

#### Scenario: Saving writes one row per switched-on entry

- **WHEN** a Topic is saved with a registry entry switched on
- **THEN** exactly one Source of that entry's kind is stored, holding the config the entry builds

### Requirement: The custom source picker offers options, not source kinds

The picker SHALL list custom source **options** from one shared table rather than listing source kinds, because an option is not always a kind of its own. Each option SHALL name its stored kind, label, and input mode. Typed options SHALL carry a placeholder and config builder. Connected-AI Agent, import, and forwarding options SHALL invoke their dedicated authorized flow without accepting fabricated credentials or client IDs.

#### Scenario: Build a custom Source
- **WHEN** a reader fills in a typed option
- **THEN** The table SHALL be the single place a typed custom Source's config is built, so the modal carries no per-kind config branch of its own.

The picker SHALL offer a `google news` option whose input is a publisher domain and whose kind is `rss`, alongside the `url`, `rss`, `reddit`, and `youtube` options. An option that cannot build a config from what was typed SHALL stage no Source.

#### Scenario: Google News is added from the picker

- **WHEN** the owner picks `google news`, types `techcrunch.com`, and saves
- **THEN** an `rss` Source is stored whose url is the Google News feed for that publisher, and the editor lists it as a custom Source

#### Scenario: The picker names what each option wants

- **WHEN** the owner selects an option in the picker
- **THEN** the value input carries that option's own placeholder, such as `publisher domain…` for `google news` and `feed url…` for `rss`

#### Scenario: A value the option cannot build from stages nothing

- **WHEN** the owner picks `google news` and types a value with no domain in it
- **THEN** no Source is staged and the rest of the save is unaffected

### Requirement: The default Source set is one registry

The Sources a new Topic starts with SHALL be one named set of source kinds that every surface reads, rather than a source kind named individually wherever defaults are decided. A source kind joins the set by being listed in it, and a Topic created from the editor SHALL be staged with one Source of every kind in the set, each configless.

#### Scenario: Display default and custom Sources
- **WHEN** the reader opens the Sources field
- **THEN** Each default kind SHALL carry its own display copy — a short label and a summary of what it does — so a default Source line reads as what it does rather than as its enum value. Every editable kind outside the set SHALL be offered in the custom add picker instead, where it names what to pull from.

#### Scenario: A new Topic starts with every default Source on

- **WHEN** the owner opens the modal to create a Topic
- **THEN** one Source per default kind is staged and shown as on, and saving creates them

#### Scenario: A kind outside the default set is offered as a custom source

- **WHEN** the owner opens the custom source add picker
- **THEN** it offers every editable source kind that is not in the default set, including bluesky

### Requirement: Invitees are editable for public and invite visibility

The Invitees field SHALL render while the modal's visibility is public or invite, hidden only while it is private: pills with ✕, an "add email and press enter…" input with an Invite button, a username field beside it that stages each entered username as a chip the save sends — an unknown one is refused by name when the invitations send, and no invite exists for it — and a helper line explaining that invitees are asked to subscribe and choose for themselves.

#### Scenario: Apply an invitation
- **WHEN** the editor saves the list of invited addresses
- **THEN** Saved invitees SHALL be stored in `invites`. An invited email SHALL grant topic-page view access and a pending invite the invitee must accept before any subscription exists — saving an invitee SHALL never subscribe them or place the Topic in their view.

#### Scenario: Show invitations and share links
- **WHEN** the reader reviews existing invitations or shares the Topic
- **THEN** Invite links are handed out from the share menu's share-sheet row instead of this section, a deliberate scope cut. The webmail-composer menu lives on the team form's membership fields alone.

The section SHALL also list the links that are still good, each showing how much of it is left. The addresses stay the pills above, which are the same list under a different grant, so no address is shown twice.

#### Scenario: Switching visibility reveals the invitee editor

- **WHEN** the owner switches visibility from private to invite
- **THEN** the invitee editor appears, and saved emails persist to the invite list

#### Scenario: Saving an invitee does not subscribe them

- **WHEN** the owner saves a new invitee email
- **THEN** the invite is pending for that email's user, and no subscription row exists until they accept

#### Scenario: A compose button adds no invitee

- **WHEN** the owner opens a provider's composer from the invite section
- **THEN** a token is created and the composer opens prewritten, while the invitee list is unchanged

#### Scenario: The invite list distinguishes the two paths

- **WHEN** the owner views a Topic holding both an email invite and a link invite
- **THEN** the address is a pill in the invitee field and the link is a row under the compose buttons showing its uses left

#### Scenario: An unknown username never becomes an invitee

- **WHEN** the owner stages a username no account holds and saves
- **THEN** the save reports the refusal by name and no invite row exists

### Requirement: The editor's save writes a Prompt Version
The topic update SHALL write a Prompt Version with origin `editor` when the saved prompt differs from the stored one. The version SHALL be written inside the save's own transaction, through the same function the Topic Tools use. Creating a Topic SHALL save its first Prompt Version. A save that leaves the prompt unchanged SHALL save none.

#### Scenario: An edited prompt is versioned
- **WHEN** the owner changes Carl's Prompt in the edit modal and saves
- **THEN** a `topic_prompt_versions` row holds the new text, origin `editor`, and the owner as the user who saved it

#### Scenario: A save without a prompt change adds no version
- **WHEN** the owner changes only the tags and saves
- **THEN** no Prompt Version row is added

#### Scenario: A new Topic starts its history
- **WHEN** a Topic is created
- **THEN** one Prompt Version holds its first prompt

### Requirement: Editing starts with a choice between the form and Carl

The actions menu on a Topic or podcast episode SHALL offer editing only to a reader who can edit the Topic. Ordinary Topics SHALL offer the editor a choice between the form and Carl in the reader’s private chat. Edit inspection and Edit skill SHALL open the corresponding form directly on both platforms.

#### Scenario: An editor chooses Carl
- **WHEN** the owner picks Edit topic and then editing it with Carl
- **THEN** the dialog closes and the panel opens on the private chat about this Topic

#### Scenario: An editor chooses the form
- **WHEN** the owner picks Edit topic and then editing it themselves
- **THEN** the edit modal opens pre-filled with the Topic's fields

#### Scenario: An inspection Topic's edit opens the form
- **WHEN** the owner of an inspection Topic picks Edit inspection
- **THEN** the edit form opens pre-filled with the Topic's name, visibility, Team, image, and tags
- **AND** no dialog offers a choice between the form and Carl

#### Scenario: A Skill opens its form even before publication
- **WHEN** an editor selects Edit skill from a Skill or its episode
- **THEN** the existing form opens directly with the title Edit skill and retains its saved fields
- **AND** the form keeps the same permissions for changing the package

#### Scenario: Removing the assignment
- **WHEN** an admin saves the Topic without its former package
- **THEN** its next edit offers Edit topic and the ordinary form or chat choice

### Requirement: A Topic being edited in chat shows as a card the reader can read
While a Topic is being edited with Carl, the chat SHALL show that Topic above the composer as a card, in the same shape
as the new-topic chat's draft card. The card SHALL be titled "Topic draft", since the reader is iterating on a Topic
that is already saved, and the new-topic chat's card SHALL be titled "Topic preview", since nothing is saved yet. The
Topic's name on the card SHALL link to its own page.

#### Scenario: Load the Topic draft
- **WHEN** the chat opens or awaits a reply
- **THEN** The card SHALL show the app's loading in place of its fields while
Carl owes the chat a reply. The card SHALL be read from the Topic page and SHALL be absent for a user the page says may
not edit the Topic.

#### Scenario: The card shows the Topic as it stands
- **WHEN** a reader starts editing a Topic with Carl and he has proposed nothing
- **THEN** the card is titled "Topic draft", shows the Topic's saved fields, and its name links to the Topic's page

#### Scenario: The new-topic chat's card is a preview
- **WHEN** the reader is building a topic that does not exist yet
- **THEN** the card is titled "Topic preview" and the name is plain text, since there is no page to link to

#### Scenario: A reader who may not edit gets no card
- **WHEN** the Topic page says the user may not edit it, or the read fails
- **THEN** no card shows, so it never claims a Topic the read could not confirm

### Requirement: A proposed edit shows on the card until the reader takes it off or agrees to it
When Carl calls `proposeTopicEdit`, the card SHALL show the Topic as the proposal would leave it, over the Topic as it
is saved, and SHALL offer the reader a control that takes the proposal off the card without saving anything.

A proposal SHALL stand only until Carl cancels it or a Topic Tool saves, whichever comes first.

#### Scenario: Keep saved edits consistent across turns
- **WHEN** a Topic Tool saves the proposed change
- **THEN** A tool that saves
applies the proposal, so the card SHALL drop it and read the Topic as it now stands. This SHALL hold both for the card
in front of the reader and for the proposal rebuilt when a conversation is reloaded from the tool calls its turns
stored, so the two never disagree.

#### Scenario: A proposal reads over the saved Topic
- **WHEN** Carl calls `proposeTopicEdit`
- **THEN** the card shows the Topic as the proposal would leave it and offers a way to take it off

#### Scenario: The reader takes a proposal off the card
- **WHEN** the reader dismisses the proposed edit
- **THEN** the card returns to the Topic as it is saved and nothing is written

#### Scenario: A save ends the proposal it applied
- **WHEN** the reader agrees and a Topic Tool saves
- **THEN** the card drops the proposal, reads the Topic again, lists each added Source once, and offers no control to take a proposal off

#### Scenario: A standing proposal survives a reload
- **WHEN** the conversation is reloaded while a proposal is standing
- **THEN** the card is rebuilt as a proposal from the tool calls the conversation stored

#### Scenario: A cancelled or saved proposal does not come back on a reload
- **WHEN** the conversation is reloaded after Carl cancelled the proposal, or after a Topic Tool saved it
- **THEN** the card shows the Topic alone, with no proposal over it

### Requirement: A retried Save updates the Topic the first attempt created

If a Save that creates a Topic succeeds at the create and then fails at a staged attachment upload, the modal SHALL keep
the created Topic's id for as long as it stays open, and the next Save SHALL update that Topic and retry the upload
instead of creating a second Topic. The owner ends with one Topic however many times they press Save.

#### Scenario: A retry updates, not creates

- **WHEN** a new Topic's Save creates the Topic, the upload of a staged file fails, and the owner presses Save again
- **THEN** the second Save updates the Topic the first created, uploads the file, and the owner holds one new Topic

#### Scenario: A fresh modal starts over

- **WHEN** the modal opens for creation again after a completed Save
- **THEN** it holds no created id, and its Save creates a new Topic

### Requirement: The subscriber recount locks the Topic row

The recount that writes `topics.subscriber_count` SHALL lock the Topic row with `select ... for no key update` before
counting the active Subscriptions, the strength a Subscription insert's foreign key share does not block, and the lock,
the count, and the write SHALL run in one transaction, so two concurrent subscribe or unsubscribe writes recount one
after the other, never deadlock, and the stored count never ends on the earlier of two reads.

#### Scenario: Concurrent writes recount in turn

- **WHEN** two Subscription writes to one Topic recount at the same moment
- **THEN** the second recount waits for the first's lock, and the stored count equals the active subscriber rows after
  both

#### Scenario: The recount is one transaction

- **WHEN** the recount runs
- **THEN** the row lock, the count, and the write happen in one transaction

### Requirement: General Topic saves preserve Personal sources

A Topic form or Topic Tool save SHALL preserve Personal sources absent from its payload. Only an explicit sender-authorized Personal source removal SHALL delete one and its entries. Fetched Source editing SHALL retain its existing behavior.

#### Scenario: A send arrives after the editor opened
- **WHEN** a send creates a Source and the owner then saves an older Topic form
- **THEN** the new Source and entries remain and the requested Topic edits succeed if otherwise valid

#### Scenario: The sender removes a Personal source
- **WHEN** the sender confirms the dedicated removal action
- **THEN** their entries and pending links are removed and their context and derived annotations are invalidated
- **AND** existing Findings remain and a later accepted delivery may recreate that sender's Source

#### Scenario: Receiving at the fetched Source limit
- **WHEN** a first accepted email and an AI Agent’s first send run on a Topic with ten fetched Sources
- **THEN** both can create their receiving Sources without consuming a fetched slot
- **AND** adding an eleventh fetched Source remains refused

### Requirement: The editor explains sender-private Personal sources

The editor SHALL keep Personal sources outside the fetched Source count and show only the current sender's Sources,
items, and setup. Confirmation SHALL require normal edit permission. Personal sources SHALL not disable visibility,
Team, invitation, or podcast controls.

#### Scenario: An editor opens a shared Topic
- **WHEN** the editor reads its Source settings
- **THEN** their Personal sources are a separate group excluded from ten fetched Sources
- **AND** no other sender's item counts or provenance appear

#### Scenario: A sender removes their Source
- **WHEN** they confirm removal
- **THEN** only that sender's Source and items are removed and no other sender's data changes

### Requirement: The editor shows the image with Regenerate

The topic editor SHALL show the Topic's `page` image with Regenerate. A press on the image SHALL upload, with a camera
overlay on hover or keyboard focus in the browser, and the editor SHALL show no separate Upload or Remove button.
Regenerate SHALL take an optional image prompt and SHALL be absent once the month's limit is spent, and the `X of Y`
regenerations SHALL show under the image prompt.

#### Scenario: Wait for the Topic image
- **WHEN** the editor requests a new image
- **THEN** The editor SHALL show the empty image frame pulsing and one line while
a render runs, SHALL swap the image in place when it finishes, and SHALL show a notice only if it fails.

#### Scenario: An owner regenerates with an image prompt

- **WHEN** an owner types "a harbor at night, in rain" and presses Regenerate
- **THEN** the count drops by one, the empty frame pulses while the render runs, and the new image appears in place
  when the render finishes

#### Scenario: The limit hides the control

- **WHEN** an owner has spent the month's regenerations
- **THEN** the editor shows the image, which still uploads on a press, and no Regenerate control

### Requirement: A YouTube Source is saved as the id its ingester reads

Every path that saves a YouTube Source SHALL resolve its value to a YouTube channel or playlist id before it is written:
the editor, Carl's topic draft and add-source tools, and the MCP tools that call them. A handle, a `/c/` url, and a
`/user/` url SHALL be resolved by the YouTube channel page's canonical link. The id SHALL be stored under `channelId` or
`playlistId` by its kind, and a value that was not the id SHALL name the Source until a Scan stores its title.

#### Scenario: A legacy YouTube channel url is saved as its id

- **WHEN** a reader adds `https://www.youtube.com/c/veritasium` as a YouTube Source
- **THEN** the Source stores that YouTube channel's `UC…` id, named by the url until its first Scan

#### Scenario: A video played from a playlist is saved as the playlist

- **WHEN** a reader adds a `watch?v=…&list=PL…` url as a YouTube Source
- **THEN** the Source stores the playlist id under `playlistId`

### Requirement: A YouTube value that names nothing is not saved

A YouTube value that resolves to no YouTube channel or playlist SHALL be rejected with a message that names it and says
what to give instead, and nothing in that save SHALL be written. A lookup that YouTube does not respond to, through a
timeout, a rate limit, or a server error, SHALL be rejected with a message to try again instead.

#### Scenario: A display name is rejected

- **WHEN** a reader or Carl adds `Homeboy Sandman` as a YouTube Source
- **THEN** the save is rejected with a message asking for the YouTube channel's handle, url, or a playlist url, and no
  Source is written

#### Scenario: A lookup YouTube does not respond to asks for a retry

- **WHEN** a reader adds `@veritasium` and the YouTube channel page responds with 429
- **THEN** the save is rejected with a 503 and a message to try again in a minute, and no Source is written

### Requirement: An inspection Topic's edit form leaves out the Scan fields

The `repository-inspections` capability states what the edit form of an inspection Topic offers. Each requirement of
this capability that describes the prompt field, the Sources, the attachments, the frequency, or the max results in the
editor SHALL apply to a Topic that is not an inspection Topic, on the web and in the mobile app. An inspection Topic's
form shows its own schedule field.

#### Scenario: The Scan fields are absent from an inspection Topic's edit form

- **WHEN** the owner opens the edit form of an inspection Topic
- **THEN** the form shows no prompt field, no Sources, no attachments, and no Max results select, and its schedule
  field offers Monthly alone

#### Scenario: A Topic that is not an inspection Topic keeps its form

- **WHEN** the owner opens the edit form of a Topic that is not an inspection Topic
- **THEN** the form shows the prompt, the frequency, the Sources, and the Max results select as before

### Requirement: A save refuses a change to an inspection Topic's prompt, frequency, max results, or Sources

The api SHALL refuse an update that changes an inspection Topic's prompt, frequency, max results, or Sources, and SHALL
write nothing of that update. Code writes its prompt, its frequency is never read, and it has no Sources. An update of
its name, visibility, scheduled time and day, Team, image, or tags SHALL apply through the gate as any Topic's does. The
MCP `edit_topic` tool and the chat's Topic Tools SHALL get the same refusal for the same change.

#### Scenario: A prompt change is refused

- **WHEN** the owner of an inspection Topic sends an update that holds a new prompt and a new name
- **THEN** the api refuses the update, and the Topic's prompt and name are as they were

#### Scenario: A frequency or max results change is refused

- **WHEN** the owner of an inspection Topic sends an update that changes its frequency or its max results
- **THEN** the api refuses the update and writes nothing

#### Scenario: A Source is refused

- **WHEN** the owner of an inspection Topic sends an update whose source list holds an rss Source
- **THEN** the api refuses the update, and the Topic still has no Sources

#### Scenario: A new scheduled time and day apply

- **WHEN** the owner of an inspection Topic sends a settings edit of its scheduled time and day alone
- **THEN** the api applies it, and the Topic's next scheduled Inspection follows the new time and day

#### Scenario: A rename with new tags applies

- **WHEN** the owner of an inspection Topic sends an update that changes its name and its tags alone
- **THEN** the Topic has the new name and tags, and its prompt, its Inspection Repository, and its schedule are as they were

#### Scenario: An AI Agent's edit is refused the same way

- **WHEN** an AI Agent calls `edit_topic` with a new prompt for an inspection Topic its user owns
- **THEN** the tool returns the refusal, and the Topic's prompt is as it was

### Requirement: Skill creation and conversion use the manual editor

On both clients only an admin SHALL see Package, required in New skill and optional when editing a public Scan Topic
they may edit. Place Language beside Package using the existing form controls. Default to npm, list qualified languages
and restore both values on edit. Hide visibility while a Skill is active or being created. Preserve the surrounding
fields and standard save feedback. Make a Skill on a Finding of Open Source Releases SHALL be the only other way to set
the mark, through the same checks.

#### Scenario: An admin saves New skill
- **WHEN** an admin selects Skill, enters an existing registry package, completes the usual Topic fields and saves
- **THEN** one public Skill Topic opens with that package, the entered settings, Max findings and ordinary Scan behavior
- **AND** the editor had no visibility control and retained the Title field style for Package

#### Scenario: New skill needs a package
- **WHEN** the admin submits a blank or whitespace-only Package in New skill
- **THEN** keep the form open with a required-field error and create no Topic

#### Scenario: Convert a public Topic and reverse it
- **WHEN** an admin saves Package on a public Scan Topic they may edit, then reopens the same form
- **THEN** the name is present and visibility is locked to public
- **AND** clearing Package and saving restores an ordinary public Topic with the same identity, followers, settings,
  Findings and media and queues a withdrawal

#### Scenario: Ordinary edits and ineligible paths
- **WHEN** a non-admin edits a Topic, an admin edits a private, invite or Inspection Topic, or a user opens the ordinary
  create form
- **THEN** the field is absent and changing unrelated fields cannot assign or remove a package

#### Scenario: A failed upload follows an accepted create
- **WHEN** the user retries after a Skill was saved and a later attachment upload failed
- **THEN** reuse the saved Topic and package and do not duplicate the mark or backfill

#### Scenario: Make a Skill opens the form
- **WHEN** Make a Skill misses a value and opens New skill
- **THEN** every known value is filled in, the missing field is marked, and nothing is created before the admin saves

### Requirement: The server authorizes each package write

The server SHALL require admin authority and normal create or edit rights, an eligible public Scan Topic and an exact existing registry and package identity for assignment. Enforce one active Topic per package and one package per Topic. Only explicit authorized edits may clear a mark. Omission preserves it. Reject invalid writes before committing any part of the Topic save. Keep package input out of suggestions, Carl and MCP tools.

#### Scenario: A forged write
- **WHEN** a non-admin sends a package on create, sets or replaces one on edit or explicitly clears one, even as owner or team editor
- **THEN** refuse the request without changing the Topic, its mark or publication work

#### Scenario: An admin lacks access or the Topic is ineligible
- **WHEN** an admin lacks create or edit rights, requests nonpublic visibility, targets an Inspection or combines publishing a previously nonpublic Topic with assignment
- **THEN** refuse the write and preserve existing access rules and hidden Topic responses

#### Scenario: No verified package
- **WHEN** the registry or package name is invalid, absent, mismatched or temporarily unverifiable
- **THEN** save nothing, distinguish an unavailable registry from a missing package and show the reason in the normal save-error location with the draft intact

#### Scenario: Two saves race for one package
- **WHEN** two eligible Topics request the same canonical registry and package name or an existing assignment already holds it
- **THEN** at most one succeeds and the losing save reports a conflict without creating an unmarked Topic or altering prior data

#### Scenario: An unchanged edit
- **WHEN** a client omits Package on an otherwise authorized public edit
- **THEN** preserve the assignment without requiring a registry lookup or starting another backfill

#### Scenario: A stale edit
- **WHEN** the editor's admin role, access, assignment or Topic visibility has changed before the write
- **THEN** reject stale changes and never clear or replace another editor's assignment

#### Scenario: Registry conflict
- **WHEN** two eligible Topics use the same spelling from different registries
- **THEN** a save affects only the chosen registry and a second assignment in that registry is refused

### Requirement: Start a new Skill at maximum Findings

The shared editor SHALL select the highest allowed Findings option for a new Skill.

#### Scenario: Existing or ordinary Topic
- **WHEN** the editor opens for another kind or an existing Topic
- **THEN** keep the normal default or the saved value

### Requirement: Identify Skill media like Inspection media

Web and mobile SHALL use Lucide cpu-ai for Skill. Show its pill only where the same placement shows an Inspection pill. Keep the existing text labels, menu choices and filters.

#### Scenario: Compact Skill image
- **WHEN** a reader sees the compact image on a Skill Topic row, Topic header or episode header
- **THEN** the pill contains only the icon and the accessible name includes Skill

#### Scenario: Large Skill image or video
- **WHEN** a reader sees a full Skill card, large preview or video
- **THEN** the pill shows the icon followed by Skill in the same position as an Inspection pill
- **AND** Inspection and ordinary Topic images keep their existing treatment

#### Scenario: Small result images stay clear
- **WHEN** a reader sees a thumbnail in Brews News, search or the Scan Calendar, including a Finding or episode thumbnail
- **THEN** the image shows no pill even when the Topic has a package
- **AND** other images outside the Inspection placements, including the widget and embedded Topic list header, remain clear
