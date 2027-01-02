# topic-kinds Specification

## Purpose
Say in one stored value what a Topic is, tie that value to the Topic's details, and keep everything that differs by kind
in one definition that every client and service reads.

## Requirements

### Requirement: Every Topic stores one kind

Every Topic SHALL store exactly one kind: `topic`, `inspection`, `skill` or `releases`. The kind SHALL be set when the
Topic is created. It SHALL change only when a Topic becomes a Skill or stops being one.

#### Scenario: Existing Topics get their kind

- **GIVEN** a Topic with an inspection kind, a Topic with a package and a Topic with neither
- **WHEN** the migration runs
- **THEN** their kinds are `inspection`, `skill` and `topic`, and no other field of a Topic changes

#### Scenario: A Topic becomes a Skill and stops being one

- **WHEN** an admin saves a package on an ordinary public Topic and later clears it
- **THEN** its kind changes to `skill` with the first save and back to `topic` with the second

#### Scenario: An ordinary edit

- **WHEN** an editor changes the title, the Prompt or the Sources of a Topic
- **THEN** its kind stays

### Requirement: The database ties the kind to its details

The database SHALL refuse a Topic of kind `inspection` without an inspection kind, a Topic of kind `skill` without a
package, a Topic of any other kind with either of the two, and a second Topic of kind `releases`.

#### Scenario: An Inspection that is also a Skill

- **WHEN** a write gives one Topic an inspection kind and a package
- **THEN** the database refuses it, whatever kind the write names

#### Scenario: A second Releases Topic

- **GIVEN** a Topic of kind `releases`
- **WHEN** a write creates another one or changes another Topic to that kind
- **THEN** the database refuses it

#### Scenario: A Skill without its package

- **WHEN** a write creates a Topic of kind `skill` and names no package
- **THEN** the database refuses it and does not turn it into an ordinary Topic

### Requirement: A row written without a kind gets the right one

During a deploy the release being replaced still writes Topics without a kind. The database SHALL accept those rows and
SHALL store the kind that their details say.

#### Scenario: The previous release creates an Inspection

- **WHEN** the previous release inserts a Topic with an inspection kind and no Topic kind
- **THEN** the row is stored with the kind `inspection`

#### Scenario: The previous release changes a package

- **WHEN** the previous release assigns a package to an ordinary Topic and then clears it
- **THEN** the row's kind changes to `skill` and back to `topic`

### Requirement: One definition holds what differs by kind

One shared definition per kind SHALL hold its name, icon, badge, title prefix, headings, button and status texts, and
what the kind can do. Web, mobile, the API, the worker and MCP SHALL read it. No other code SHALL work out a Topic's
kind from its inspection kind or its package.

#### Scenario: Code guesses the kind

- **WHEN** code outside the definition treats a missing or present inspection kind or package as the kind of a Topic
- **THEN** a structure test fails and names the file and the line

#### Scenario: Code needs the detail itself

- **WHEN** code reads which Inspection a Topic runs or which package a Skill follows
- **THEN** it reads that field, and the structure test passes

#### Scenario: The kinds that exist keep their look

- **WHEN** a reader opens the lists, filters, counts and pages of ordinary Topics, Inspections and Skills
- **THEN** every icon, order and count is the same as before the definition, and so is every text but the names of
  films, podcasts and discoveries below

### Requirement: A kind names its film, podcast and discoveries

An ordinary Topic's films SHALL be "Coffee Break cinema" and its podcast "Coffee Break podcast". A Skill's SHALL be
"Skill film" and "Skill podcast", and its Findings "New discoveries". Open Source Releases' SHALL be "Releases film" and
"Releases podcast", and its Topic Posts "Changelog 🚀". The topic page, the info box, the player, the edit form and the
Scan emails SHALL take these names from the definition.

#### Scenario: A Skill's page

- **WHEN** a visitor opens a Skill with a film and two Podcast Episodes
- **THEN** its sections read "Skill film", "Skill podcast", "New discoveries" and "Skill podcast episodes"

#### Scenario: The page of Open Source Releases

- **WHEN** a visitor opens Open Source Releases with a film and two Podcast Episodes
- **THEN** its sections read "Releases film", "Releases podcast", "New releases", "Changelog 🚀" and "Releases podcast
  episodes"

#### Scenario: A Scan email of a Skill

- **WHEN** a Scan of a Skill finds something new and records a Podcast Episode
- **THEN** its email names "a new Skill episode" and heads the episode "Skill podcast with Carl and Vienna"

### Requirement: Answers carry the kind beside the two older fields

Every API and MCP answer that carries `inspectionKind` or `packageSkill` SHALL keep both and add `topicKind`. A client
that does not know a kind SHALL show an ordinary Topic.

#### Scenario: An installed app reads the Releases Topic

- **WHEN** a mobile app from before this release lists and opens Open Source Releases
- **THEN** it shows an ordinary Topic with its Findings, and nothing fails

#### Scenario: An answer without the kind

- **WHEN** a new client reads an answer that the previous release wrote without `topicKind`
- **THEN** the shared definition gives the kind that the two older fields say

#### Scenario: A kind from a later release

- **WHEN** a client reads a `topicKind` that it does not know
- **THEN** it shows an ordinary Topic
