# account-closing Specification

## Purpose
TBD - created by archiving change account-closing-and-email-identity. Update Purpose after archive.

## Requirements

### Requirement: A user closes their own account

The account page SHALL offer a control that closes the signed-in user's own account, placed last on the page and styled as the destructive action it is. The control SHALL ask for confirmation before anything is destroyed, and the confirmation SHALL state that the Topics, Findings, Subscriptions, and Chat Turns go with it, that a paid plan is cancelled, and that it cannot be undone.

Closing SHALL require nothing beyond being signed in as the account in question.

On success the browser SHALL leave with a full navigation to the homepage, so no signed-in state survives in memory.

The mobile app's settings screen SHALL offer the same control with the same confirmation words, calling the same route,
and on success SHALL sign the app out and show the sign-in screen, so no signed-in state survives in the app.

#### Scenario: A user closes their own account

- **WHEN** a signed-in user confirms closing their account
- **THEN** the account is closed and the browser lands on the homepage signed out

#### Scenario: The confirmation can be declined

- **WHEN** a user opens the confirmation and declines it
- **THEN** nothing is closed and the account page is unchanged

#### Scenario: A signed-out caller is rejected

- **WHEN** the close route is called without a session
- **THEN** the response is 401 and no account is closed

#### Scenario: A user closes their own account from the app

- **WHEN** a user confirms closing their account on the app's settings screen
- **THEN** the account is closed through the same route, the app signs out, and the sign-in screen shows

### Requirement: An admin closes another account from the console

The admin console's users table SHALL offer a control that closes any listed account, requiring the `admin:deleteUser` capability. The control SHALL ask for confirmation first, naming the account and what closing it takes with it.

The console SHALL NOT offer the control on the signed-in admin's own row, and the route SHALL refuse a request whose target is the caller, since an admin closes their own account from the account page like anyone else.

#### Scenario: An admin closes someone else's account

- **WHEN** an admin confirms closing another user's account
- **THEN** the account is closed and the console reloads without that row

#### Scenario: A non-admin is rejected

- **WHEN** a signed-in user without `admin:deleteUser` calls the console's close route
- **THEN** the response is 403 and no account is closed

#### Scenario: An admin cannot close their own account from the console

- **WHEN** an admin calls the console's close route with their own user id
- **THEN** the response is 409 and the account is untouched

#### Scenario: Closing an account that is already gone

- **WHEN** the console's close route names a user id that does not exist
- **THEN** the response is 404

### Requirement: Closing an account takes everything it owns

Closing SHALL cancel everything that can still spend money before anything is destroyed: the user's Stripe subscription
and their LiteLLM key. A failure canceling either SHALL abort the close and leave the account whole, because an abort is
recoverable while a key the deleted row was the only record of is not. A user on the free plan has no subscription row
and nothing to cancel.

The account close's workflow SHALL then delete each owned Topic through the Topic delete, so the stored objects and the
featured position behind it are released instead of merely orphaned. It SHALL record the keys of the stored objects
behind everything the user kept in Chat, including on Topics they do not own, and their uploaded avatar, in the
transaction that deletes the `users` row, and SHALL delete those objects through `deleteStoredObject` after the commit,
so a delete that fails leaves its key pending for the sweep and no object is left that no row and no pending row names.

The workflow SHALL then delete the `users` row, and every table referencing it SHALL cascade, with three exceptions that
keep other people's records whole: room messages the user authored survive with the account reference cleared and the
name they were posted under still shown, because deleting or unnaming them would rewrite conversations other members
took part in, a Team the user led alone is settled first: handed to its longest-standing other member, or deleted if
it has no other member, and the inspection records the user acted on survive with the account reference cleared. Those
records are an Inspection the user started and an Inspection Finding Event the user caused, each on a Topic the user
does not own, and a Fix Prompt Model Recommendation the user last saved. Each row SHALL stay with `started_by_user_id`,
the event's user reference, or `updated_by_user_id` cleared, because the row belongs to another owner's Topic or to the
admin console.

The Topic delete keeps a deleted Topic's `inspections` rows with the Topic cleared, as the `domain-schema` capability
states, so their cost stays in the owner's month and in the admin console's weeks. Closing
SHALL delete those rows with the `users` row they bill, as it deletes the user's Scan and Podcast Episode rows. Closing
SHALL delete no snapshot. Topics that inspect one repository share its snapshots, and the `repository-inspections`
capability alone states when a snapshot is deleted.

The system SHALL record who closed the account as an analytics event, because the row that would otherwise say so is
gone.

#### Scenario: A paid account stops being billed

- **WHEN** an account holding an active Stripe subscription is closed
- **THEN** that subscription is cancelled outright before any row is deleted

