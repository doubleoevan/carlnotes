# scan-history Specification

## Purpose
TBD - created by archiving change add-topic-detail-and-edit-pages. Update Purpose after archive.

## Requirements

### Requirement: The owner can trigger a manual Scan
The top-right control SHALL start a manual Scan of the Topic through the API. For an assigned Skill it SHALL read **Update** with the CpuAi icon, including before publication and when a limit blocks the action. An ordinary Topic keeps **Brew** and the coffee icon. Show the action only to readers allowed to request a Scan. The API SHALL enforce the existing permissions, daily quota and budget limits and record an accepted Scan as manual. History shows the Scan while it runs.

Show the running message immediately on a press. Once the Scan is running, show the stop control alongside it. Keep the same action and running wording on web and mobile.

#### Scenario: Run now starts a scan
- **WHEN** the owner activates the control within quota
- **THEN** the api accepts, a manual Scan row is created, and History shows it

#### Scenario: An admin can run a manual Scan on any Topic
- **WHEN** an admin triggers a manual Scan on a Topic they do not own
- **THEN** the gate allows it and a manual Scan row is created

#### Scenario: A non-owner who is not an admin is rejected
- **WHEN** a user who is neither the owner nor an admin triggers a manual Scan
- **THEN** the api rejects it

#### Scenario: The running line names the brew
- **WHEN** a Scan is running on an ordinary Topic page
- **THEN** the trigger is replaced by a shimmering "Carl is Brewing…"

#### Scenario: A Skill is updating

- **WHEN** a reader starts a manual Scan of a Skill
- **THEN** replace Update with “Carl is updating…” and name the stop action “Stop this update”
- **AND** keep this wording in the embedded running view and use the same running message in the calendar

### Requirement: Scans are quota-limited per user per day, by billing plan
Scans SHALL be limited per user per UTC day to the daily limit of the user's billing plan (free, plus, or premium), counted across every Scan on the user's Topics regardless of origin — scheduled and manual Scans share one pool. Only running and succeeded Scans SHALL count — a failed Scan gives its slot back, and so does a Scan the user stopped, which is counted by its `stoppedAt` rather than by its status. With a card on file the daily limit is soft: manual Scans beyond the daily limit SHALL be allowed and billed as metered overage (see `subscription-billing`); with no card it is a hard cap. Admins SHALL bypass the limit entirely. The Run-now block SHALL show "N left today" as a link to the pricing page whose tooltip reads "Upgrade for more"; at zero remaining the trigger SHALL be disabled and the api SHALL reject further manual Scans unless metered overage applies.

#### Scenario: Quota exhausts and rejects
- **WHEN** the owner has run as many Scans today as their plan allows and tries one more
- **THEN** the api rejects it, the display shows "0 left today", and the control is disabled

#### Scenario: A failed scan does not consume quota
- **WHEN** an owner's manual Scan finishes as failed
- **THEN** the remaining count no longer charges for it and the freed slot can be used again today

#### Scenario: A stopped scan does not consume quota
- **WHEN** an owner stops a running Scan
- **THEN** the remaining count no longer charges for it, even though the Scan closed as succeeded with the Findings it kept

#### Scenario: The daily limit gates manual Scans without a card
- **WHEN** a non-admin owner with no card on file has reached their plan's daily scan limit and triggers another manual Scan
- **THEN** the api rejects it as over the daily limit

#### Scenario: A card on file makes the daily limit soft
- **WHEN** a non-admin owner with a card on file has reached their plan's daily scan limit and triggers another manual Scan
- **THEN** the api starts it and bills the extra Scan as metered overage

#### Scenario: An admin bypasses the quota
- **WHEN** a platform admin triggers a manual Scan regardless of how many Scans ran today
- **THEN** the api starts it and the displayed count never reaches zero

