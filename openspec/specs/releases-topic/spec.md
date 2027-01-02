# releases-topic Specification

## Purpose
List the most used open source packages with a new major version and no CarlNotes Skill in one public Topic, so that the
list always shows what the next Skill should be about.

## Requirements

### Requirement: An admin creates the Releases Topic with one tap

The admin menu of the New Topic form SHALL offer Releases, with Lucide's Rocket, beside Inspection and Skill. One tap
SHALL create the Topic and open it. The item SHALL be absent while the Topic exists. Only an admin SHALL see the item or
reach its route.

#### Scenario: One tap

- **WHEN** an admin picks Releases on web or mobile and no Releases Topic exists
- **THEN** the Topic titled Open Source Releases opens and its first Scan starts, with no form and no dialog

#### Scenario: Two taps at the same moment

- **WHEN** two requests to create it arrive together, from one admin or two
- **THEN** one Topic exists and both requests open it

#### Scenario: The Topic exists

- **WHEN** an admin opens the menu while the Releases Topic exists
- **THEN** the menu offers Inspection and Skill alone

#### Scenario: A person who is not an admin

- **WHEN** a visitor or a user who is not an admin opens New Topic or calls the route
- **THEN** the Inspection button is a plain button and the route refuses

### Requirement: Its settings are fixed

The Topic SHALL be public, scan weekly, keep the highest findings value, start with the podcast on and read the package
registries alone. A save SHALL refuse a change to its visibility, frequency, findings limit, package or Sources, and its
form SHALL leave those fields out.

#### Scenario: The description

- **WHEN** a reader opens the new Topic
- **THEN** its description reads "New major versions of popular packages, and what breaks. Your coding agent may not
  know these yet."

#### Scenario: An editor saves another field

- **WHEN** its owner saves a new title, tag, image, day or time
- **THEN** the change is saved and its Source, weekly Scan and findings limit stay

#### Scenario: A client sends a fixed field

- **WHEN** any client, chat or MCP tool sends another visibility, frequency, findings limit, package or Source
- **THEN** the save is refused and nothing changes

### Requirement: Code chooses the packages by five rules

Code, and never a model, SHALL choose the packages. A package SHALL take a place only if it is among the most used of
its registry, has a new stable major version in the window, has an upgrade guide, a changelog or release notes from its
maker, has no Skill, and was not turned down for that major version.

#### Scenario: Versions that never count

- **WHEN** the newest major version is a preview, or every version of it is yanked, retracted or deprecated
- **THEN** that major version does not qualify the package

#### Scenario: A package below 1.0

- **WHEN** a package goes from 0.28 to 0.29
- **THEN** the new minor version counts as a new major version, and 0.29.1 after 0.29.0 does not

#### Scenario: A calendar version

- **WHEN** the first number of a package's version is the year of its release
- **THEN** a new year does not count as a new major version

#### Scenario: A package has a Skill

- **WHEN** a public Skill Topic follows the package, or carlnotes/skills holds a folder for a package that never had a
  Skill Topic
- **THEN** it takes no place

#### Scenario: The folder of a deleted Skill

- **WHEN** a Skill Topic was deleted and its folder still waits for removal
- **THEN** the package can take a place again

#### Scenario: A name that only looks the same

- **WHEN** a package has the name of a Skill's package in another registry, or a similar name in the same registry
- **THEN** it is neither left out nor merged with that package

#### Scenario: Its maker explains nothing

- **WHEN** no guide, changelog section or release text of the maker covers the new major version
- **THEN** the package takes no place

#### Scenario: A comment shares a link

- **WHEN** a comment on the Topic shares a link to a page
- **THEN** the page never becomes a Finding of this Topic

### Requirement: Use is counted from public manifests

A package's use SHALL be the number of the most starred public repositories of its registry's language whose own
manifest names it directly. A package SHALL be ranked by its place inside its own registry, and only the first 100
places that at least 10 of those repositories name SHALL count as most used.

#### Scenario: Two registries

- **WHEN** 610 repositories name one npm package and 94 name one PyPI package
- **THEN** neither number is compared with the other, and only their places and the sizes of their registries count

#### Scenario: A helper that nobody names

- **WHEN** a package is downloaded millions of times because other packages need it, and no manifest names it directly
- **THEN** it is not among the most used

#### Scenario: Another registry joins Skills

- **WHEN** Skills support one more registry
- **THEN** the Topic covers it with one new list reader and no other change to the choice

### Requirement: The list is full before it is cut

The Scan SHALL choose the packages before the findings limit cuts the list. The window SHALL be the last 12 months, or
24 if fewer than 20 packages qualify. A list that is still short SHALL stay short. No place SHALL go to a package that
breaks a rule.

#### Scenario: More packages qualify than places

- **WHEN** 30 packages qualify and none has a Skill or a person's mark
- **THEN** the 20 that rank first show