#### Scenario: Billing that cannot be cancelled aborts the close

- **WHEN** cancelling the Stripe subscription throws
- **THEN** the close aborts and the account is still whole

#### Scenario: A key that cannot be retired aborts the close

- **WHEN** retiring the LiteLLM key throws
- **THEN** the close aborts with the key's row still naming it, so it can be retried

#### Scenario: Owned Topics and their stored objects go

- **WHEN** an account owning Topics is closed
- **THEN** the account close's workflow deletes each Topic through the Topic delete, and its attachments and featured
  position are released

#### Scenario: Nothing referencing the user survives

- **WHEN** an account is closed
- **THEN** its sessions, accounts, subscriptions, bookmarks, chat turns, and memberships are gone with it, while room
  messages it authored remain, showing the name they were posted under with the account reference cleared

#### Scenario: A sole leader's Teams are settled by the close

- **WHEN** an account that is some Team's only leader is closed
- **THEN** each such Team with other active members is handed to its longest-standing one, a Team with no other member
  is deleted, and the close goes through either way

#### Scenario: A close with the bucket unreachable loses no key

- **WHEN** an account is closed while the bucket cannot be reached
- **THEN** its avatar key and its chat attachment keys are pending before the `users` row is gone, and the sweep deletes
  the objects once the bucket answers

#### Scenario: A member's inspection records stay on another owner's Topic

- **GIVEN** a member of the owning Team of an inspection Topic that another user owns, who started an Inspection
  and dismissed an Inspection Finding on it
- **WHEN** the member's account is closed
- **THEN** the Inspection and the Inspection Finding Event remain, each with its reference to the member cleared, and
  the Topic's owner still reads them

#### Scenario: An admin's saved model recommendation stays

- **WHEN** the account of the admin who last saved a Fix Prompt Model Recommendation is closed
- **THEN** the row remains with `updated_by_user_id` cleared, and a Fix Prompt still shows its model line

#### Scenario: An owned inspection Topic goes with the account

- **WHEN** an account that owns an inspection Topic is closed
- **THEN** the Topic is deleted through the Topic delete, which deletes its Inspection Repository, its Inspection
  Findings, their Inspection Finding Events, and the finding pass's checkpoint objects
- **AND** the `inspections` rows that the Topic delete kept for their cost are deleted with the `users` row they bill,
  so neither the closed account's month nor the admin console's weeks count them

#### Scenario: A close deletes no snapshot

- **GIVEN** an account that owns an inspection Topic whose Inspections stored two snapshots
- **WHEN** the account is closed
- **THEN** both snapshots stay in object storage, and the close records no snapshot key as pending
- **AND** each is left to the snapshot rules of the `repository-inspections` capability

### Requirement: A closed account frees its address and its session at once

The system SHALL retain nothing that would keep a closed account's email address from being used again, so once the
account close's workflow has deleted the `users` row the same address SHALL be able to sign up afresh. The new account
is a new account: a new user id and a newly assigned Username, with nothing of the closed one restored.

The session cookie a closed account's browser still holds SHALL resolve to nobody on the very next request after the
close is accepted, with no cached window in which it still reads as signed in. The request SHALL delete the account's
sessions from Redis and from Postgres before it responds.

#### Scenario: The same address signs up again

- **WHEN** an account's close has finished and the same email address is used to sign up
- **THEN** the signup succeeds and creates a new account with a new user id

#### Scenario: The old session cookie is dead

- **WHEN** a request sends the session cookie of an account whose close was just accepted
- **THEN** the session resolves to nobody

### Requirement: A LiteLLM key created while an account is closing is deleted
A model call made for a user can create and store a LiteLLM key after the close has read the user's row. When closing deletes the `users` row, it SHALL delete from the proxy any key that the deleted row had and that the close had not already deleted. A failure to delete that key SHALL be reported and SHALL NOT fail the close, since the row is already gone.

A key that the proxy does not know SHALL count as already deleted, so a close that is tried again after the proxy deleted the key goes on. A monthly key replacement that finds the user's row gone SHALL delete the replacement key that the replacement created.

#### Scenario: A key created during the close is deleted
- **WHEN** an account with no LiteLLM key is being closed, and a model call creates and stores a key before the `users` row is deleted
- **THEN** the close deletes that key from the proxy after it deletes the row

#### Scenario: A key that cannot be deleted does not fail the close

- **WHEN** the proxy fails to delete a key that was created during the close
- **THEN** the failure is reported, and the close still finishes

#### Scenario: A close tried again after its key was deleted
- **WHEN** a close deleted the user's key from the proxy and then failed, and the close is tried again
- **THEN** the proxy's 404 for the key counts as deleted, and the close goes on

