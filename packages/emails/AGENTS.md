# packages/emails/

`@carlnotes/emails`, the React Email templates and the send every email goes through. `apps/api` imports it for the
auth, invite, and unsubscribe mail, and `@carlnotes/pipeline` for a Scan's topic scan email and report and an
Inspection's email; it imports
`@carlnotes/db`, `@carlnotes/server`, `@carlnotes/contracts`, and `@carlnotes/nightshift`, with
`@react-email/components`, `@react-email/render`, `markdown-to-jsx`, and `react`.

- The templates, one `.tsx` file each, imported by name without the extension (`@carlnotes/emails/auth-email`):
  `topic-scan-email.tsx` (the scheduled Scan's email to its subscribers), `manual-scan-email.tsx` (the report of a
  Scan the user started by hand),
  `auth-email.tsx` (the mail Better Auth asks for), `topic-invite-email.tsx`, `team-invite-email.tsx`, and
  `report-email.tsx` (a content report to the support inbox, and the sweep's reminder for one left open, with the
  reported text and the admin console link), and `notifications-email.tsx` (the daily email about what others wrote
  on a user's things, with fixed lines and at most ten quotes). Each exports its component, a `render<Name>Email` for
  the HTML and a `render<Name>EmailText` for the plain text, and the invite, report, manual scan, and Health Code
  Inspection templates their subject line.
- The Health Code Inspection templates. Both templates use the shared sending limit.
  - `inspection-email.tsx` (kind `inspection`) is an Inspection's email to its Topic's subscribers, laid out like the
    topic scan email. A repository with either visibility missing or non-public gets `RestrictedInspectionEmailProps`.
    It shows only finding titles, a separate Topic link and the podcast cover, title and episode link, with a generic
    heading, preview and subject. The public report uses `PodcastEpisodeSection` and `FindingCards`. Its subject and heading name the
    inspection kind and the repository's name as capitalized words. The intro gives the nonzero counts and links the
    Topic. The podcast card shows the podcast episode's cover and description under the Health Code podcast's name.
    Carl's notes link the repository and the commit on GitHub. Up to five Inspection Findings in chapter order link
    their lines on GitHub, each with its file path and impact under its title and its text through `toUnlinkedText`. A
    last line links the podcast episode's page, and no link opens a media file. Each copy has its unsubscribe link. Its
    content builder is `@carlnotes/pipeline/inspections/inspectionEmailContent`.
  - `inspection-notice-email.tsx` (kind `inspection-notice`) is one template for three notices to an inspection
    Topic's owner: a pause as `archived` or `unavailable`, modules or a whole repository over the size limit, and a
    scheduled Health Code Inspection skipped for budget. Its subject names the repository as `owner/name`. Its one
    link is the Topic's page, and it has no unsubscribe link. `inspectionNoticeEmail.ts` holds `sendInspectionNoticeEmail`, which sends it to the owner's address under a
    stable delivery id, whatever their Subscription's email setting.
- `emailShell.tsx` — the shell every template renders inside: `EmailShell`, `EmailIntro`, `EmailFooter`, `LinkOrText`,
  and the `summaryLink` and `footerBrandLink` styles.
- Colors and sizes: every color and font size a template writes comes from `@carlnotes/nightshift/email`: a Latte token
  from `emailColors`, `EMAIL_FONT_STACK`, and `toEmailFontSize` for a type role. `templateValues.test.ts`
  fails on a hex color or a pixel font size in a template. Line heights, weights, and spacing stay written in the style.
- `email.ts` — `sendEmail` sends one message through Resend, and `sendScanEmailCall` sends one Scan's batch and
  returns the accepted sends or the Resend failure. `sendAccountEmail` sends one account email (verification,
  password reset, change of address, invitation) for up to six attempts under one idempotency key: a rate limit
  after the wait Resend names, and any other retryable failure on a backoff that doubles from five seconds. It
  reports by its kind a send that no attempt delivers. Every call from the api or the worker first takes a rate limit
  slot. An account email takes its slot from the account emails' own limit (`waitForAccountEmailSlot` in
  `@carlnotes/db/resendRateLimit`, one call in 250 milliseconds), and every other call from the limit shared with
  inbound retrieval (`waitForResendSlot`, one call in 200 milliseconds), so an account email never waits behind a
  bulk send. A call that would wait past ten seconds for its slot goes ahead without it, and each wait adds a little
  jitter, so waiters that woke together do not ask in lockstep. `EmailMessage` is the message shape,
  `isSendableAddress` says whether an address parses as an email, and `reportDroppedAddresses` reports the ones
  dropped by count, never by address.
- `unlinkedText.ts` — `toUnlinkedText` writes each url and domain in a user's text with bracketed dots so no mail
  client links it, and `toEmailQuote` cuts a quote to a length first. The report and notifications emails use them.
- `unsubscribe.ts` — the one-click unsubscribe tokens of the topic scan email and the notifications email:
  `signUnsubscribeToken` signs a recipient with a topic, or with the notifications kind, through
  `@carlnotes/server/hmac` at send time, and `verifyUnsubscribeToken` reads one back, or returns null for
  a tampered or malformed token. The routes are `apps/api/unsubscribe.ts`.
- Imports: `@carlnotes/db`, `@carlnotes/server`, `@carlnotes/contracts`, and `@carlnotes/nightshift`; never `models` or
  `pipeline`, which come after it, and never an app.
- Dev: `bun run dev:email` opens the React Email preview of this folder on port 3011. Tests: `bun test packages/emails`.

`personal-sources-email.tsx` renders Email Carl confirmations, clarification, and account, plan, or daily limit replies.
Numbered clarification accepts numbers and written Topic names. `personalSourcesEmail.ts` uses the shared sender,
confirmation-bound idempotency, original subject, and In-Reply-To/References headers. Carl's From and Reply-To use
RESEND_FROM_EMAIL.

`previewEmails.ts`, started by `bun run dev:email`, renders synthetic examples with Bun and serves temporary HTML
through React Email on port 3011. Email Carl previews cover confirmation, numbered clarification, quota, and plan.
Inspection notice previews cover archived, unavailable, oversized, and budget. Retired previews are removed from its
temporary catalog. `reportEmail.ts` builds links and sends reports outside the previewable template.

## Inspection reports

The `inspection-partial` preview covers a report without comparison or media. The report publishes before the episode. Release one email with the episode link on publication or with just the report on pause, skip, failure or recording deadline. The report link, subscription checks and unsubscribe controls are present in both versions. The worker never waits for the film.
