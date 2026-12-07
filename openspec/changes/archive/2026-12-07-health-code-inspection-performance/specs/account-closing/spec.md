# Spec Delta

## MODIFIED Requirements

### Requirement: Closing an account takes everything it owns

Closing SHALL cancel everything that can still spend money before anything is destroyed: the user's Stripe subscription
and their LiteLLM key. A failure canceling either SHALL abort the close and leave the account whole, because an abort is
recoverable while a key the deleted row was the only record of is not. A user on the free plan has no subscription row
and nothing to cancel.

Closing SHALL then delete each owned Topic through the Topic delete, so the stored objects and the featured position
behind it are released instead of merely orphaned. It SHALL record the keys of the stored objects behind everything the
user kept in Chat, including on Topics they do not own, and their uploaded avatar, in the transaction that deletes the
`users` row, and SHALL delete those objects through `deleteStoredObject` after the commit, so a delete that fails leaves
its key pending for the sweep and no object is left that no row and no pending row names.

Closing SHALL then delete the `users` row, and every table referencing it SHALL cascade, with three exceptions that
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
- **THEN** each Topic is deleted through the Topic delete, and its attachments and featured position are released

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
- **THEN** the Topic is deleted through the Topic delete, which deletes its Topic Repository, its Inspection Findings,
  their Inspection Finding Events, and the finding pass's checkpoint objects
- **AND** the `inspections` rows that the Topic delete kept for their cost are deleted with the `users` row they bill,
  so neither the closed account's month nor the admin console's weeks count them

#### Scenario: A close deletes no snapshot

- **GIVEN** an account that owns an inspection Topic whose Inspections stored two snapshots
- **WHEN** the account is closed
- **THEN** both snapshots stay in object storage, and the close records no snapshot key as pending
- **AND** each is left to the snapshot rules of the `repository-inspections` capability
