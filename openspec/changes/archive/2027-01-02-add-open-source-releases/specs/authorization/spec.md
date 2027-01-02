# Spec Delta

## ADDED Requirements

### Requirement: Only an admin who owns the Topic may hand it over

`isAllowed` SHALL grant `topic:transfer` only to an admin who owns the Topic, and only for a kind of Topic whose
definition allows it. It SHALL be decided by its own rule, before the general rights of an admin. Making an offer,
reading it in the modal and withdrawing it SHALL each check it. The recipient of the offer SHALL read its page and
accept it without this right.

#### Scenario: Admin without ownership

- **WHEN** an admin asks for `topic:transfer` on a Topic of another user
- **THEN** it is refused

#### Scenario: Owner without the role

- **WHEN** an owner who is no admin asks for it
- **THEN** it is refused

#### Scenario: The person who accepts

- **WHEN** a recipient without the admin role accepts
- **THEN** the gate asks for no role

### Requirement: The admin role opens no Inspection

The admin role by itself SHALL NOT open an Inspection that isn't public. `isAllowed` SHALL decide `topic:view` of an
Inspection as for any other user, and SHALL refuse `topic:invite` and `topicPost:publish` on it to everybody who may not
view it. An admin who reads another person's pages SHALL get nothing of such an Inspection but its name, dates,
visibility and costs in a table. The right to edit or delete any Topic stays.

#### Scenario: An admin without access

- **WHEN** an admin who has no role, follow or accepted invite on a Security Inspection reads its page, its findings,
  its podcast episode, the search or any tool
- **THEN** each of them answers as for a person who isn't signed in

#### Scenario: An admin whom the owner invited

- **WHEN** the owner invites that admin and the admin accepts
- **THEN** the admin reads the Inspection as any invited person does

#### Scenario: Writing on it

- **WHEN** an admin without access sends an invite, a follow, a Topic Post, a note, a setting or a finding's new state
- **THEN** each of them is refused and no row changes, because these routes ask for the right to view it before the
  right to edit it
