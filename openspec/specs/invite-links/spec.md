# invite-links Specification

## Purpose
TBD - created by archiving change add-invite-links. Update Purpose after archive.

## Requirements

### Requirement: An invite is a token, and a link is how it travels

An invite SHALL have a token, and the token SHALL be acceptable at an absolute `/invite/:token` url. An email invite SHALL name one address and carry a single use, and a link invite SHALL name no address and carry a limited number of uses. Every token is deliberately a bearer credential, the email invite's included: any signed-in holder SHALL be able to accept it, bounded by its use limit, with acceptance never checking the accepter's address — the recipient-only path is accepting from the invitations list. Both SHALL grant the same access to the same Topic.

Creating one SHALL be available only to a user authorized to invite to the Topic, and every token SHALL record who created it, except for the invites that existed before tokens did.

#### Scenario: A link invite is created with no address

- **WHEN** an owner creates an invite link for their Topic
- **THEN** a token is created with no email, a limited number of uses, and an expiry, and the invite URL for it is handed back

#### Scenario: An email invite is a one-use token

- **WHEN** an owner invites an address by typing it
- **THEN** the invite row has that address and a single use, and the invitation email links to that token's invite URL

#### Scenario: Only an authorized user may create

- **WHEN** a user who may not invite to a Topic asks to create a token for it
- **THEN** the api rejects it and no token is created

### Requirement: The join route accepts a token and subscribes the accepter

`GET /invite/:token` SHALL resolve the token and, for a signed-in visitor holding a valid one, create an active subscription to the Topic and land them on it. Acceptance SHALL increment the token's use count. The mobile app SHALL open the same path natively, on the web's page or on the `carlnotes://` scheme, accept the token once, show "Carl is checking your invitation…" while it runs, offer a retry when the request fails, say which way a rejected token failed in the web's words, and open the joined Topic or Team in place of the invitation.

Accepting a valid token for a Topic the visitor already actively subscribes to SHALL answer joined before the limit is consulted: no use is spent, no second subscription is created, and it is never reported as a failure.

What the new subscriber may then see SHALL follow the rule already in force for invite Topics: a subscriber sees Findings from Scans that ran after their subscription became active, and the same next-scheduled-scan disclaimer applies at the moment they join.

#### Scenario: A valid token subscribes the visitor

- **WHEN** a signed-in visitor opens an invite URL for a valid token
- **THEN** an active subscription to the Topic is created, the use count increases by one, and they land on the Topic

#### Scenario: Accepting twice subscribes once

- **WHEN** a visitor who is already subscribed opens the invite URL again
- **THEN** they are answered joined before the limit is consulted, no use is spent, and no second subscription is created

#### Scenario: A new subscriber sees Findings from later Scans

- **WHEN** a visitor accepts a token and opens the Topic
- **THEN** they see Findings from Scans that ran after their subscription became active, with the next-scheduled-scan disclaimer

#### Scenario: The app accepts a token

- **WHEN** a signed-in user opens `carlnotes://invite/<token>` for a valid Topic invitation
- **THEN** the app shows "Carl is checking your invitation…", the subscription is created, and the Topic screen replaces
  the invitation

#### Scenario: The app says which way a token failed

- **WHEN** a signed-in user opens an expired, exhausted, or unknown token in the app
- **THEN** the screen reads "That invitation went cold.", "That invitation is all poured out.", or "Carl doesn't know
  that invitation.", with the web's follow-up line, and a full team reads "That team is full to the brim."

#### Scenario: The app's request fails

- **WHEN** the acceptance request throws in the app
- **THEN** the screen reads "Carl couldn't check your invitation." with a retry, and the token is not reported as
  rejected

### Requirement: A signed-out visitor is carried through sign-in and back

A signed-out visitor opening an invite URL SHALL be sent to sign in and returned to the same invite URL afterwards, with the join intent preserved across the round trip. On the web it SHALL be sent in the `next` search parameter the sign-in page already reads, instead of by a mechanism of its own. In the mobile app it SHALL be kept as the app's pending destination, the one the app already uses to return a visitor after sign-in, and consumed when the session arrives.

