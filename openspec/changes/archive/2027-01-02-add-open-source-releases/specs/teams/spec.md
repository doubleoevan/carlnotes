# Spec Delta

## ADDED Requirements

### Requirement: A Team can hold the Skills of one language

A Team MAY store one language whose Skills it holds, and no two Teams SHALL store the same one. Code SHALL find the Team
of a Skill by that language and never by a Team's name. Saving the Skill form for a language without a Team SHALL store
the language on the chosen Team, unless that Team already holds another language.

#### Scenario: The Teams that exist

- **WHEN** the migration runs with Teams named TypeScript Skills, GO Skills and C# Skills
- **THEN** they store TypeScript, Go and C#, and no other field of a Team changes

#### Scenario: A Team that no listed language names

- **WHEN** the migration runs with a Team named Javascript Skills
- **THEN** it stores no language, and the next npm Skill joins the Team that holds TypeScript

#### Scenario: The first Skill of a language

- **WHEN** an admin saves the Skill form for a Rust package with a Team that holds no language, and no Team holds Rust
- **THEN** that Team stores Rust, and the next Rust Skill joins it

#### Scenario: The language has a Team

- **WHEN** an admin saves the Skill form for a Go package with another Team than the one that holds Go
- **THEN** the Skill joins the chosen Team, and neither Team's language changes

#### Scenario: A second Team for one language

- **WHEN** a write stores a language on a second Team
- **THEN** the database refuses it
