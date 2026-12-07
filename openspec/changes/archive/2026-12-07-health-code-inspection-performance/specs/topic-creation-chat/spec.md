# Spec Delta

## MODIFIED Requirements

### Requirement: The New Topic button offers the chat
The New Topic button on the home, activity, profile, and Podcast Episode pages, on a Topic page for a signed-in user who
may not scan the Topic, and the actions menu's New topic option SHALL open a dialog whose first two choices are making
the Topic in the form and making it with Carl, and the second SHALL open the panel on the new-topic chat. The team
page's Add Topic SHALL keep opening its picker, whose New topic option opens the same dialog.

The dialog SHALL have a third choice, "Inspection", with the inspection icon, first in one row with the other two
under the description "Let's get started". On the web it SHALL be shown to every user. For a user who passes `inspection:create` it SHALL close the choice
dialog and open the new inspection dialog. For any other user on the web it SHALL open the plans page with the toast
"Inspections come with the Enterprise plan." and no inspection dialog. In the app it SHALL be shown only to a user who
passes `inspection:create`, and every other user SHALL see the first two choices alone. The gate SHALL be asked with
no repository known, so the choice opens the new inspection dialog for a user who passes `inspection:create` however
many repositories that user's inspection Topics already name.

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
- **GIVEN** a user on the Premium plan, who does not pass `inspection:create`
- **WHEN** the user picks "Inspection" on the web
- **THEN** the plans page opens with the toast "Inspections come with the Enterprise plan.", and no inspection dialog
  opens

#### Scenario: The app shows the third choice to a user who passes the gate
- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** the user presses New Topic in the app and picks "Inspection"
- **THEN** the dialog showed three choices, and the new inspection dialog opens

#### Scenario: The app leaves the third choice out for a user who does not pass the gate
- **GIVEN** a user on the Premium plan, who does not pass `inspection:create`
- **WHEN** the user presses New Topic in the app
- **THEN** the dialog shows the form choice and the Carl choice alone, and no link to the plans page

#### Scenario: An admin sees the third choice in the app
- **GIVEN** an admin on the free plan, who passes `inspection:create`
- **WHEN** the admin presses New Topic in the app
- **THEN** the dialog shows "Inspection", and picking it opens the new inspection dialog

### Requirement: Every page offers a way to create a topic

Every page with the search bar SHALL let a user start a Topic. The pages with their own New Topic button are the home
page, the Podcast Episode page, a user's own activity and profile pages, and a Topic page for a signed-in user who may
not scan the Topic. The team page has its Add Topic button for a leader. A page with either button SHALL keep that
button as the way in. Every other page SHALL offer New topic in the search bar's actions menu, which SHALL open the
same new topic dialog and SHALL send a visitor to sign up first.

#### Scenario: A user starts a topic from a topic page

- **WHEN** a Topic's owner opens the actions menu on the Topic's page and picks New topic
- **THEN** the new topic dialog opens with its choices, and a saved topic opens its page

#### Scenario: A page with its own button leaves the option out

- **WHEN** a user opens the actions menu on the home page
- **THEN** the menu offers no New topic

#### Scenario: A visitor is sent to sign up

- **WHEN** a visitor opens the actions menu on the plans page and picks New topic
- **THEN** the sign-up page opens

## ADDED Requirements

### Requirement: The team page's chooser opens the new inspection dialog with that Team preset

The "Inspection" choice of the chooser that the team page's New topic option opens SHALL open the new
inspection dialog with that Team preset, as the chooser's other choices preset it, so the inspection Topic is created
on that Team. The choice SHALL show and open by the rule of the New Topic dialog's third choice, which the requirement
"The New Topic button offers the chat" states.

#### Scenario: An inspection is chosen from a team page
- **GIVEN** a Team's leader who passes `inspection:create`
- **WHEN** the leader picks New topic in the team's Add Topic picker and then "Inspection"
- **THEN** the new inspection dialog opens with that Team preset, and the create writes the inspection Topic on that
  Team

#### Scenario: A leader who does not pass the gate is led to the plans page from a team page
- **GIVEN** a Team's leader who does not pass `inspection:create`
- **WHEN** the leader picks New topic in the team's Add Topic picker on the web and then "Inspection"
- **THEN** the plans page opens with the toast "Inspections come with the Enterprise plan.", and no inspection dialog
  opens
