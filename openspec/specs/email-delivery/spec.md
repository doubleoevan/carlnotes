# email-delivery Specification

## Purpose
TBD - created by archiving change email-delivery-reliability. Update Purpose after archive.

## Requirements

### Requirement: Every provider call takes a slot from a limit shared in Redis

Every call to Resend, from the api's senders and from the worker's scan emails, SHALL first take a slot from a limit
kept in Redis. An account email, which is a verification, a password reset, a change of address, or an invitation,
SHALL take its slot from a limit of its own, so it never waits behind a bulk send. Every other call SHALL take its
slot from the shared limit, which allows one call in any 200 milliseconds across every api and worker process
together, so calls leave evenly spaced at five a second, half of Resend's limit of ten requests a second per team. A
call that finds no slot SHALL wait for the next one instead of going out, with a little jitter on each wait so callers
that woke together do not ask in lockstep, and SHALL go out without a slot once its wait would pass ten seconds, so a
backlog never holds a send for good; Resend's own limit rejects that overflow with a 429, which a scan email and an
account email retry and any other send reports to Sentry. If Redis cannot be reached, the call SHALL go out without a
slot, as the app's other limits in Redis allow a request, and the api and the worker SHALL each report the outage to
Sentry through their once-a-minute Redis-down warning.

#### Scenario: Every process counts against the same limit

- **GIVEN** Redis is reachable and two api processes and two worker processes send emails that are not account emails
  at once
- **WHEN** their calls are counted over any one second
- **THEN** no more than five calls leave across all four processes, and no two within 200 milliseconds of each other

#### Scenario: A burst of api mail waits its turn

- **WHEN** the api sends the verification mail for twenty signups at once while Redis is reachable
- **THEN** the mail leaves evenly spaced under the account emails' limit, and none draws a 429

#### Scenario: A digest for a large Topic spreads its batches

- **GIVEN** a scheduled Scan whose Topic has 350 email subscribers
- **WHEN** its digest is sent
- **THEN** it makes four batch calls, each from its own activity and each taking its own slot

#### Scenario: Waiting calls never leave together

- **WHEN** twenty calls from two processes are waiting for slots of the shared limit at once
- **THEN** they leave one at a time, 200 milliseconds apart, and never in a burst

#### Scenario: A wait past the deadline goes out

- **WHEN** a call would have to wait more than ten seconds for a slot
- **THEN** it goes out without one

#### Scenario: Redis is unreachable

- **WHEN** a send runs while Redis cannot be reached
- **THEN** the email goes out without a slot, and within a minute Sentry receives the sending process's Redis-down
  warning

#### Scenario: An account email does not wait behind a bulk send

- **GIVEN** a notifications email loop whose calls are waiting for the shared limit's slots
- **WHEN** a visitor signs up with a password
- **THEN** the verification email takes its slot from the account emails' limit and leaves without waiting for the
  loop

### Requirement: A send that cannot go out is reported

A send that cannot go out SHALL be reported to Sentry, not only logged. A missing `RESEND_API_KEY` or `RESEND_FROM_EMAIL` SHALL be reported by every send path, with the email kind. An address dropped as unsendable SHALL be reported with the email kind and the number dropped. A report SHALL NOT include an email address.

#### Scenario: Missing configuration is reported

- **WHEN** a send runs with `RESEND_API_KEY` or `RESEND_FROM_EMAIL` unset
- **THEN** nothing is sent, and Sentry receives a report naming the email kind

#### Scenario: A dropped address is reported without the address

- **WHEN** a batch drops two recipients whose addresses Resend would reject
- **THEN** the rest of the batch is sent, and Sentry receives a report with the email kind and a count of two, and no address

### Requirement: An account email is retried under a stable key

A verification, password reset, change-of-address, or invitation email SHALL be sent through the retrying call under
an idempotency key that stays the same across its tries. A call that fails in a way another try can help, a rate limit
that is not a spent quota, a 5xx, or a network failure, SHALL be tried again in the background, a rate limit after the
wait Resend names. A send that fails every try SHALL be reported by its kind.

#### Scenario: A rate limited verification email is sent again

- **WHEN** Resend responds to a verification email's call with a 429 and a retry wait
- **THEN** the call is made again after that wait under the same idempotency key, and the user gets one email

#### Scenario: A retry sends no second copy

