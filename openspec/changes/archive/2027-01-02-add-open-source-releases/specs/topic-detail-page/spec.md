# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
