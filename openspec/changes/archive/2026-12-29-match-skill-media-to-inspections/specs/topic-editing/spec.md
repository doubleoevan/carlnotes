## MODIFIED Requirements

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