- **GIVEN** a password reset email whose first call reached Resend and whose response was lost
- **WHEN** the call is tried again under the same idempotency key
- **THEN** Resend returns its first result, and the user gets one email

#### Scenario: A spent quota is not retried

- **WHEN** Resend rejects an invitation email for a spent daily quota
- **THEN** the send is not tried again, and Sentry receives a report naming the email kind

#### Scenario: A retry never holds the request

- **WHEN** a signup's verification email is waiting to be tried again
- **THEN** the signup has already responded

### Requirement: An Inspection sends its email once, after its podcast episode publishes

An Inspection is `succeeded` once its podcast episode publishes, and the worker SHALL then send the inspection email,
of the email kind `inspection`, whatever the Inspection's trigger, without waiting for the topic video. An Inspection
that fails before its podcast episode publishes and a scheduled start that is skipped SHALL send none. Each provider
call SHALL go through `sendIdempotentEmailCall` under a delivery id made from the Inspection, so a retry sends no
recipient a second copy.

#### Scenario: A succeeded Inspection sends its email

- **GIVEN** an Inspection that is `succeeded` because its podcast episode has published
- **WHEN** the Inspection's email step starts
- **THEN** each recipient is sent one email of the kind `inspection`, and the page it links already plays the podcast
  episode

#### Scenario: The email does not wait for the topic video

- **GIVEN** an Inspection whose podcast episode has published and whose topic video is still rendering
- **WHEN** the Inspection's email step starts
- **THEN** the inspection email is sent while the Inspection's stage reads `rendering`, before it reads `done`

#### Scenario: Every trigger sends the email

- **GIVEN** three Inspections of one Topic with the triggers `creation`, `manual`, and `scheduled`
- **WHEN** each one's podcast episode publishes
- **THEN** each sends the inspection email, to recipients picked by the same rule

#### Scenario: A retry sends no second copy

- **GIVEN** an inspection email whose first call reached Resend and whose response was lost
- **WHEN** the call is made again for the same Inspection
- **THEN** Resend returns its first result, and each recipient has one email

#### Scenario: An Inspection that ends with no topic video has sent its email

- **GIVEN** an Inspection whose podcast episode published, and an admin's topic video pause that turned on meanwhile
- **WHEN** the Inspection's stage reads `done` with its podcast episode and no topic video
- **THEN** its inspection email was sent once, after the podcast episode published

#### Scenario: A topic video that fails for good changes nothing about the email

- **GIVEN** a `succeeded` Inspection whose inspection email was sent after its podcast episode published
- **WHEN** its topic video's render fails for good
- **THEN** the Inspection stays `succeeded`, and no second inspection email and no notice is sent

#### Scenario: A failed Inspection sends no email

- **WHEN** an Inspection fails before its podcast episode publishes
- **THEN** no inspection email is sent

#### Scenario: An Inspection that fails after its findings were written sends no email

- **GIVEN** an Inspection that waited a day at its recording stage for an admin's recording pause
- **WHEN** it fails with the reason `recordingPaused`, its Inspection Findings already written
- **THEN** no inspection email is sent

#### Scenario: A skipped scheduled start sends no email

- **GIVEN** a scheduled inspection Topic whose default branch commit equals its last succeeded Inspection's commit,
  with unchanged module paths
- **WHEN** the sweep checks it and starts nothing
- **THEN** no Inspection row is written and no email is sent

### Requirement: The inspection email is an activity of the Inspection's workflow

The Inspection's workflow SHALL send the inspection email, built from the template `inspection-email.tsx`, in its own
activity, `sendInspectionEmail`, after the workflow that records its podcast episode has published it. An Inspection
SHALL start no `sendScanEmailWorkflow`, and that workflow SHALL NOT change.

#### Scenario: An Inspection starts no Scan email workflow

- **WHEN** an Inspection's podcast episode publishes
- **THEN** the Inspection's workflow sends the inspection email itself, from `inspection-email.tsx`, and no
  `sendScanEmailWorkflow` is started

#### Scenario: A Scan's email is sent as before

- **WHEN** a scheduled Scan of a Topic that is not an inspection Topic succeeds with new Findings
- **THEN** its email is sent by `sendScanEmailWorkflow` as before this change

### Requirement: An Inspection Finding's text in the inspection email is never a link

A listed Inspection Finding's text is written by a model from the repository. The inspection email SHALL show it
escaped, with every url in it written so that no mail client turns it into a link, and SHALL render no markup from
it.