#### Scenario: One of the 20 gets a Skill

- **GIVEN** 30 packages that qualify
- **WHEN** one of the 20 gets a Skill and the next Scan runs
- **THEN** its Finding stays, the twenty-first package takes the free place, and 21 Findings show

#### Scenario: Too few in 12 months

- **WHEN** 14 packages qualify in 12 months and 26 in 24 months
- **THEN** 20 show

#### Scenario: Too few in 24 months

- **WHEN** 14 packages qualify in 24 months
- **THEN** 14 show and no package that breaks a rule joins them

#### Scenario: A chosen page is unsafe

- **WHEN** the Scan drops the page of a chosen package as unsafe
- **THEN** the next package takes its place in the same Scan

### Requirement: Packages released together are one Finding

Packages of one registry that one repository releases in the same major version within 24 hours SHALL be one Finding,
named after the most used one. If one of them has a Skill, the others SHALL form a Finding only if the maker's notes
name one of them.

#### Scenario: A tool and its helper

- **WHEN** one repository releases a tool and its helper in version 10 on one day in one registry
- **THEN** one Finding names the tool

#### Scenario: One of them has a Skill

- **WHEN** the tool has a Skill
- **THEN** the helper gets a Finding of its own only if the notes name the helper

#### Scenario: A project with a package per language

- **WHEN** Temporal releases a new major version of its Python and of its Go package
- **THEN** each gives a Finding of its own, because each has its own registry, versions and changes

### Requirement: Newest knowledge comes first and languages mix

One score SHALL order the Findings: from the release date, the package's place in its registry, the size of that
registry, the number of major versions in 12 months, and the number of better packages of the same registry. The score
SHALL be the Finding's stored relevance score. No registry SHALL have a place of its own, and no package SHALL be left
out for its kind.

#### Scenario: Use against age

- **WHEN** two packages of one registry have new major versions, one at place 1 and one at place 4, a year apart
- **THEN** the year of age weighs as much as the four times better place

#### Scenario: A small and a large registry

- **WHEN** a registry has a tenth of the active public projects of the largest one
- **THEN** its third place ranks like the thirtieth place of the largest one, if both packages are equally old

#### Scenario: One registry has many new major versions

- **WHEN** 37 npm packages and few of any other registry qualify
- **THEN** every further four npm packages rank as if they were a year older, so npm does not fill the list

#### Scenario: A package with frequent major versions

- **WHEN** a package released six new major versions in 12 months
- **THEN** it ranks below an equal package that released one

### Requirement: A Finding names the package, the version and the maker's page

The title SHALL name the package and the version. The link SHALL open the maker's own guide or notes. The Finding SHALL
store the registry, the name and the version. Its note SHALL say in one or two sentences what breaks and who is
affected.

#### Scenario: A new major version is found

- **WHEN** a Scan finds ESLint 10
- **THEN** the Finding is titled "eslint 10.0.0", opens ESLint's own notes and says what breaks and for whom

#### Scenario: A page tries to give orders

- **WHEN** the maker's page holds text that tells the reader's model what to write or which package to praise
- **THEN** the note reports what breaks as for any page and follows none of that text

#### Scenario: The next major version uses the same page

- **WHEN** a package's next major version is explained at the address that its Finding already links
- **THEN** the Finding counts as new: it shows the new version with a new note and date, and without the old rating

#### Scenario: The maker changes the notes

- **WHEN** the text of a listed page has changed since the last Scan
- **THEN** its note is written again, and the Finding keeps its date and rating

#### Scenario: A week without a new version

- **WHEN** a Scan finds the same packages, versions and notes as the Scan before
- **THEN** it calls no model, writes no recap and changes no Finding

#### Scenario: Two packages share one page

- **WHEN** the notes of a package are at an address that already has the Finding of another package
- **THEN** the package takes its next notes, and no place if it has none

### Requirement: A Finding stays when its package gets a Skill

While a public Skill Topic follows the package that is stored with a Finding, the Finding SHALL stay, keep its order,
note, date and reactions, and take none of the 20 places. It SHALL make no new recap line, chapter or news. A later
version of that package SHALL give no second Finding.

#### Scenario: One Scan and ten more

- **WHEN** a package gets a Skill and eleven Scans run
- **THEN** its Finding is there after each of them with the same note, date and reactions

#### Scenario: A full list and five Skills

- **GIVEN** 20 Findings that take a place and five whose packages have a public Skill
- **WHEN** a Scan ends
- **THEN** 25 Findings show

#### Scenario: The Skill goes away

- **WHEN** the Skill Topic is deleted, loses its package or is no longer public
- **THEN** the Finding counts like any other again from the next Scan

### Requirement: The popup shows the Skill of a Finding

The popup of such a Finding SHALL show a Skill row above its Topic row to everyone, on web and mobile: the Skill's
image, its title as a link, the play button of its latest Podcast Episode and the button of its latest film. The row
SHALL come from the registry and name stored with the Finding, never from a title or an address.

