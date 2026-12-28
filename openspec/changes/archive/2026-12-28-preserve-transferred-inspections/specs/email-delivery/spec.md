## MODIFIED Requirements

### Requirement: Three notices to an inspection Topic's owner share one template

Send owner-only inspection notices through the shared template. Explain transfers, removed access, archived or unavailable repositories, an unreadable archive, or a scheduled budget skip. For legacy oversized notices offer to inspect what fits. An eligible selection exceeding the size limit alone SHALL NOT trigger a pause notice.

#### Scenario: A move affects push scheduling

- **WHEN** a public move takes an On push Topic outside its installation
- **THEN** send one notice explaining Connect GitHub and the plan schedule, never a pause notice

#### Scenario: A known loss

- **WHEN** the owner removes access, makes the repository private or deletes it
- **THEN** name the confirmed reason without sharing private details. Mention both private and deleted only when GitHub returns a 404 without saying which happened.

#### Scenario: An archived repository's notice names the reason

- **GIVEN** an Inspection whose pin finds the repository archived
- **WHEN** the Inspection Repository is paused with the reason `archived` and the Inspection ends `failed`
- **THEN** the owner is sent a notice of the kind `inspection-notice` that says the repository was archived
- **AND** no inspection email is sent for that Inspection

#### Scenario: The sweep's commit read sends the same notice

- **WHEN** the sweep's once-a-day commit read gets a not found for the repository, which is private or was deleted
- **THEN** the Inspection Repository is paused with the reason `unavailable`, and the owner's notice says that the
  repository "is private or was deleted"
- **AND** no Inspection row is written

#### Scenario: Picked modules over the limit ask the owner to pick again

- **WHEN** a legacy notice for an earlier oversized pause is retried
- **THEN** offer to inspect what fits and present a new workspace pick as optional

#### Scenario: A workspace grows

- **WHEN** a later commit takes the requested selection past the size limit
- **THEN** send the normal report with coverage and no pause notice

#### Scenario: A size-related notice

- **WHEN** a genuine archive pause or an existing oversized notice needs explanation
- **THEN** describe the read limitation and offer to check again and inspect what fits

#### Scenario: A skipped scheduled Inspection's notice says why

- **GIVEN** a scheduled inspection Topic whose default branch has a new commit, and whose owner's remaining monthly
  budget, less their open reservations, is below the Topic's inspection estimate
- **WHEN** the sweep starts no Inspection for it
- **THEN** the owner is sent a notice that says the scheduled Inspection was skipped because the monthly budget could
  not pay for it

#### Scenario: An unchanged commit sends no budget notice

- **GIVEN** a scheduled inspection Topic whose default branch commit equals its last complete Inspection's, with
  unchanged module paths, and whose owner's remaining monthly budget is below the Topic's inspection estimate
- **WHEN** the sweep checks it
- **THEN** the sweep reads the commit before it asks the budget gate, starts nothing, and sends no notice

#### Scenario: A subscriber gets no notice

- **GIVEN** an inspection Topic with a subscriber whose email is on and a Team that holds it
- **WHEN** any of the three notices is sent
- **THEN** the owner alone gets it

### Requirement: An inspection notice names the repository, links the Topic's page, and has no unsubscribe link

Each inspection notice SHALL name a public repository or use a generic label for private code and link the Topic's page. It SHALL have no unsubscribe link and no
`List-Unsubscribe` header. It SHALL be sent to the owner whether the owner's Subscription has the Topic's email on or
off, because it reports that the Topic's inspections have changed, stopped or were skipped.

#### Scenario: A notice names the repository and links the Topic's page

- **WHEN** the owner reads a public repository notice
- **THEN** it names the repository as `owner/name`, and its one link opens the inspection Topic's page

#### Scenario: A notice has no unsubscribe link

- **WHEN** the owner reads a notice and a mail provider reads its headers
- **THEN** neither finds an unsubscribe link or a `List-Unsubscribe` header

#### Scenario: An owner with the Topic's email off still gets a notice

- **GIVEN** an owner who unsubscribed from the Topic through an inspection email's unsubscribe link
- **WHEN** the Inspection Repository is paused with the reason `unavailable`
- **THEN** the owner is sent the notice