#### Scenario: A url in a finding's text is not a link

- **GIVEN** a listed Inspection Finding from a public repository whose mechanism holds a url
- **WHEN** the inspection email is built
- **THEN** the email shows the url as text that no mail client links

#### Scenario: Markup in a finding's text shows as text

- **GIVEN** a listed Inspection Finding from a public repository whose mechanism holds an html tag
- **WHEN** the inspection email is built
- **THEN** the email shows the tag's characters and renders no element from them

#### Scenario: A restricted title contains a URL

- **WHEN** a private repository's Inspection Finding title contains a URL or markup
- **THEN** show escaped text with automatic links suppressed and keep the inspection Topic link separate

### Requirement: The inspection email goes to each subscriber with the Topic's email on, the owner among them

The recipients SHALL be each subscriber whose Subscription to the Topic is active with its email on and who can still
read the Topic. The Subscription's frequency SHALL NOT be matched, because an inspection Topic's frequency is never
read. The Topic's owner SHALL be a recipient through their own Subscription and by nothing else. A Team's member SHALL
be a recipient only after turning the Topic's email on, because a Team join writes the Subscription muted.

#### Scenario: A subscriber with the Topic's email on is a recipient

- **GIVEN** a public inspection Topic whose owner has the Topic's email on, and a subscriber whose Subscription is
  active with its email on
- **WHEN** an Inspection's email is sent
- **THEN** the owner and that subscriber each get it

#### Scenario: A Subscription's frequency is not matched

- **GIVEN** two subscribers of an inspection Topic whose Subscriptions are active with the email on, one with the
  frequency `daily` and one with `weekly`
- **WHEN** an Inspection's email is sent
- **THEN** both get it, whatever the Topic's own `frequency` column holds

#### Scenario: An owner with the Topic's email off is not a recipient

- **GIVEN** an inspection Topic whose owner's Subscription has the Topic's email off, and a subscriber with it on
- **WHEN** an Inspection's email is sent
- **THEN** the subscriber gets it, and the owner gets none

#### Scenario: A muted Team member is not a recipient

- **GIVEN** a member of a Team that holds the Topic, whose Subscription was written muted at the join
- **WHEN** an Inspection's email is sent
- **THEN** the member gets none and gets the next one after turning the Topic's email on

#### Scenario: A subscriber who can no longer read the Topic is not a recipient

- **GIVEN** a subscriber with the Topic's email on and no role on the Topic, which was public at the subscription
- **WHEN** the owner sets the Topic to private and an Inspection's email is then sent
- **THEN** that subscriber gets none

#### Scenario: A Topic with no recipient sends nothing

- **GIVEN** an inspection Topic whose owner and subscribers all have the Topic's email off
- **WHEN** an Inspection's podcast episode publishes
- **THEN** no provider call is made

### Requirement: The inspection email is sent in batches of up to one hundred recipients

The inspection email SHALL be sent in batches of up to one hundred recipients a provider call, each copy with its own
recipient's unsubscribe link.

#### Scenario: A large Topic's email goes out in batches

- **GIVEN** an inspection Topic with 250 recipients
- **WHEN** an Inspection's email is sent
- **THEN** it makes three provider calls, each taking its own slot from the shared limit

### Requirement: Each inspection email has a working unsubscribe link

Each copy of the inspection email SHALL include its recipient's signed unsubscribe link and the `List-Unsubscribe` and
`List-Unsubscribe-Post` headers, the same link a topic scan email has for that Topic and recipient. An unsubscribe
SHALL deactivate that recipient's Subscription to the Topic, so that recipient, the owner included, gets no later
inspection email for it.

#### Scenario: A recipient unsubscribes

- **GIVEN** a subscriber who pressed the unsubscribe button from an inspection email
- **WHEN** the Topic's next Inspection sends its email
- **THEN** that subscriber gets none

#### Scenario: An owner who unsubscribes gets no later inspection email

- **GIVEN** a Topic's owner who pressed the unsubscribe button from an inspection email
- **WHEN** the Topic's next Inspection sends its email
- **THEN** the owner gets none, and the subscribers with the Topic's email on still get theirs

#### Scenario: A mail provider offers one-click unsubscribe

- **WHEN** a mail provider reads an inspection email's headers
- **THEN** it finds `List-Unsubscribe` with the recipient's link and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`

