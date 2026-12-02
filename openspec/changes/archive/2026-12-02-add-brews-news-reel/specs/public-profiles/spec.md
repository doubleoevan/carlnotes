# Public profiles

## REMOVED Requirements

### Requirement: An admin switches someone else's profile between the user view and the visitor view

**Reason**: The profile shows the content its reader may open automatically.
**Migration**: Web and mobile remove the audience dropdown. Existing clients can still request the visitor audience.

## ADDED Requirements

### Requirement: The profile uses the current reader’s access

Web and mobile SHALL open the person’s profile with the current reader’s access. Brews News SHALL omit the audience dropdown and offer Week, Day and Hour.

#### Scenario: An admin opens another person’s profile

- **WHEN** an admin opens another person’s profile
- **THEN** Brews News shows the updates and recap the admin may read, with the period picker and no audience dropdown

#### Scenario: A visitor reads the profile

- **WHEN** a visitor opens the profile or a client requests the visitor audience
- **THEN** the profile and Brews News show only content visible to a visitor