### Requirement: A manual Scan is rejected before it starts if the key that it bills has spent its budget
After the gate allows a manual Scan, the api SHALL read the budget of the key that the Scan bills from the LiteLLM proxy before the api starts the Scan: the key's recorded spend and its maximum budget. The read is the same check that the scheduled sweep runs. A manual Scan bills the key of the user who requested it, the Topic owner's own or an admin's own, so that user's budget SHALL be the one read. If the key's spend has reached its maximum budget, the api SHALL reject the request with a 402 and the copy "Carl hit this month's coffee budget.", SHALL create no Scan row, SHALL run no Source, and SHALL bill no overage. The Topic page SHALL show that copy in an error toast with a See plans action. The Topic page's existing check of the app's recorded spend SHALL stay as it is: if that spend is already exhausted, the page shows its own out-of-budget copy with a See account action and sends no request. If the user has no key yet, or the read fails or times out, the Scan SHALL start as before.

#### Scenario: An over-budget owner's manual Scan is rejected
- **WHEN** the owner's key has spent its whole budget and the owner activates Run now
- **THEN** the api responds 402, no Scan row is created, no Source runs, and the page shows "Carl hit this month's coffee budget." with See plans

#### Scenario: A rejected Scan bills no overage
- **WHEN** an owner past their daily scan limit with a card on file triggers a manual Scan and their key's budget is spent
- **THEN** the Scan is rejected because of the budget and no overage is billed

#### Scenario: An admin's manual Scan checks the admin's own budget
- **WHEN** an admin triggers a manual Scan on a Topic whose owner's key has spent its budget, and the admin's own key has not
- **THEN** the Scan starts and bills the admin's key

#### Scenario: An unreadable budget starts the Scan
- **WHEN** the proxy does not answer the user's budget read in time
- **THEN** the manual Scan starts as before

### Requirement: A scan history row has a pill that plays the Podcast Episode that its Scan rendered

A scan history row whose Scan has a published Podcast Episode SHALL show that Podcast Episode's number as a pill, such
as `E14`, that plays the Podcast Episode, or pauses it while it plays. Hovering the pill SHALL show the same tooltip as
the latest Podcast Episode's play button: the Coffee Break podcast, the season and episode number, the title in bold,
and the date, length, chapter count, and AI hosts note. A row whose Scan rendered no Podcast Episode, or whose Podcast
Episode is still rendering or failed, SHALL show no pill. The pill SHALL follow the same access rule as the player, so
a subscriber of an invite Topic sees it only for a Podcast Episode published after they joined.

#### Scenario: A Scan with a Podcast Episode shows its number

- **WHEN** the scan history lists a Scan whose Podcast Episode published as number 14
- **THEN** its row shows `E14`, and selecting it plays that Podcast Episode

#### Scenario: The pill shows the Podcast Episode's tooltip

- **WHEN** a user hovers the `E14` pill of a Scan whose Podcast Episode is season 2026's episode 14
- **THEN** the tooltip reads Coffee Break podcast, then Season 2026 · Episode 14, then the title in bold, then the date,
  length, chapter count, and AI hosts note

#### Scenario: A Scan with no Podcast Episode shows no pill

- **WHEN** the scan history lists a Scan that rendered no Podcast Episode
- **THEN** its row shows no podcast episode pill

### Requirement: The topic page lists Scan history five to a page

The history accordion, labeled **Brew diary** on ordinary Topics and **Checkpoints** on Skill Topics, SHALL list the Topic's Scans newest first, expanded by default, five to a page, with a centered
row of page numbers under the card if the Topic has more than five Scans. The row SHALL be the same row of page numbers
that a homepage section and the podcast episodes card show, and a browser without JavaScript SHALL not show it. Each row
SHALL show the finish timestamp ("Jul 15 · 6:02 am"), a muted one-line stat ("read {foundCount} · kept {keptCount}" for
succeeded Scans, the status for running or failed ones), and a right-aligned ⓘ. The ⓘ popover SHALL show Carl's full
scan summary, then the Source footnotes chart when the Scan has per-Source results, then how long the Scan took
("{duration} taken"), appending the cost in cents from the Scan's stored spend only if the user owns the Topic or holds
the platform admin role. The api SHALL withhold the cost value from everyone else instead of relying on the ui to hide
it. The Activity page's scan recap popover SHALL show the same chart in the same place.