### Requirement: Three notices to an inspection Topic's owner share one template

Three notices SHALL be sent from one template, `inspection-notice-email.tsx`, under the email kind
`inspection-notice`, to the Topic's owner alone. The first tells of a pause as `archived`, or as `unavailable` with the
copy "is private or was deleted". The second tells of an `oversized` pause and asks the owner to pick workspaces, the
email's word for modules. The third says that a scheduled Inspection was skipped for the owner's monthly budget.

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

- **GIVEN** picked module paths that a later commit grew past the inspection size limit
- **WHEN** the Inspection Repository is paused with the reason `oversized`
- **THEN** the owner is sent a notice that says "The workspaces picked in acme/shop are now 41.2 MB, over the 40.0 MB
  size limit." and asks the owner to pick workspaces that fit

#### Scenario: A skipped scheduled Inspection's notice says why

- **GIVEN** a scheduled inspection Topic whose default branch has a new commit, and whose owner's remaining monthly
  budget, less their open reservations, is below the Topic's inspection estimate
- **WHEN** the sweep starts no Inspection for it
- **THEN** the owner is sent a notice that says the scheduled Inspection was skipped because the monthly budget could
  not pay for it

#### Scenario: An unchanged commit sends no budget notice

- **GIVEN** a scheduled inspection Topic whose default branch commit equals its last succeeded Inspection's, with
  unchanged module paths, and whose owner's remaining monthly budget is below the Topic's inspection estimate
- **WHEN** the sweep checks it
- **THEN** the sweep reads the commit before it asks the budget gate, starts nothing, and sends no notice

#### Scenario: A subscriber gets no notice

- **GIVEN** an inspection Topic with a subscriber whose email is on and a Team that holds it
- **WHEN** any of the three notices is sent
- **THEN** the owner alone gets it

### Requirement: An inspection notice names the repository, links the Topic's page, and has no unsubscribe link

Each inspection notice SHALL name the repository and link the Topic's page. It SHALL have no unsubscribe link and no
`List-Unsubscribe` header. It SHALL be sent to the owner whether the owner's Subscription has the Topic's email on or
off, because it reports that the Topic's inspections have stopped or were skipped.

#### Scenario: A notice names the repository and links the Topic's page

- **WHEN** the owner reads any of the three notices
- **THEN** it names the repository as `owner/name`, and its one link opens the inspection Topic's page

#### Scenario: A notice has no unsubscribe link

- **WHEN** the owner reads a notice and a mail provider reads its headers
- **THEN** neither finds an unsubscribe link or a `List-Unsubscribe` header

#### Scenario: An owner with the Topic's email off still gets a notice

- **GIVEN** an owner who unsubscribed from the Topic through an inspection email's unsubscribe link
- **WHEN** the Inspection Repository is paused with the reason `unavailable`
- **THEN** the owner is sent the notice

### Requirement: Each inspection notice is sent once for what it reports

A pause SHALL send one notice when the Inspection Repository's `paused_at` is set, and none while it stays paused. The
budget notice SHALL be sent at most once for an inspection Topic in a UTC month, however many sweeps find that its
scheduled Inspection cannot start, and `topic_repositories.budget_notice_sent_at` SHALL record that notice's month. A
manual Inspection that is refused SHALL send no notice.

#### Scenario: A paused Inspection Repository sends one notice

- **GIVEN** an Inspection Repository paused with the reason `unavailable`, whose owner was sent the notice
- **WHEN** later sweeps find it still paused
- **THEN** no further notice is sent

#### Scenario: A pause that is set again sends its own notice

- **GIVEN** an Inspection Repository whose `archived` pause an editor's "Check again" cleared
- **WHEN** a later commit read finds the repository archived again and sets `paused_at`
- **THEN** the owner is sent one notice for the new pause

#### Scenario: A skipped scheduled Inspection sends one notice a month

- **GIVEN** a scheduled inspection Topic whose default branch has a new commit, and whose owner's remaining monthly
  budget is below the Topic's inspection estimate
- **WHEN** the sweep cannot start its scheduled Inspection on five days of one UTC month
- **THEN** the owner is sent one notice that month, on the first of those days, and `budget_notice_sent_at` holds that
  month

#### Scenario: The next month's skip sends its own notice

- **GIVEN** an owner who was sent the budget notice in one UTC month
- **WHEN** the scheduled Inspection is skipped for budget again in the next UTC month
- **THEN** the owner is sent one notice for that month

