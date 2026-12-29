# Spec Delta

## ADDED Requirements

### Requirement: Skill creation and conversion use the manual editor

On both clients only an admin SHALL see Package, required in New skill and optional when editing a public Scan Topic they may edit. Show the current name on edit. Hide visibility while a Skill is active or being created. Preserve the surrounding fields and standard save feedback. No other entry point SHALL offer the mark.

#### Scenario: An admin saves New skill
- **WHEN** an admin selects Skill, enters an existing npm package, completes the usual Topic fields and saves
- **THEN** one public Skill Topic opens with that package, the entered settings, Max findings and ordinary Scan behavior
- **AND** the editor had no visibility control and retained the Title field style for Package

#### Scenario: New skill needs a package
- **WHEN** the admin submits a blank or whitespace-only Package in New skill
- **THEN** keep the form open with a required-field error and create no Topic

#### Scenario: Convert a public Topic and reverse it
- **WHEN** an admin saves Package on a public Scan Topic they may edit, then reopens the same form
- **THEN** the name is present and visibility is locked to public
- **AND** clearing Package and saving restores an ordinary public Topic with the same identity, followers, settings, Findings and media and queues a withdrawal

#### Scenario: Ordinary edits and ineligible paths
- **WHEN** a non-admin edits a Topic, an admin edits a private, invite or Inspection Topic, or a user opens the ordinary create form
- **THEN** the field is absent and changing unrelated fields cannot assign or remove a package

#### Scenario: A failed upload follows an accepted create
- **WHEN** the user retries after a Skill was saved and a later attachment upload failed
- **THEN** reuse the saved Topic and package and do not duplicate the mark or backfill

### Requirement: The server authorizes each package write

The server SHALL require admin authority and normal create or edit rights, an eligible public Scan Topic and an exact existing npm identity for assignment. Enforce one active Topic per package and one package per Topic. Only explicit authorized edits may clear a mark. Omission preserves it. Reject invalid writes before committing any part of the Topic save. Keep package input out of suggestions, Carl and MCP tools.

#### Scenario: A forged write
- **WHEN** a non-admin sends a package on create, sets or replaces one on edit or explicitly clears one, even as owner or team editor
- **THEN** refuse the request without changing the Topic, its mark or publication work

#### Scenario: An admin lacks access or the Topic is ineligible
- **WHEN** an admin lacks create or edit rights, requests nonpublic visibility, targets an Inspection or combines publishing a previously nonpublic Topic with assignment
- **THEN** refuse the write and preserve existing access rules and hidden Topic responses

#### Scenario: No verified package
- **WHEN** the npm name is invalid, absent, mismatched or temporarily unverifiable
- **THEN** save nothing, distinguish an unavailable registry from a missing package and show the reason in the normal save-error location with the draft intact

#### Scenario: Two saves race for one package
- **WHEN** two eligible Topics request the same canonical npm package or an existing assignment already holds it
- **THEN** at most one succeeds and the losing save reports a conflict without creating an unmarked Topic or altering prior data

#### Scenario: An unchanged edit
- **WHEN** a client omits Package on an otherwise authorized public edit
- **THEN** preserve the assignment without requiring a registry lookup or starting another backfill

#### Scenario: A stale edit
- **WHEN** the editor's admin role, access, assignment or Topic visibility has changed before the write
- **THEN** reject stale changes and never clear or replace another editor's assignment

## MODIFIED Requirements

### Requirement: Editing happens in a modal, not a route
The form choice SHALL open the existing Topic editor in place, with the current close control. Its ordinary create mode SHALL keep the "Your new topic" title, weekly schedule, invite visibility and default Sources. Ordinary edits SHALL retain "Edit your topic". Use the same modal or sheet for New skill with the additional Package field after Title and public visibility fixed. An admin editing a public Scan Topic they may edit SHALL see the same field. Keep Title, Carl's Prompt, Tags, schedule, Max findings, sharing, Sources, Attachments, image, podcast controls and Cancel and Save wherever they apply. Retain the current order, spacing and sizing. Keep the tag pills, per-pill removal and search-and-create picker with its filter, matching rows and Create action. Only hide the visibility choice for a Skill. Preserve the independent Inspection edit rules. The Sources field SHALL split into a default group — one row per kind in the shared default-Source registry, each labeled from that registry, removable when on and offered as a turn-on control when off, Carl's built-in web scout (`web`) among them — and a custom group listing the other sources with ✕ and an add picker offering the editable source kinds, including `podcast`, which takes a show's podcast id. The `/topics/:id/edit` route SHALL NOT exist.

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

### Requirement: Save applies the whole edit through the gate
Save SHALL apply the edit as desired state: one update call carrying the fields, any explicit Package edit, the full invitee list, and the full source list (the api reconciles stored rows — kept by id, inserted without id, deleted when missing), then staged attachment uploads, then staged attachment removals. The api SHALL validate the payload (non-empty name, enum frequency/visibility, well-formed invitee emails, source kinds limited to the editable set: url, rss, reddit, youtube, podcast, search, bluesky and x. The default Web Search uses search) and SHALL authorize the write through `isAllowed(user, "topic:edit", topic)`, which enforces current owner, team and admin access. An explicit Package write also requires an admin. Commit it with the Topic fields, invitees and Sources. These steps SHALL run in sequence and are not one transaction: the field, invitee, and source update commits first, then staged uploads and removals apply independently, so a failure partway leaves the committed update in place with some attachments not yet uploaded or removed. The modal SHALL show the error, keep the committed update and let a retry reconcile the lists. Cancel discards staged attachment changes.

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
