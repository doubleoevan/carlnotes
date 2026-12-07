# Spec Delta

## MODIFIED Requirements

### Requirement: New topic and Edit topic offer chat or form

Every mobile New topic action SHALL open the web's choice between "Do it myself" and "Build with Carl" outside the Team
edit sheet, whose New topic row opens the form as on the web. The choice SHALL also show the web's third choice,
"Inspection", only to a user who passes `inspection:create`, and that choice SHALL open the new inspection
dialog, which the app draws as a sheet. A user who does not pass `inspection:create` SHALL see the two choices alone.
The form choice SHALL open the existing form, with a Team preset where the web presets one. "Build with Carl" SHALL
open the new-topic chat with that Team on the draft. "Inspection" SHALL open the new inspection dialog with
that Team preset, as the other two choices do. Edit topic SHALL offer "Do it myself" and "Edit with Carl" to a person
who may edit the Topic, unless the Topic is an inspection Topic. An inspection Topic has no private chat panel, so its
Edit topic SHALL open the form with no choice, as on the web.

#### Scenario: Build with Carl from a Team
- **WHEN** a leader picks New topic from the Team screen and then Build with Carl
- **THEN** the new-topic chat opens with that Team on the draft card

#### Scenario: Edit with Carl
- **WHEN** an owner picks Edit topic and then Edit with Carl
- **THEN** the private chat about that Topic opens, and its edit previews work as before

#### Scenario: Do it myself
- **WHEN** a user picks New topic and then Do it myself
- **THEN** the existing create form opens unchanged

#### Scenario: New topic from the Team edit sheet
- **WHEN** a leader picks the New topic row in the Team edit sheet's topic picker
- **THEN** the create form opens with that Team, as on the web, and the saved Topic joins the picker

#### Scenario: A user who passes inspection:create sees the third choice
- **GIVEN** a user on the Enterprise plan, whom the gate allows `inspection:create`
- **WHEN** the user picks New topic in the app and then "Inspection"
- **THEN** the choice showed "Do it myself", "Build with Carl", and "Inspection"
- **AND** the new inspection dialog opens as a sheet on its repository url field

#### Scenario: A user at the repository limit still sees the third choice
- **GIVEN** a user on the Enterprise plan whose inspection Topic already names one repository
- **WHEN** the user picks New topic in the app
- **THEN** the choice shows "Inspection", because `inspection:create` is asked with no repository known
- **AND** the repository limit is refused inside the new inspection dialog, as the `repository-inspections` capability
  states

#### Scenario: The Inspection choice from a Team
- **GIVEN** a Team leader whom the gate allows `inspection:create`
- **WHEN** the leader picks New topic from the Team screen and then "Inspection"
- **THEN** the new inspection dialog opens with that Team preset

#### Scenario: A user who does not pass inspection:create sees two choices
- **GIVEN** a user on the Premium plan, whom the gate refuses `inspection:create`
- **WHEN** the user picks New topic in the app
- **THEN** the choice shows "Do it myself" and "Build with Carl" alone, with no "Inspection"

#### Scenario: Edit topic on an inspection Topic opens the form
- **GIVEN** a person who may edit an inspection Topic
- **WHEN** the person picks Edit topic in the app
- **THEN** the edit form opens with no choice, and no "Edit with Carl" shows