#### Scenario: A key replacement meets a closed account
- **WHEN** the monthly reset creates a replacement key for a user whose row is deleted before the key is stored
- **THEN** the replacement key is deleted from the proxy

#### Scenario: A key that the close already deleted is not deleted twice
- **WHEN** an account's key was deleted at the start of the close and no model call created another
- **THEN** the close sends the proxy no second delete

### Requirement: Closing an account deletes its Podcast Episodes' audio

Closing an account SHALL delete the audio of every Podcast Episode of every Topic that the account owns, through the
same path that deletes a Topic, which records every audio and chapter key as pending in the transaction that deletes the
Topic row and deletes the objects through `deleteStoredObject` after the commit. The user's Podcast Episode rows, listen
rows, and feed tokens SHALL be deleted with the user. Deleting one Topic on its own SHALL delete its Podcast Episodes'
audio the same way and keep the Podcast Episode rows with no Topic, so their cost stays in the owner's spend history.

#### Scenario: A closed account's audio is gone

- **GIVEN** a user who owns a Topic with published Podcast Episodes
- **WHEN** the account is closed
- **THEN** every one of those Podcast Episodes' audio objects is deleted, and no Podcast Episode, listen, or feed token
  row of the user remains

#### Scenario: A deleted Topic's audio is gone and its cost remains

- **WHEN** an owner deletes a Topic with published Podcast Episodes
- **THEN** the audio objects are deleted, the Podcast Episode rows remain with no Topic, and their feed and audio urls
  respond as missing

### Requirement: Closing an account revokes its Sign in with Apple tokens
Closing an account that signed in with Apple SHALL post each Apple refresh token that its `accounts` rows hold to
Apple's revoke endpoint, `https://appleid.apple.com/auth/revoke`, before the `users` row is deleted. The revoke SHALL
sign with the Apple provider's current client secret, and the revokes SHALL run at once, so a slow Apple holds the close
for one timeout at most. The close SHALL NOT send a stored access token, since a native client can store one unchecked.
Revoking spends no money, so a revoke that fails or times out SHALL be reported with Apple's reason and SHALL NOT abort
the close. While Apple is off, the close SHALL skip the revoke.

#### Scenario: A closed account's Apple tokens are revoked
- **WHEN** an account with an Apple `accounts` row is closed
- **THEN** its refresh token is posted to Apple's revoke endpoint with the Services ID and the current client secret,
  before the `users` row is deleted

#### Scenario: An Apple account without a refresh token sends nothing
- **WHEN** a closing account's Apple row holds no refresh token
- **THEN** the close sends no revoke for that row

#### Scenario: A failed revoke does not stop the close
- **WHEN** Apple rejects the revoke or does not answer in time
- **THEN** the failure is reported, and the account still closes

#### Scenario: No revoke while Apple is off
- **WHEN** an account is closed while the Apple provider is off
- **THEN** the close sends no revoke and reads no Apple tokens

### Requirement: A close responds once its workflow has started

Both close routes SHALL respond 202 with `{ "ok": true }` once the close has started, in a time that SHALL NOT grow with
the Topics the account owns. The request SHALL first mark the account as closing, then cancel what can spend money,
revoke its Sign in with Apple tokens, delete its RevenueCat customer, settle each team it leads alone, delete its
sessions and credentials, and start the workflow, whose id comes from the user id so a second close joins it.

#### Scenario: A close responds before its Topics are deleted

- **WHEN** a user closes an account that owns 100 Topics
- **THEN** the route responds 202 in the time it takes for an account that owns 4, and the workflow deletes the Topics

#### Scenario: A second close joins the first

- **WHEN** a close is requested for an account whose close is running
- **THEN** the route responds 202, and the request starts nothing if the first start is still running, or runs every
  step again and joins the first start's workflow, canceling no subscription twice

#### Scenario: A close that stops before its workflow starts clears the closing mark

- **WHEN** a cancel of the account's services fails, or the account close's workflow cannot be started
- **THEN** the close fails, and the closing mark is cleared, so the user can sign in and close the account again

### Requirement: One start of an account's close runs at a time

One start of an account's close SHALL run at a time. A close of an account already closing SHALL run every step again
without canceling or deleting anything twice, because an earlier start may have stopped partway, and SHALL keep the
closing mark if a step fails.

#### Scenario: A second close of a closing account keeps its mark

- **GIVEN** an account that an earlier start marked as closing
- **WHEN** a second close's subscription cancel fails
- **THEN** the close fails and the closing mark stays

### Requirement: A closing account starts no paid work

