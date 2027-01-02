# Spec Delta

## MODIFIED Requirements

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