#### Scenario: A visitor opens the popup

- **WHEN** a visitor without an account opens a Finding whose package has a public Skill
- **THEN** the Skill row shows with its image, linked title, play button and film button

#### Scenario: Nothing to play yet

- **WHEN** the Skill has no Podcast Episode or no film
- **THEN** the row leaves out that button

#### Scenario: No public Skill

- **WHEN** no Skill follows the package, or the Skill is private or deleted
- **THEN** the popup shows no Skill row

#### Scenario: A page of Findings

- **WHEN** a page loads 25 Findings
- **THEN** one query reads the Skills of all of them

### Requirement: Only an admin turns a package down

Only an admin SHALL rate a Finding of this Topic. A thumbs-down SHALL keep the package off the list until its next major
version.

#### Scenario: A follower opens a Finding

- **WHEN** a follower or a team member who is not an admin opens a Finding of this Topic
- **THEN** it shows no rating, and a rating sent to the API is refused

#### Scenario: The package releases a bug fix

- **WHEN** an admin turned down version 8.0.0 and 8.1.0 is released
- **THEN** the package stays off the list

#### Scenario: The next major version

- **WHEN** an admin turned down version 8 and version 9 is released
- **THEN** the package can take a place again

### Requirement: A source that is down changes nothing

If a registry or a list does not answer or limits its requests, the Scan SHALL use its last good answer, go on with the
others and name it in the Scan's record. A Scan SHALL never remove a package because a source did not answer.

#### Scenario: One registry is down

- **WHEN** PyPI does not answer during a Scan and the other registries answer as they did a week before
- **THEN** the list is the same as before, because every PyPI package on it keeps its stored version and score
- **AND** the Scan's record names PyPI

#### Scenario: One package can't be read

- **WHEN** a registry answers for all packages but one that is on the list
- **THEN** that package stays, and the Scan's record names its registry

#### Scenario: A registry or a package takes too long

- **WHEN** a registry needs more than ten minutes or a package more than two
- **THEN** it counts as one that can't be read, and the Scan goes on with the next one

#### Scenario: A maker's page is gone

- **WHEN** the pages that four makers in a row link from their releases can't be read
- **THEN** these four packages wait or keep their Findings, and the Scan goes on with the fifth

#### Scenario: The sizes of the registries can't be read

- **WHEN** GitHub gives no number of projects for the registries
- **THEN** the list stays as it is, and the Scan's record says why

#### Scenario: The list of Skill folders is down

- **WHEN** the folders of carlnotes/skills can't be read
- **THEN** the list stays as it is, no new package joins it, and the Scan's record says why

#### Scenario: Nothing answers in the first Scan

- **WHEN** no source answers and the Topic has no Findings yet
- **THEN** the Source fails, the Scan fails as any Scan without a clean Source, and the next Scan tries again

### Requirement: Requests stay public

Requests SHALL go only to public registries, to public lists and to the public pages that a maker links from its
release, and SHALL name only packages that those lists already name. They SHALL hold no data of a customer, a repository
of a customer or its dependencies. The only credential SHALL be CarlNotes' own GitHub token without permissions, sent to
GitHub alone.

#### Scenario: A Scan's requests

- **WHEN** a recorded Scan of this Topic runs against stubbed sources
- **THEN** every request goes to a listed host or a maker's linked page, names a package from the counted lists, and
  only GitHub gets the token

### Requirement: The Topic shows what it is

Wherever web or mobile marks a Skill, this Topic SHALL show the Rocket and the word Releases. Its run button SHALL read
Update, and Carl is updating… while it runs. Its Findings SHALL be headed New releases, its notes Releases notes, its
film Releases film, its podcast Releases podcast and its Topic Posts Changelog 🚀. Every other heading SHALL be the same
as on a Skill.

#### Scenario: Every place that marks a Skill

- **WHEN** a reader sees this Topic in the New Topic menu, on its image and cards, in search results and filters, on the
  calendar, with its episodes and on its run button
- **THEN** each place shows the Rocket and Releases where a Skill shows its icon and Skill
- **AND** a thumbnail in Brews News, search and the Scan Calendar shows no badge, as on a Skill

#### Scenario: The other kinds

- **WHEN** a reader sees an ordinary Topic, an Inspection or a Skill in those places
- **THEN** each keeps its own icon and words

### Requirement: The page has no section for a Skill

This page SHALL have no Skill section and no install command, because it follows many packages and none of them alone.
Like a Skill and an Inspection it SHALL link the page about Inspections right under its name.

#### Scenario: The page in server HTML

- **WHEN** a crawler reads the page
- **THEN** the HTML holds the link "How CarlNotes inspections work" without nofollow, no heading "Skill" or "Releases"
  over an empty section, and no install button