The sign-in step SHALL render the app's shared session layout, so that its embedded-webview handling applies. An invite link is opened inside a mail client or a chat application more often than not, and Google's OAuth rejects an embedded webview, so a sign-in surface without that handling would put a dead provider button at the end of the funnel.

#### Scenario: Sign-in returns to the invite URL

- **GIVEN** a signed-out visitor opening an invite URL
- **WHEN** they finish signing in or signing up
- **THEN** they return to the same invite URL and the token is accepted

#### Scenario: The sign-in step is the shared session layout

- **WHEN** the join route asks a visitor to sign in
- **THEN** it renders the shared session layout, so an embedded webview leads with email sign-in instead of a provider button that cannot work

#### Scenario: The app carries a visitor through sign-in

- **GIVEN** a visitor opening `carlnotes://invite/<token>` in the app
- **WHEN** they sign in with any provider or sign up by email
- **THEN** the invitation screen opens again and the token is accepted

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

### Requirement: A compose button never names an invitee

The handoff to a composer is one way. The app SHALL NOT receive the chosen recipients, their addresses, or confirmation that anything was sent, and a compose button SHALL NOT add anyone to the Topic's invitee list.

The invite section SHALL make the difference clear: naming an address is an allowlist, where the owner knows who was invited, and a compose button hands out a bearer token, where whoever holds the link may join and the owner sees a use count. The UI SHALL NOT imply that opening a composer added anyone.

The app SHALL NOT attempt to recover recipients by any means, including a bcc to a CarlNotes address harvested through inbound email.

#### Scenario: Opening a composer adds no invitee

- **WHEN** a user opens a provider's composer from the invite section and sends the invitation
- **THEN** the Topic's invitee list is unchanged and no address is recorded

#### Scenario: A link invite shows a count, not a name

- **WHEN** an owner views the invites for a Topic
- **THEN** a link invite is shown by the uses it has left, while an email invite is shown by the address it named

### Requirement: An invite URL previews as what it opens

`GET /invite/:token` SHALL serve the preview image of the Team or Topic the token opens, titled as an invitation naming it, so an invitation pasted into a message reads as one instead of as a page.

The title SHALL name the act the token grants, which differs by target: a Team invitation reads "Join {team} on CarlNotes" and a Topic invitation reads "Follow {topic} on CarlNotes", since accepting a Topic invitation subscribes the reader and the app's copy calls that following.

Its `og:url` SHALL be the invite URL, so a platform that rewrites a shared link to it hands the reader the invitation and not the page. The URL SHALL be marked no-index, since a token is a credential and belongs in no search result.

Serving the preview SHALL NOT accept the invitation, spend a use, or require a session. Acceptance remains a signed-in POST behind the bot check, so a link previewed by a messaging client or a crawler consumes nothing.

A token that is unknown, expired, or exhausted SHALL fall through to the site's own tags, so a link nobody can act on advertises no Team or Topic.

An invitation SHALL show only a card the origin already serves to anyone holding its id. A Topic's card is served for any visibility, so a Topic invitation always previews. A Team's card is served only for a public Team, so an invitation to a private Team falls through to the site's own tags instead of showing a card its image route would refuse to render.

#### Scenario: An invitation previews as its team

- **WHEN** a message client fetches an invite URL for a live token opening a public team
- **THEN** the response carries that team's preview image, titled "Join {team} on CarlNotes"

#### Scenario: A private team's invitation shows the site's own tags

- **WHEN** a message client fetches an invite URL for a live token opening a non-public team
- **THEN** the response carries the site's own tags and names no Team

#### Scenario: An invitation is never indexed, and never rewritten to its page

- **WHEN** an invite URL is fetched
- **THEN** the response is marked no-index and its `og:url` is the invite URL

#### Scenario: An invitation previews as its topic