The web and Expo Brew diary SHALL show the counts of entries and takeaways beside a 📙 Journal button. On Skill Topics, the same control SHALL read 📙 Notebook and count updates and notes separately. The pager SHALL use the visible history title.

#### Scenario: History shows five Scans to a page

- **WHEN** a Topic has twelve Scans
- **THEN** the newest five rows show, and the row under the card shows pages 1, 2, and 3 with 1 highlighted

#### Scenario: A page number opens its page

- **GIVEN** a Topic with twelve Scans showing its first page
- **WHEN** a user presses 3
- **THEN** the card shows the two oldest Scans, and 3 is highlighted

#### Scenario: A history of five or fewer has no page numbers

- **WHEN** a Topic has four Scans
- **THEN** all four rows show and no row of page numbers

#### Scenario: An admin sees the scan cost

- **WHEN** a platform admin opens a succeeded Scan's ⓘ
- **THEN** the popover shows the full summary, how long the Scan took, and the cost in cents

#### Scenario: The owner sees the scan cost

- **WHEN** the Topic's owner opens a succeeded Scan's ⓘ
- **THEN** the payload includes the cost and the popover shows it, since spend on their own Topic is theirs to see

#### Scenario: A non-owner non-admin never receives the cost

- **WHEN** a signed-in non-owner who is not an admin loads the topic page and opens a Scan's ⓘ
- **THEN** the payload has no cost value and the popover shows the summary and how long the Scan took, but no cost

#### Scenario: The chart sits between the notes and the footer

- **WHEN** a user opens the ⓘ of a Scan that has per-Source results
- **THEN** the popover shows Carl's notes and the Scan's findings, then the Source footnotes chart, then the time and
  cost footer, and the history row itself is unchanged

#### Scenario: A Scan with no results keeps the popover as it was

- **WHEN** a user opens the ⓘ of a Scan saved before per-Source results were recorded
- **THEN** the popover shows the notes and the footer with no chart between them

#### Scenario: Opening the Journal

- **WHEN** a reader presses Journal on an ordinary Topic
- **THEN** the **Topic Takeaways 🧠** dialog opens without toggling the Brew diary

#### Scenario: Opening the Skill Notebook

- **WHEN** a reader opens Notebook beside Checkpoints
- **THEN** show Release notes 💻 with the number of saved items, or Release note 💻 when there is one
- **AND** show 0 updates · 0 notes for empty Checkpoints and 1 update · 1 note when each count is one
- **AND** show 0 updates · 2 notes beside Notebook and 2 Release notes 💻 inside it when there are two notes and no updates
- **AND** keep the same history page and expansion state

### Requirement: An inspection Topic's page has no manual Scan control and no Journal button

An inspection Topic has no Scans and no Journal. Its page SHALL show no control that starts a manual Scan and no
Journal button, on the web and in the mobile app, as the `repository-inspections` and `topic-memories` capabilities
state. Each requirement of this capability that describes the manual Scan control, a manual Scan, or the Journal button
SHALL apply to a Topic that is not an inspection Topic.

#### Scenario: An inspection Topic's page offers no manual Scan and no Journal

- **WHEN** the owner opens an inspection Topic's page on the web or in the mobile app
- **THEN** the page shows no control that starts a manual Scan and no Journal button

#### Scenario: A Topic that is not an inspection Topic keeps both

- **WHEN** the owner opens the page of a Topic that is not an inspection Topic
- **THEN** the page shows the manual Scan control, and its Scan history shows the Journal button as before

### Requirement: A Brew diary row shows its podcast episode's film pill before its audio pill

A Brew diary row whose Scan's podcast episode has a ready film SHALL show the film's pill before the podcast episode's
pill, on the web and in the mobile app. The film's pill SHALL open the film, and the podcast episode's pill SHALL play
its audio. A row whose podcast episode has no ready film SHALL show the audio pill alone. A search result's row keeps
its own Video button and SHALL NOT add this pill.

