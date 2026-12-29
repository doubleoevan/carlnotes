## MODIFIED Requirements

### Requirement: Skill creation and conversion use the manual editor

On both clients only an admin SHALL see Package, required in New skill and optional when editing a public Scan Topic they may edit. Place Language beside Package using the existing form controls. Default to npm, list qualified languages and restore both values on edit. Hide visibility while a Skill is active or being created. Preserve the surrounding fields and standard save feedback. No other entry point SHALL offer the mark.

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
- **AND** clearing Package and saving restores an ordinary public Topic with the same identity, followers, settings, Findings and media and queues a withdrawal

#### Scenario: Ordinary edits and ineligible paths
- **WHEN** a non-admin edits a Topic, an admin edits a private, invite or Inspection Topic, or a user opens the ordinary create form
- **THEN** the field is absent and changing unrelated fields cannot assign or remove a package

#### Scenario: A failed upload follows an accepted create
- **WHEN** the user retries after a Skill was saved and a later attachment upload failed
- **THEN** reuse the saved Topic and package and do not duplicate the mark or backfill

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

## ADDED Requirements

### Requirement: Start a new Skill at maximum Findings

The shared editor SHALL select the highest allowed Findings option for a new Skill.

#### Scenario: Existing or ordinary Topic
- **WHEN** the editor opens for another kind or an existing Topic
- **THEN** keep the normal default or the saved value

### Requirement: Identify Skill media like Inspection media

The web and mobile apps SHALL use Lucide cpu-ai for Skill and reuse the Inspection pill on Skill images and videos.

#### Scenario: Compact Skill image
- **WHEN** a reader sees a small Skill thumbnail
- **THEN** the pill contains the icon alone and the accessible name includes Skill

#### Scenario: Large Skill image or video
- **WHEN** a reader sees a full Skill card, large thumbnail or video
- **THEN** the pill shows the icon followed by Skill in the same position as an Inspection pill
- **AND** Inspection and ordinary Topic images keep their existing treatment