- **WHEN** a message client fetches an invite URL for a live topic token
- **THEN** the response carries that topic's preview card, titled "Follow {topic} on CarlNotes"

#### Scenario: Unfurling spends nothing

- **WHEN** an invite URL is fetched without a session
- **THEN** no use is spent, no membership or subscription is written, and the token stays acceptable

#### Scenario: A dead token advertises nothing

- **WHEN** an invite URL is fetched for an expired, exhausted, or unknown token
- **THEN** the response carries the site's own tags and names no Team or Topic

### Requirement: Tokens are guarded at the account, not the acceptance

Every token SHALL have an expiry and a use limit read from the creator's plan at creation. Creating
SHALL be limited per account per day, and creating again while the caller already has a live link for
the target SHALL return that link instead of writing another, spending nothing. Reuse is scoped to
the caller's own links: a leader's team link auto-joins while a member's is a join request, so handing
one member another creator's token would change what the link admits.

The acceptance route SHALL require a session and nothing more. The bot gate lives at account
creation — password signup runs the bot check and OAuth accounts pass their provider's — so a
second check at acceptance defends nothing the session requirement does not, while blocking real
people whose browsers cannot complete a challenge.

#### Scenario: Accepting needs only a session

- **WHEN** a signed-in user posts an acceptance for a live token
- **THEN** it is accepted with no bot challenge, and a session-less post is rejected

#### Scenario: Creating twice hands back the same link

- **WHEN** an owner creates a link for a topic they already hold a live one for
- **THEN** their live link is returned, no row is written, and no daily-quota slot is spent

### Requirement: Containment applies where it contains anything

A link SHALL be rejected past its expiry or use limit only while it opens something the holder could
not reach anyway. A link whose Topic is currently public SHALL be accepted past both — the Follow
button on the public page already grants the same subscription — and its preview SHALL stay live.
The gate reads the Topic's visibility at acceptance, so a Topic made private is contained again from
that moment.

#### Scenario: A stale link to a public topic still works

- **WHEN** a signed-in user accepts an expired or exhausted link to a public Topic
- **THEN** they are subscribed as the Follow button would have

#### Scenario: A leaked private link is still contained

- **WHEN** a token opening a private Topic is past its use limit
- **THEN** it is rejected, and the page says to ask the inviter for a fresh link

### Requirement: A rejected team link becomes a join request

An expired or exhausted team token SHALL downgrade to a join request instead of a rejection: the
accepter appears as a not-yet-active member a leader can activate, and the page tells them a leader will
let them in. A team at its member limit SHALL be named as
full — its own acceptance status with its own copy — never reported as a used-up link.

#### Scenario: Person 26 becomes a join request

- **WHEN** someone accepts a team link past its use limit
- **THEN** a not-yet-active membership row is written and the page says a leader will let them in

#### Scenario: A full team is named as full

- **WHEN** an acceptance is rejected because the team is at its member limit
- **THEN** the page tells them the team is full, not that the link ran out

### Requirement: A rejected token says which way it failed, in Carl's voice

An expired or exhausted token SHALL be rejected with a rendered message in Carl's voice instead of a raw error, and the two SHALL be distinguishable enough that the person holding the link knows whether asking for a new one would help. No rejection SHALL create a subscription.

#### Scenario: An expired token is rejected

- **WHEN** a visitor opens an invite URL for a token past its expiry
- **THEN** they are told the link has expired, and no subscription is created

#### Scenario: An exhausted token is rejected

- **WHEN** a visitor opens an invite URL for a token whose uses are spent
- **THEN** they are told the link has been used up, and no subscription is created

### Requirement: A Topic save invites a limited number of addresses

A Topic save SHALL name at most 1,000 invited addresses, and one with more SHALL get a 400 that saves nothing.

#### Scenario: Too many addresses

- **WHEN** a Topic save names 1,001 invited addresses
- **THEN** the response is a 400, and the Topic and its invites stay as they were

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