#### Scenario: A Scan whose podcast episode has a film

- **GIVEN** a Scan whose podcast episode 29 has a ready film
- **WHEN** a user opens the Topic's Brew diary
- **THEN** the Scan's row shows a film pill reading "E29" before the "E29" audio pill

#### Scenario: A Scan whose podcast episode has no film

- **GIVEN** a Scan whose podcast episode has no ready film
- **WHEN** a user opens the Topic's Brew diary
- **THEN** the Scan's row shows the audio pill alone

### Requirement: Every topic page read holds its newest fifty Scans, and older ones by page

Every topic page read SHALL hold the Topic's newest fifty Scans without their recaps, the count of the Scans its history
lists, and the info card's one recap, and SHALL read the month's scan spend as a sum. A read that names no Scan page
SHALL hold the newest page. The Scan history SHALL request each page past those fifty from the server, and a Scan's ⓘ
popover SHALL read its recap from the Scan's own read.

#### Scenario: A busy Topic's page holds fifty Scans

- **GIVEN** a Topic with 320 Scans
- **WHEN** the web reads the Topic's page
- **THEN** the payload holds the newest 50 Scans with no recap in any row, a count of 320, and the info card's one recap

#### Scenario: A visitor's copy holds fifty Scans

- **GIVEN** a public Topic with 320 Scans
- **WHEN** a visitor's page read is served from the Topic's copy
- **THEN** the copy holds the newest 50 Scans and a count of 320

#### Scenario: A read that names no page holds the newest fifty

- **GIVEN** a Topic with 320 Scans
- **WHEN** a released app reads the Topic's page without asking for pages
- **THEN** its `scans` holds the newest 50 Scans, and the count is 320

#### Scenario: A page past the fiftieth Scan is requested

- **WHEN** a user opens page 11 of that Topic's Scan history
- **THEN** the page shows those five Scans from the server's page of fifty that holds them, read ahead or requested
  then

#### Scenario: A popover reads its Scan's recap

- **WHEN** a user opens a history row's ⓘ
- **THEN** the popover shows that Scan's full recap, read from the Scan's own read

#### Scenario: The cost stays with the owner and an admin

- **WHEN** a signed-in user who neither owns the Topic nor is an admin reads its page
- **THEN** no Scan row and no sum in the payload holds a cost

### Requirement: The Inspection log shows coverage and available media

Web and mobile SHALL show “Inspection log” in place of the Brew diary, with “Inspection log pages” as the accessible
pagination label and the Binder beside the title. List five Inspections per page, newest first. Show start time, linked
commit after a muted “at”, status and available film then audio pills. Keep change counts out of rows. Components,
types, copy keys, routes, tests and specs SHALL retain their Inspection log names.

#### Scenario: A finished Inspection's row

- **GIVEN** a succeeded Inspection that started on Dec 4 at 8:23 am at commit `08dcada`, whose podcast episode 1 has a
  ready film
- **WHEN** a member opens the Topic's page
- **THEN** its Inspection log row reads "Dec 4 · 8:23 am at 08dcada", with "at" muted, then the film pill and the "E1" pill
- **AND** the row shows no new, fixed, still open, or reopened counts

#### Scenario: An Inspection under way

- **WHEN** a member opens the page while an Inspection runs at commit `60d5ef1`
- **THEN** its row reads "Dec 4 · 9:38 pm at 60d5ef1 Inspecting…", and "Inspecting…" shimmers as a running Scan's line
  does in the Brew diary

#### Scenario: Partial success

- **WHEN** an Inspection skips two rechecks and finishes without media
- **THEN** explain the skipped rechecks and reason in the row, with no Failed label, empty media link, warning or new dialog

#### Scenario: Static checks are incomplete

- **WHEN** the static checks are incomplete
- **THEN** the report and the Inspection log show “Static checks did not finish” on web and mobile

#### Scenario: A failed read

- **WHEN** there is no publishable result and the Inspection fails
- **THEN** show Failed and keep restricted failure details behind existing permissions
