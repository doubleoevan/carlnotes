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

### Requirement: The inspection email is an activity of the Inspection's workflow

The Inspection workflow SHALL use its own email activity and template after report publication. Recover pending delivery after workflow loss. Keep the Scan email workflow unchanged.

#### Scenario: An Inspection starts no Scan email workflow

- **WHEN** an Inspection's report publishes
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

Every report email SHALL link the Topic. Include episode cover, title and page link only if published. Never link raw media. Only public repository reports can include episode description, repository heading, available counts and Carl’s notes with GitHub and commit links. Retain generic Topic links and restricted content for other repositories.

#### Scenario: The heading names the inspection kind and the repository

- **GIVEN** a Performance Inspection of the public repository `carlnotes/carlnotes`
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
- **THEN** any podcast episode links open the podcast episode's page, and no link opens the MP3 or the topic video's
  file

#### Scenario: A private repository has no listed titles

- **WHEN** its Podcast Episode publishes with a description and no Inspection Finding has a displayable title
- **THEN** the HTML includes the cover image, episode title, episode page link and inspection Topic link
- **AND** the plain text includes the episode title and both page links
- **AND** neither version includes the episode description, and each keeps the recipient's unsubscribe link

#### Scenario: No episode exists

- **WHEN** the report publishes without an episode or comparison
- **THEN** both formats link the report, omit unsupported counts and media, and retain unsubscribe and visibility protections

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

### Requirement: A published report sends its email once

Every succeeded Inspection SHALL queue one email per eligible recipient at publication. Wait for the published episode and include its link, or release immediately when recording is skipped, paused, fails or reaches its deadline. Never wait for video. Apply the same recipient rules on creation, manual and scheduled triggers. Use stable delivery identities through worker and provider retries. A failed or skipped Inspection sends no report email.

#### Scenario: A report is ready

- **WHEN** a complete or partial report publishes under any trigger
- **THEN** hold delivery while recording normally, then send the report and episode link once on audio publication

#### Scenario: A retry follows acceptance

- **WHEN** the provider accepted a batch but the response or worker was lost
- **THEN** retry under the original identity, deliver remaining batches and give no recipient a second copy

#### Scenario: Media fails or is delayed

- **WHEN** recording fails, pauses, is skipped or reaches its deadline
- **THEN** the report sends immediately once and later media does not trigger another email

#### Scenario: No publication

- **WHEN** an Inspection fails or its scheduled start is skipped
- **THEN** send no report email

### Requirement: Report mail precedes recording

The Inspection SHALL release one report email at final publication with links to the existing report, episode, film and permitted Fix Prompts. Keep public findings in report order and use their pinned source links when a Fix Prompt link is unavailable. Exclude fixed and dismissed findings. Private deliveries SHALL omit paths and source text. Recheck recipient access and deduplicate retries. The pause notice is separate. Historical recovery SHALL send no mail.

#### Scenario: The episode has no page yet

- **WHEN** a report has more than five active findings and recording has yet to finish
- **THEN** include a Fix Prompt link for each listed issue and link the existing Topic players
- **AND** deliver no further report email on recording or rendering

#### Scenario: The repository is private

- **WHEN** an authorized recipient receives a private report without finding titles
- **THEN** use generic issue labels and permission-checked links without quoting code

### Requirement: A report email is short enough to be shown whole

The report email SHALL list the first 50 open issues of the report, and fewer if their texts and links take more than
45,000 bytes as HTML. One line after them SHALL give the number of the other issues and link the report. An email
without issue details SHALL follow the same rule. Each copy SHALL stay below 100 KB, because Gmail hides the rest of a
longer message, and the unsubscribe link is at its end.

#### Scenario: A report with 279 issues

- **WHEN** Carl sends the email of a report with 279 open issues
- **THEN** both copies list the first 50 in the order of the report
- **AND** the line after them says "229 more issues are in the report." and links the report
- **AND** both copies include the unsubscribe link

#### Scenario: Issues with long texts

- **WHEN** the titles, explanations and links of the first 50 issues take more than 45,000 bytes as HTML
- **THEN** list only the first ones that fit, and count the rest in the line after them

#### Scenario: A short report

- **WHEN** every open issue is listed
- **THEN** add no line about other issues

### Requirement: The emails of a transfer are account emails

The email that makes an offer and the one that says it was taken over SHALL each go to one person, be retried under a
stable key and carry no unsubscribe link, as an invite does. Neither SHALL hold the text of a finding or Security's
grade. An email about a private repository SHALL name nothing about it.

#### Scenario: A private repository

- **WHEN** an Inspection of a private repository is offered
- **THEN** subject and text say "a private repository", without its name, its owner or a grade

#### Scenario: Security is part of the offer

- **WHEN** the offer holds a Security Inspection
- **THEN** the email says that one is included and that the person has to sign in to see it
