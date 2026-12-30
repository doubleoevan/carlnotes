# Spec Delta

## MODIFIED Requirements

### Requirement: A Skill Topic explains what readers can install

On both clients the page SHALL show the Skill section only when the Topic has an assigned package and at least one published entry. Place the guide immediately below Skill discoveries and before the comment thread. Keep the Skill heading open with the CpuAi icon and a highlighted copy button on the right. Show the package, source-supported ranges, newest checked version per entry, entries with sources, published folder link and Skills CLI command selecting exactly that skill. Preserve every ordinary Scan section. Show no candidate, diagnostic, invented range or link to a missing skill.

#### Scenario: No entry has landed
- **WHEN** a marked Topic has no publication or its publication has no entries
- **THEN** omit the whole Skill section, including its heading and the standalone package name
- **AND** keep its Skill identity and ordinary Topic content

#### Scenario: Two disjoint ranges
- **WHEN** the published entries apply to two distinct intervals
- **THEN** preserve the gap and show each entry’s own range, consequence, fix and source
- **AND** leave an extra space before the lowercase **source** link and show the same decorative ExternalLink icon as **View on GitHub**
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
- **THEN** render headings, emphasis, lists and code with standard links, fade the end of the preview and offer read more underneath
- **AND** let the reader scroll the expanded guide and return to the preview with read less
- **AND** reveal a source when keyboard focus moves into the faded part of the preview

#### Scenario: Read a short Skill
- **WHEN** the guide fits in the preview
- **THEN** show the complete guide without a fade or toggle

#### Scenario: Install from the guide
- **WHEN** the reader sees a published Skill
- **THEN** show Copy install command opposite the Skill heading and View on GitHub with a decorative ExternalLink icon opposite the package heading inside the card
- **AND** show all changes with their ranges and no dropdown

#### Scenario: A reader can recognize the Skill sections

- **WHEN** a Topic has a Skill assignment, including before the first publication
- **THEN** show Skill discoveries in place of Topic findings, Specs in the card and popup, Configuration for its settings, Checkpoints for its history, Notebook for its Journal and Skill notes for its notes
- **AND** put Skill discoveries above the Skill guide when it is published, keeping the guide visible when discoveries are collapsed
- **AND** count updates and notes separately in Checkpoints and use Release note for one item in Notebook and Release notes otherwise
- **AND** keep the same permissions and actions, including the original names on ordinary Topics and the Binder on Inspections

#### Scenario: A reader updates an assigned Skill

- **WHEN** a reader has permission to run a Scan of a Skill, even before the guide is published
- **THEN** show the highlighted Update action with the Lucide CpuAi icon at the top right on web and mobile, including when a limit blocks the action
- **AND** keep the existing Scan permissions, quotas, start, cancellation, polling and failure handling
- **AND** show Carl is updating… during the start and the running Scan, with Stop this update when it can be stopped
- **AND** show the same running label in the embedded view and the calendar without changing the model response

#### Scenario: A reader watches another kind of work

- **WHEN** an Inspection is running
- **THEN** keep the waiting message until the read begins, then show Carl is inspecting… on both clients and announce the running Inspection on the calendar
- **AND** ordinary Topics keep Brew, their coffee icon and Carl is Brewing…
