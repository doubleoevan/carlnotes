# Spec Delta

## ADDED Requirements

### Requirement: The address of an offer is no invite

An offer of a transfer SHALL use the address `/invite/<token>` with a token that starts with `transfer-`. The page SHALL
show the offer and change nothing until the person presses its button. The routes that accept invites SHALL refuse such
a token. Its head and share image SHALL name no repository, person or grade, and the page SHALL be no-index.

#### Scenario: A signed-in person opens the address

- **WHEN** the recipient opens it while signed in
- **THEN** nothing is accepted by opening it

#### Scenario: An invite with the same form

- **WHEN** a client sends the token of an offer to the route that accepts invites
- **THEN** the answer is that of an unknown invite

#### Scenario: A chat app previews the link

- **WHEN** a chat app reads the head and the image of the address
- **THEN** both say "Take over an Inspection on CarlNotes" and nothing about the repository

### Requirement: Nobody invites to an Inspection that they can't open

Making an invite for an Inspection, as a link or for a person, SHALL need the right to view it. The admin role alone
SHALL not give that right. A person without it SHALL get the answer of a missing Topic, and no invite SHALL be written.

#### Scenario: An admin without access

- **WHEN** an admin who has no role, follow or invite on a Security Inspection asks for an invite link to it
- **THEN** the answer is that of a missing Topic, and no invite exists

#### Scenario: An admin with access

- **WHEN** an admin who follows the Inspection asks for a link
- **THEN** the link is made as before

## MODIFIED Requirements

### Requirement: Provider compose buttons hand the invite to a webmail composer

The invite section SHALL offer a row of buttons that each create a token and open a webmail provider's own compose
window with the invitation prewritten: Gmail, Outlook / Hotmail, Yahoo Mail, Proton Mail, and the default mail client
through `mailto:`. Copy link SHALL remain reachable alongside them in every case.

The Outlook button SHALL be labelled Outlook / Hotmail, because Hotmail merged into Outlook.com and those addresses
remain in wide use, and SHALL include both the consumer and the work deeplink and pick between them instead of shipping
one. Proton SHALL fall back to the `mailto:` button if it has no working compose url.

The row SHALL be ordered by likelihood instead of alphabetically, leading with the provider the signed-in user's own
account email domain names. Their OAuth provider is not read: the session does not include it, and their address already
answers the same question for every provider in the row.

Every compose url SHALL be built by one map of builder functions instead of inline at each button, so a changed endpoint
is a one-line fix and a new provider is one entry.

#### Scenario: A compose button opens a prefilled composer

- **WHEN** a user activates the Gmail button in the invite section
- **THEN** a token is created and Gmail's compose window opens in one new tab with the invitation and the invite URL
  prewritten
- **AND** the page that the user came from stays open, and the new tab has no access to it

#### Scenario: The row leads with the user's own provider

- **WHEN** the invite section renders for a user whose account email is a Gmail address
- **THEN** the Gmail button is first in the row

#### Scenario: A new provider is one entry

- **WHEN** a provider is added to the compose-url map
- **THEN** its button appears in the row with no other change
