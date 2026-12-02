# Home navigation and the Topics directory

## MODIFIED Requirements

### Requirement: The homepage renders the Feed from the committed design export
The Topics page at `/topics` SHALL implement the committed design export at `apps/docs/design/homepage.html`: the dark
hero band with Carl's headline, the overlapping search field (visual for now), and the collapsible Topic sections **Your
topics**, **Popular topics**, and **Staff pick topics**. Display type SHALL use Architects Daughter and body type SHALL use Karla. The
export is the source of truth for layout and interaction; the shipped theming and ambient background have since evolved
past it. The home route `/` renders the home page instead, which the `home-page` capability describes.

#### Scenario: Homepage shows the hero and topic sections
- **WHEN** the Topics page loads against the seeded dev data
- **THEN** it renders the hero band with the headline and the Your topics / Popular topics / Staff pick topics sections, each
  collapsible

### Requirement: The homepage opens the section that has something in it
For a signed-in user the Topics page SHALL open the "Your topics" section first, except when the user owns no Topic and
follows at least one, when it SHALL open "Your followed topics" instead. A visitor SHALL see “Popular topics” directly above “Staff pick topics”, with “Staff pick topics” initially expanded. A closed section SHALL be in the html and SHALL show without JavaScript, so a reader who cannot open it still
reads it, and SHALL hide with JavaScript until opened.

#### Scenario: A follower who owns nothing lands on what they follow
- **WHEN** a user who follows a Topic but owns none loads the Topics page
- **THEN** "Your followed topics" is the open section

#### Scenario: An owner lands on their own topics
- **WHEN** a user who owns a Topic loads the Topics page
- **THEN** "Your topics" is the open section, whatever they follow

#### Scenario: A closed section shows without JavaScript
- **WHEN** a client with no JavaScript loads a visitor's Topics page
- **THEN** the Popular topics rows appear above the Staff pick topics rows, and both sections are readable without JavaScript
- **AND** with JavaScript the Popular topics rows appear when the visitor expands that section

#### Scenario: The directory shows the staff selection below popular Topics

- **WHEN** a user or visitor opens the Topics directory
- **THEN** “Popular topics” appears immediately above “Staff pick topics”, and the latter shows the Topics in the admin’s chosen order

### Requirement: The directory lives on the Topics page

The Topics page at `/topics` SHALL keep the homepage’s Tags and New Topic row, sections, sort and view menus, paging and opening rules. On web and mobile, the signed-in user menu SHALL show Home, Topics and, when available, Specials, followed by the existing divider. Home SHALL open `/` with the Lucide Home icon and use the same icon size, active state, gap and padding as Topics.

#### Scenario: The directory moved whole

- **WHEN** a user opens `/topics`
- **THEN** they see the sections, controls, and paging the homepage showed before this change

#### Scenario: Topics is in the user menu

- **WHEN** a signed-in user opens the user menu
- **THEN** a Topics entry opens `/topics`

#### Scenario: Home is selected only at the signed-in home

- **WHEN** a signed-in user opens the menu at `/`
- **THEN** Home has the same selected treatment Topics receives at `/topics`, and Topics is unselected

#### Scenario: Home opens from Topics

- **WHEN** a signed-in user on the Topics page selects Home from the user menu on desktop web, narrow web or the mobile app
- **THEN** the menu closes and the signed-in home opens

#### Scenario: The user menu reserves a position for Specials

- **WHEN** a signed-in user opens the user menu at 375 pixels or desktop width in either theme
- **THEN** Home sits directly above Topics and its icon size, gap, row height and focus treatment match Topics
- **AND** before Specials ships the divider follows Topics with no empty row
- **AND** when Specials is available the order is Home, Topics, Specials, divider