#### Scenario: A refused manual Inspection sends no notice

- **GIVEN** an owner with 5350 cents left of a 25000 cent monthly budget, the month's scheduled Inspection done, and
  a Topic whose inspection estimate is 5400 cents
- **WHEN** an editor's manual start passes the `manualInspections` cutoff and is refused with a 402 as 50 cents short
- **THEN** no notice is sent

### Requirement: Every inspection email kind takes its slot from the shared limit

Each provider call of the email kinds `inspection` and `inspection-notice` SHALL take its slot from the shared limit, as
every call that is not an account email does, and never from the account emails' limit.

#### Scenario: An inspection email waits behind the shared limit

- **GIVEN** a notifications email loop whose calls are waiting for the shared limit's slots
- **WHEN** an Inspection's email step starts
- **THEN** its provider call takes the next slot of the shared limit, and no slot of the account emails' limit

#### Scenario: An inspection notice takes a slot of the shared limit

- **WHEN** an Inspection Repository is paused and its notice is sent
- **THEN** the notice's provider call takes a slot of the shared limit, and no slot of the account emails' limit

### Requirement: Each inspection email's subject names the feature and the repository

For public repositories, the inspection email subject SHALL keep its current Health Code heading with the inspection
kind, capitalized repository name and applicable counts. For other repositories the report subject SHALL say
"Health Code Inspection" without repository or Topic details. Each separate inspection notice SHALL still name
"Health Code Inspection" and the repository as `owner/name`.

#### Scenario: The inspection email's subject

- **WHEN** the inspection email for the public repository `acme/shop` is built
- **THEN** its subject starts with the Health Code heading for its kind and names Shop

#### Scenario: A notice's subject

- **WHEN** the notice of an `unavailable` pause of `acme/shop` is built
- **THEN** its subject holds "Health Code Inspection" and `acme/shop`

#### Scenario: A private repository's report

- **WHEN** a private repository's inspection email is prepared
- **THEN** neither the subject nor preview includes the repository name, Topic name or any commit details

### Requirement: The inspection email is laid out like the topic scan email

Every inspection email SHALL link the Topic and show the published Podcast Episode's cover, title and episode
page link. It SHALL link no audio or video file. Only public repository reports SHALL include the episode description
when present, repository heading, counts and "Carl's notes" with GitHub repository and pinned commit links.
Other reports SHALL omit that material and use a generic Topic link label.

#### Scenario: The heading names the inspection kind and the repository

- **GIVEN** a Performance Inspection of the public repository `doubleoevan/carlnotes`
- **WHEN** its email is built
- **THEN** its heading reads "Health Code Performance Inspection of Carlnotes", and its subject starts with the same
  words

#### Scenario: A later Inspection gives the counts

- **GIVEN** a public repository's second Inspection, whose comparison set three Inspection Findings to `fixed`, found one new, and
  left two still open
- **WHEN** its email is built
- **THEN** its intro reads "Carl's inspection found 1 new issue worth your time on", then the Topic's name, then
  "with 2 still open and 3 fixed."

#### Scenario: Carl's notes link the repository and the commit

- **GIVEN** a public repository's Inspection pinned at a commit whose subject is "docs: show fixed issues"
- **WHEN** its email is built
- **THEN** Carl's notes link the repository and the commit's short SHA on GitHub, followed by the commit's subject

#### Scenario: An Inspection with no Inspection Findings still sends its email

- **GIVEN** a public repository's Inspection that reported no Inspection Finding and whose podcast episode has published
- **WHEN** its email is built
- **THEN** its intro says Carl found nothing new, it lists no Inspection Finding, and it links the podcast episode's
  page

#### Scenario: The email links no media

- **WHEN** a recipient reads the inspection email
- **THEN** its podcast episode links open the podcast episode's page, and no link opens the MP3 or the topic video's
  file

#### Scenario: A private repository has no listed titles

- **WHEN** its Podcast Episode publishes with a description and no Inspection Finding has a displayable title
- **THEN** the HTML includes the cover image, episode title, episode page link and inspection Topic link
- **AND** the plain text includes the episode title and both page links
- **AND** neither version includes the episode description, and each keeps the recipient's unsubscribe link

### Requirement: The inspection email lists five Inspection Findings linked to GitHub