While an account is closing, the sweep SHALL start no scheduled Scan or Inspection of its Topics, and no LiteLLM key
SHALL be returned or created for it.

#### Scenario: A closing account starts no paid work

- **GIVEN** an account whose close is running
- **WHEN** the sweep runs, or a model call asks for the account's LiteLLM key
- **THEN** no scheduled Scan or Inspection of its Topics starts, and no key is returned or created

### Requirement: The close's workflow deletes the owned Topics four at a time

The workflow SHALL delete the owned Topics four at a time, one Topic after another, each group a retried activity that
heartbeats while it runs. A group SHALL clean up after each delete that committed and delete its stored objects before
the next group starts. Once the groups are done, the workflow SHALL purge the Topics' edge cache tags a hundred a step,
in purge requests of at most 30 tags, rebuild their Dashboards once, and then delete the `users` row.

#### Scenario: The groups run one after another

- **WHEN** an account that owns 102 Topics is closed
- **THEN** 26 groups run one after another with no two Topic deletes at once, two purge steps send the tags at most 30 a
  request, the Dashboards are rebuilt once, and the `users` row goes last

#### Scenario: A retried group continues the work of its earlier attempts

- **WHEN** a group's attempt fails after two of its deletes committed
- **THEN** those deletes' cleanups run and their stored objects are deleted, and the next attempt returns their edge
  cache tags and Dashboard subjects with its own

### Requirement: A failed close is reported and keeps the account

A group whose last attempt still fails SHALL stop the deletes of the Topics after it. The workflow SHALL still purge and
rebuild what the committed deletes left, report the one failure or every failure together, keep the `users` row, and
clear the closing mark, so the user can sign in and close the account again.

#### Scenario: A failed Topic delete stops the close and is reported

- **GIVEN** an account whose third owned Topic fails to delete on every attempt
- **WHEN** the account is closed
- **THEN** the first two Topics' cleanups run and their stored objects are deleted, the Topics after the third stay, the
  failure is reported, the `users` row stays, and the user can sign in again

### Requirement: A closing account cannot sign in

While an account is closing, no session SHALL be created for it, so its user cannot sign in until the close ends. A
sign-in that passed the check before the close marked the account SHALL delete its session once it is stored.

#### Scenario: A closing account cannot sign in

- **WHEN** the user of a closing account signs in
- **THEN** the sign-in is rejected and no session is created

#### Scenario: A sign-in that races the close keeps no session

- **GIVEN** a sign-in that found the account open
- **WHEN** the close marks the account and deletes its sessions before the sign-in stores its session
- **THEN** the stored session is deleted from Postgres and Redis

### Requirement: A closing account's credentials stop working at once

The close SHALL delete the account's sessions, AI Agent API keys, OAuth access and refresh tokens, and podcast feed
tokens in the request, after it marks the account closing. While the account is closing, an AI Agent API key and an
MCP bearer token of it SHALL be rejected, so a credential issued between the mark and the deletes works no more than
one issued before them.

#### Scenario: The close deletes the account's credentials

- **WHEN** a close is accepted
- **THEN** the account's sessions, AI Agent API keys, OAuth access and refresh tokens, and podcast feed tokens are
  deleted before the response

#### Scenario: A closing account's API key is rejected

- **WHEN** a send arrives with an AI Agent API key of a closing account
- **THEN** the key is rejected before the account's plan is read

#### Scenario: A closing account's MCP bearer token is rejected

- **WHEN** an MCP request arrives with a verified bearer token of a closing account
- **THEN** the request is served as a visitor's

### Requirement: A closing account's profile reads as missing

While an account is closing, its public profile, its profile page, and its Dashboards SHALL read as missing, and the
close SHALL clear their visitor copies and their edge responses in the request.

#### Scenario: A closing account's profile is missing

- **WHEN** anyone opens the profile of a closing account
- **THEN** the profile is not found

### Requirement: A closed account leaves the reports of other owners' Topics behind

Closing an account SHALL keep the Inspections and podcast episodes of Topics that belong to somebody else by then.
Before the user is deleted, those rows SHALL point at the owner of the Topic, and the runs SHALL count as paid by the
platform, so that no sum of that owner changes.

#### Scenario: The former owner closes their account

- **WHEN** a user who handed over an Inspection closes their account
- **THEN** the new owner still has every report, finding, episode and film, their month is unchanged, and no row names
  the closed user

#### Scenario: A teammate closes their account while their Inspection runs

- **GIVEN** a running Inspection that a teammate started and pays for
- **WHEN** the teammate closes their account
- **THEN** the Inspection goes on, the Topic's owner keeps its report, and the owner's month counts none of it
