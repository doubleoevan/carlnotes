## MODIFIED Requirements

### Requirement: A Topic's visitor copies are cleared together

One clear by Topic SHALL delete the visitor copies of the Topic's page, of its owner's profile, and of each team page
that holds the Topic, and SHALL give the Topic a new page version, so no stored copy of its podcast episode pages or
Topic Post pages is served again. Every write that drops a Topic's page copy SHALL go through it. The copies' keys and
that clear SHALL live in the database package, because the pipeline clears them and a package never imports an app.

#### Scenario: A Topic made private leaves every copy

- **WHEN** an owner makes a public Topic private
- **THEN** the next visitor read of its page, of its podcast episode pages, and of its Topic Post pages is answered from
  the database as a Topic the visitor may not open, and its owner's profile and its teams' pages are built fresh without
  it

#### Scenario: A Topic edit reaches the owner's profile

- **WHEN** an owner renames a public Topic and a visitor then opens the owner's profile
- **THEN** the profile is built fresh and shows the new name, with no wait for the copy's 60 seconds

#### Scenario: A Topic with thousands of pages clears in one step

- **GIVEN** a Topic with 3,000 podcast episode pages and Topic Post pages
- **WHEN** its owner renames it
- **THEN** one clear makes every stored copy of those pages unreachable, and it lists none of their ids
