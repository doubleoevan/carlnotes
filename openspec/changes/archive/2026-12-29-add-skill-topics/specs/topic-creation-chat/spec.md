# Spec Delta

## MODIFIED Requirements

### Requirement: The New Topic button offers the chat
The New Topic button on the home, activity, profile, and Podcast Episode pages, on a Topic page for a signed-in user who
may not scan the Topic, and the actions menu's New topic option SHALL open a dialog whose first two choices are making
the Topic in the form and making it with Carl, and the second SHALL open the panel on the new-topic chat. The team
page's Add Topic SHALL keep opening its picker, whose New topic option opens the same dialog.

On web and mobile, the outlined Inspection control SHALL keep its position, dimensions and responsive labels. For an admin only, it SHALL gain a chevron and open the existing options menu with Inspection and Skill, each with its own icon. Inspection SHALL open the usual Inspection dialog. Skill SHALL open the same manual form as "Do it myself" in New skill mode. Keep the other choices in place. Show no additional button.

The scenario names about plan redirects or hiding the choice identify legacy cases. Their assertions below cover current behavior on both clients.

#### Scenario: A user chooses Carl
- **WHEN** a signed-in user presses New Topic on the home page and picks making it with Carl
- **THEN** the dialog closes and the panel opens on the new-topic chat

#### Scenario: A user chooses the form
- **WHEN** a signed-in user presses New Topic and picks making it themselves
- **THEN** the create form opens in place of the dialog

#### Scenario: Every user on the web sees the third choice
- **WHEN** a user on the free plan presses New Topic on the web
- **THEN** the dialog shows "Let's get started" above one row of "Inspection" with the inspection icon, the form
  choice, and the Carl choice, in that order

#### Scenario: A user who passes the gate chooses an inspection
- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** the user presses New Topic and picks "Inspection"
- **THEN** the choice dialog closes and the new inspection dialog opens on its repository url field

#### Scenario: A user at the repository limit still opens the new inspection dialog
- **GIVEN** a user on the Enterprise plan whose inspection Topics already name `repositoryLimit` distinct
  repositories
- **WHEN** the user presses New Topic and picks "Inspection"
- **THEN** the new inspection dialog opens, because the gate is asked with no repository known
- **AND** a refusal for the repository limit comes later, inside that dialog, once the repository is known

#### Scenario: A user who does not pass the gate is led to the plans page on the web
- **GIVEN** a signed-in non-admin on the Premium plan
- **WHEN** the user picks the plain Inspection button on the web
- **THEN** the new inspection dialog opens directly with its existing eligibility rules and no Skill option

#### Scenario: The app shows the third choice to a user who passes the gate
- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** the user presses New Topic in the app and picks "Inspection"
- **THEN** the dialog showed three choices, and the new inspection dialog opens

#### Scenario: The app leaves the third choice out for a user who does not pass the gate
- **GIVEN** a signed-in non-admin on the Premium plan
- **WHEN** the user presses New Topic in the app
- **THEN** the plain Inspection button opens the usual inspection dialog, with no Skill menu or purchase path

#### Scenario: An admin sees the third choice in the app
- **GIVEN** an admin on the free plan
- **WHEN** the admin presses New Topic and opens the outlined Inspection control
- **THEN** the two options are Inspection and Skill, and picking Inspection opens the new inspection dialog

#### Scenario: An admin chooses Skill on either client
- **WHEN** an admin opens the menu in New topic on web, iOS or Android
- **THEN** the first option is Inspection with its current icon and the second is Skill with a package icon
- **AND** choosing Skill closes the menu and chooser and opens New skill in the ordinary Topic form

#### Scenario: An admin dismisses the menu
- **WHEN** the admin dismisses it before choosing an action
- **THEN** the original choices remain available, focus returns to the trigger and no form opens

#### Scenario: Ordinary creation paths stay ordinary
- **WHEN** an admin chooses Do it myself or Build with Carl, opens a suggested Topic or uses an MCP creation tool
- **THEN** no path offers Skill or sends a package assignment, and reopening the manual form has no prior Skill state

#### Scenario: No admin role is available
- **WHEN** an account lacks a confirmed admin role on either client
- **THEN** the ordinary Inspection button has no menu, no chevron and no Skill action

### Requirement: The team page's chooser opens the new inspection dialog with that Team preset

The "Inspection" choice of the chooser that the team page's New topic option opens SHALL open the new
inspection dialog with that Team preset, as the chooser's other choices preset it, so the inspection Topic is created
on that Team. The choice SHALL show and open by the rule of the New Topic dialog's third choice, which the requirement
"The New Topic button offers the chat" states.

The plans redirect scenario names the previous behavior to guard against.

#### Scenario: An inspection is chosen from a team page
- **GIVEN** a Team's leader who passes `inspection:create`
- **WHEN** the leader picks New topic in the team's Add Topic picker and then "Inspection"
- **THEN** the new inspection dialog opens with that Team preset, and the create writes the inspection Topic on that
  Team

#### Scenario: A leader who does not pass the gate is led to the plans page from a team page
- **GIVEN** a signed-in non-admin leader on the web
- **WHEN** the leader picks New topic and presses Inspection
- **THEN** the existing inspection setup opens with the Team preset without a plans redirect and applies normal authorization

#### Scenario: An admin chooses Skill on a team page
- **WHEN** an admin who can add a Topic to a Team chooses New topic and then Skill
- **THEN** the ordinary Topic form opens as New skill with the same Team preset, and the normal team assignment follows a successful save