The inspection email SHALL select the first five `open` or `reopened` Inspection Findings in chapter order.
For public repositories each SHALL show its title or fallback symbol linked to its lines on GitHub at the last
seen commit, with its file path, impact and mechanism. For all other repositories the list SHALL contain only
the selected titles in order, with a link to the inspection Topic. Those reports SHALL omit missing or blank titles.

#### Scenario: An Inspection with more than five Inspection Findings lists five

- **GIVEN** a public repository's Inspection that left two `high`, three `medium`, and two `low` Inspection Findings open, none ranked
- **WHEN** its email is built
- **THEN** it lists the two `high` and the three `medium` Inspection Findings, and the counts say how many there are
  in all

#### Scenario: Carl's ranks are listed first

- **GIVEN** an Inspection whose `low` Inspection Finding Carl ranked first, whose `high` one Carl ranked second, and
  whose other `high` one Carl did not rank
- **WHEN** its email is built
- **THEN** it lists the ranked `low` one, then the ranked `high` one, then the unranked one

#### Scenario: A fixed or dismissed Inspection Finding is not listed

- **GIVEN** an Inspection whose comparison set one `high` Inspection Finding to `fixed`, left one `high` one
  `dismissed`, left one `medium` one `open`, and set one `low` one to `reopened`
- **WHEN** its email is built
- **THEN** it lists the `medium` one and then the `low` one, and neither `high` one

#### Scenario: A listed Inspection Finding links its lines on GitHub

- **GIVEN** a public repository's open `high` Inspection Finding in `src/orders.ts` at lines 10 to 20, last seen at commit `older123` of
  `acme/shop`
- **WHEN** its email is built
- **THEN** its title links `https://github.com/acme/shop/blob/older123/src/orders.ts#L10-L20`, and the line under it
  reads "src/orders.ts · High impact"

#### Scenario: A private report cannot substitute code for a missing title

- **GIVEN** three selected Inspection Findings with one titled, one untitled and one with a blank title
- **WHEN** the email is rendered for a private repository
- **THEN** the list contains the single available title and no fallback text
- **AND** the recipient can open the inspection Topic

### Requirement: Visibility limits every copy of the inspection report

The service SHALL send a detailed report only if the repository is public at inspection and delivery. Otherwise the
only repository-derived content sent SHALL be the selected Inspection Finding titles and the Podcast Episode
cover and title. Links SHALL open the inspection Topic and episode pages without exposing private names.
This limit SHALL apply to every provider payload, including retries, regardless of payer and Topic visibility.

#### Scenario: A non-public repository with distinctive code details

- **GIVEN** a private or internal repository with a titled Inspection Finding, commit subject and episode description
- **WHEN** its inspection email is sent
- **THEN** the title, Topic link, episode cover, episode title and episode page link survive
- **AND** no path, symbol, mechanism, impact, line range, GitHub permalink, commit ID, commit subject or episode description appears in the subject, preview, HTML, text, headers or URLs

#### Scenario: A private Topic inspects a public repository

- **WHEN** the repository was public at inspection and remains public at delivery
- **THEN** the full public report includes its existing GitHub links, details and available episode description even on a customer model key

#### Scenario: A retry restores an older delivery

- **WHEN** a saved detailed report is retried and either repository visibility is missing or non-public
- **THEN** send only the restricted copy to eligible unsent recipients, preserving delivery identity and avoiding duplicates
- **AND** a restricted report never gains extra details on retry

### Requirement: Push notifications respect the same inspection disclosure limit

A push notification about an Inspection SHALL obey the same repository visibility and content limits as its
email, including the title, body, data and destination URL. Pushes SHALL omit chat message text. The existing
notification triggers SHALL remain unchanged.

#### Scenario: A non-public inspection result in a push

- **WHEN** a push carries information about an Inspection of a non-public repository
- **THEN** it includes at most the allowed titles and CarlNotes links, with no code details, GitHub references or episode description in visible or hidden fields

#### Scenario: Existing notification triggers

- **WHEN** an Inspection publishes its Podcast Episode
- **THEN** it starts no Scan push and creates no new push kind
- **AND** a mention in the Topic's chat room continues to open the room without quoting its messages

#### Scenario: A private repository name appears in the room name

- **WHEN** an existing mention notification names a non-public repository's inspection Topic
- **THEN** it uses a generic Health Code label and preserves the sender and room link without exposing the repository name
