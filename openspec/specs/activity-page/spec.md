# activity-page Specification

## Purpose
Activity lets a signed-in user review their Topics, see what they follow and answer invitations. It also supplies the monthly spend shown on Account.

## Requirements

### Requirement: The Activity page is the signed-in user's own-data home
An Activity page SHALL be reachable from the header menu for a signed-in user and SHALL require a session. Every figure and row on it SHALL be the calling user's own data — their spend, their owned Topics, their subscriptions, their pending invites — never another user's, gated the same way the rest of the authenticated app is.

#### Scenario: A signed-in user reaches Activity from the header
- **WHEN** a signed-in user opens the header menu
- **THEN** an Activity link renders and leads to the Activity page

#### Scenario: A signed-out visitor is rejected
- **WHEN** a request for the Activity payload carries no session
- **THEN** the api responds unauthorized and returns no user's data

### Requirement: The monthly spend meter renders on the Account page

The Account page SHALL show a horizontal progress bar of the user's month-to-date spend versus their effective monthly
budget — the plan's backstop, or the per-user override when set — fed by the Activity payload. Spend SHALL be the
same per-user figure the Scan budget records and the admin page reports, never a second computed cost. All figures
SHALL reset with the budget period. The Account page SHALL share the Activity page's width.

#### Scenario: The fund shows how much CarlNotes has spent this month

- **WHEN** a user opens Account
- **THEN** the section SHALL read as the product's own fund rather than as an account balance, because the money is what the
product spends serving the user and never what the user owes.

The heading SHALL NOT repeat the spend as a percentage. The money figures beside it and the bar below it already carry
the proportion, and a third statement of it says nothing new.

#### Scenario: The meter shows the budget cutoffs in order

- **WHEN** the meter loads
- **THEN** the Activity payload SHALL include the user's monthly budget cutoffs, lowest share first. Each cutoff SHALL show as a
circle above the bar that holds its percent, with a line from the circle down through the bar that stops at the bar's
bottom edge. A cutoff closer than 9 percentage points to the circle before it SHALL share that circle. Each circle SHALL
have a tooltip with a heading per cutoff, such as "At 75%: new podcast episodes pause", over bullets that say what it
stops. A circle SHALL fade once the spend passes its first cutoff. A circle that marks the daily Scans cutoff alone,
which moves each day, SHALL have a dashed edge. A circle whose percent is that of a manual Inspections cutoff that the
reserve for scheduled Inspections has lowered below the plan's fixed share SHALL have a dashed edge too, as the daily
Scans circle has. `monthly-budget-cutoffs` states each share and when an inspection Topic is in that reserve, and the
meter SHALL draw the shares that the Activity payload holds. A list under the bar SHALL give each cutoff's percent and
line, end with the spent line at 100%, and strike through each cutoff the spend has passed. The spent line SHALL read
"Every brew and inspection pauses until the 1st" for a user whose plan has inspections, which is a plan with a
`repositoryLimit` above zero, and "Every brew pauses until the 1st" for every other user. The daily Scans cutoff's line
SHALL say "(this cutoff moves each day)", and the spoken questions cutoff's line SHALL add "You can still text with
Carl" as its own sentence. The manual Inspections cutoff's line SHALL read "Manual inspections pause". A budget with no
cutoffs, an admin's with no override, SHALL show no circles and no list.

The manual Inspections cutoff's tooltip heading SHALL follow the form of the others, "At 80%: manual inspections
pause" at its fixed share, over the bullets "Scheduled inspections keep running" and "Manual inspections come back on
the 1st". The heading SHALL show the lowered percent if the reserve has lowered the cutoff.

#### Scenario: The remaining budget changes during the month

- **WHEN** the recorded spend changes
- **THEN** the section SHALL show a state line that changes as the month goes on. While a cutoff
is still ahead, it SHALL name the next one, such as "Next at 75%: new podcast episodes pause." For the manual
Inspections cutoff it SHALL read "Next at 80%: manual inspections pause.", with the lowered percent if the reserve has
lowered that cutoff. Once every cutoff is passed, or for a budget with none, it SHALL be keyed on the fraction of the
budget spent:

- under 60% — a line saying the fund is full
- 60% to 89% — a line saying it is getting low
- 90% to 99% — a line saying it is nearly out
- at 100% — a line saying it is spent until the period resets, and that the product is still working but cannot record
  its results

The 100% line SHALL carry an inline upgrade link, because a user who has just run out is at the highest-intent moment
the page offers.

#### Scenario: The bar groups spending by service

- **WHEN** a user reads the monthly totals
- **THEN** the bar's segments SHALL keep their labels: Brews, Coffee Break podcast, and Coffee Talk. The bar SHALL have a fourth
segment labelled "Inspections" for the user's recorded Inspection cost this month, against the same budget total
and in a color of its own. The segment SHALL show if the month has Inspection cost, whatever the user's plan is now and
whether or not the inspection Topic still exists, and the Activity payload SHALL include that cost. A month with no
Inspection cost SHALL show the three segments alone. The cost of an Inspection's podcast episode and
topic video SHALL show in the "Coffee Break podcast" segment and never in "Inspections".

#### Scenario: The bar reads the recorded spend and the effective budget
- **WHEN** the Activity payload is assembled
- **THEN** spend comes from the same per-user Scan-budget source the admin console reads, and the budget is the override
  when set, else the plan backstop

#### Scenario: The state line follows the spend
- **WHEN** a plus user's month-to-date spend crosses 40 percent, and later every cutoff
- **THEN** the line names each next cutoff in turn, then says the fund is nearly out, without the figures or the bar
  changing meaning

#### Scenario: A spent budget offers the way up
- **WHEN** a user has spent their whole monthly budget
- **THEN** the line says so, says the product is still reading but cannot file notes, and offers an upgrade link inline

#### Scenario: The heading carries no percentage
- **WHEN** the section renders at any spend level
- **THEN** the heading names the fund and does not repeat the percentage

#### Scenario: Each cutoff is a circle above the bar
- **GIVEN** a free user at 57 percent of their budget, with a daily Scans cutoff at 58 percent
- **WHEN** the Account page renders
- **THEN** the 15 and 20 percent cutoffs share one faded circle at 15 percent, a dashed circle sits at 58 percent, a
  circle sits at 90 percent, and the state line says "Next at 58%: daily brews go weekly."

#### Scenario: An admin with no budget override sees no cutoffs
- **GIVEN** an admin with no budget override
- **WHEN** the Account page renders
- **THEN** the bar has no circles and no list, and the state line is keyed on the fraction spent

#### Scenario: The list on the Enterprise plan holds the inspection line

- **GIVEN** a user on the Enterprise plan
- **WHEN** the Account page renders
- **THEN** the list under the bar holds "Manual inspections pause" with its percent, and ends with "Every brew and
  inspection pauses until the 1st" at 100%

#### Scenario: The list on a plan with no inspections keeps its line

- **GIVEN** a plus user
- **WHEN** the Account page renders
- **THEN** the list under the bar holds no "Manual inspections pause" line and ends with "Every brew pauses until the
  1st" at 100%

#### Scenario: A circle the reserve lowers is dashed

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection cents left are 2400
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits on a circle at 79 percent, and that circle has a dashed edge

#### Scenario: A circle at the plan's fixed share is not dashed

- **GIVEN** a user on the Enterprise plan whose scheduled Inspection of this UTC month is under way or has succeeded,
  so the scheduled Inspection cents left are 0
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits at 80 percent, and it does not make its circle dashed

#### Scenario: A failed scheduled Inspection dashes the circle again

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection of this UTC month failed, so
  its Topic is back in the reserve and the scheduled Inspection cents left are 2400
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits on a circle at 79 percent with a dashed edge

#### Scenario: The manual Inspections cutoff's tooltip

- **GIVEN** a user on the Enterprise plan whose scheduled Inspection cents left are 0
- **WHEN** they open the tooltip of the circle that holds the manual Inspections cutoff
- **THEN** it holds the heading "At 80%: manual inspections pause" over the bullets "Scheduled inspections keep
  running" and "Manual inspections come back on the 1st"

#### Scenario: A lowered cutoff's tooltip heading shows the lowered percent

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection cents left are 2400
- **WHEN** they open the tooltip of the circle at 79 percent
- **THEN** it holds the heading "At 79%: manual inspections pause" over its two bullets

#### Scenario: The state line names the next inspection cutoff

- **GIVEN** a user on the Enterprise plan with no daily Topic whose scheduled Inspection cents left are 0
- **WHEN** the Account page renders at 72 percent of the budget spent
- **THEN** the state line reads "Next at 80%: manual inspections pause."

#### Scenario: The state line shows a lowered percent

- **GIVEN** a user on the Enterprise plan with no daily Topic, a $115 budget, 72 percent of it spent, and scheduled
  Inspection cents left of 2400
- **WHEN** the Account page renders
- **THEN** the state line reads "Next at 79%: manual inspections pause."

#### Scenario: A month with inspection cost shows the Inspections segment

- **GIVEN** a user whose Inspection cost $21 this month
- **WHEN** the Account page renders
- **THEN** the bar has an "Inspections" segment of $21 beside "Brews", "Coffee Break podcast", and "Coffee Talk",
  in a color of its own against the one budget total

#### Scenario: A month with no inspection cost keeps three segments

- **GIVEN** a user on the Enterprise plan with no Inspection cost this month
- **WHEN** the Account page renders
- **THEN** the bar's segments are "Brews", "Coffee Break podcast", and "Coffee Talk", with no "Inspections" segment

#### Scenario: A user who left the Enterprise plan keeps the segment that month

- **GIVEN** a user with $21 of Inspection cost this month who is now on premium
- **WHEN** the Account page renders
- **THEN** the bar has an "Inspections" segment of $21, the list holds no "Manual inspections pause" line, and it
  ends with "Every brew pauses until the 1st" at 100%

#### Scenario: A deleted inspection Topic's cost stays in the segment

- **GIVEN** a user whose Inspection cost $21 this month
- **WHEN** the user deletes the inspection Topic and the Account page renders
- **THEN** the bar still has an "Inspections" segment of $21

#### Scenario: An Inspection's podcast episode shows in the podcast segment

- **GIVEN** a user whose Inspection cost $21 and whose podcast episode and topic video for it cost $2.40 this month
- **WHEN** the Account page renders
- **THEN** the "Inspections" segment is $21 and the $2.40 is in the "Coffee Break podcast" segment

### Requirement: Data tables share one card-and-controls treatment
Every data table on the Activity and Admin pages SHALL sit on a card background and SHALL offer sortable column headers
on its data columns — a new column sorts ascending, a repeat click flips the direction, and sorting reorders the full
row set — plus a page-size dropdown and previous/next pagination over every row — the whole control row hidden while the
rows fit under the smallest page size. Null cells SHALL sort last in either direction.

#### Scenario: A large table changes page or order

- **WHEN** a user changes page or sort order in a table with more than 50 rows
- **THEN** the table SHALL read the new page or order from the API and keep the last page visible while it loads
- **AND** the table SHALL offer "Try again" if the read fails

#### Scenario: Sorting spans every page
- **WHEN** the user sorts a column and pages forward
- **THEN** the pages walk the fully sorted row set, not just the visible page reordered

#### Scenario: Null cells never lead a descending sort
- **WHEN** the user sorts a column descending while some rows carry no value
- **THEN** the valued rows order high to low and the empty rows follow them

#### Scenario: A page that fails to load can be tried again
- **WHEN** the read of a table's next page fails
- **THEN** the table keeps the page it showed and offers "Try again"

### Requirement: The topics accordion lists owned Topics with cost last and a scan drill-down
The Activity page's content SHALL live in accordions. A topics accordion, default expanded, SHALL show one row per Topic
the user owns with columns: topic name, scan count this month under a "Scans" header whose tooltip reads "Scans this
month", created date, last updated date, a link to the topic page, an email toggle (display-only until the delivery
branch lands), and month-to-date cost as the last column under a "Cost" header whose tooltip reads "Cost this month".

#### Scenario: A user checks the cost of individual Scans

- **WHEN** a user activates a Topic's cost cell
- **THEN** the table SHALL expand that Topic's scan history beneath the row with one row per Scan this month, read
50 at a time with totals over all of them, with columns date, resources kept, and the Scan's cost as the last column.
Every cost column on the page SHALL be the last column of its table, every table SHALL be followed by a summary line
carrying the column totals over the full row set, and cost SHALL render through the shared cents-to-dollars helper the
admin cost column uses.

#### Scenario: A topic row expands into its scans
- **WHEN** the user activates the cost cell of an owned Topic's row
- **THEN** the Topic's Scans for the month render beneath it with date, resources kept, and cost last, followed by a
  totals line

#### Scenario: Totals follow every table
- **WHEN** the topics accordion or an expanded scan history renders
- **THEN** a summary line carries that table's column totals

### Requirement: A row is deleted with a labelled icon control

The delete control on a subscription row and on an invitation row SHALL be an icon rather than a text button, and SHALL carry a tooltip and an accessible label naming what it deletes: "Delete subscription" and "Delete invitation" respectively.

#### Scenario: The control names what it removes

- **WHEN** the user points at a row's delete icon
- **THEN** a tooltip names whether it deletes a subscription or an invitation

### Requirement: The owned-topics table reports followers and visibility

The topics accordion SHALL carry a Followers column holding each Topic's active subscriber count, and its footer SHALL total that column. The count SHALL match how the feed and Topic page already count subscribers: only active subscriptions count, and the owner's own subscription to their Topic never counts.

#### Scenario: The column headings match the Follow button

- **WHEN** a user reads their Activity tables
- **THEN** the owned Topics table SHALL label the count Followers
- **AND** the subscriptions and invitations tables SHALL label the date Followed

The accordion SHALL carry a Visibility column naming who may see each Topic, with the same icon and label the Topic page's info card uses, so a reader can tell at a glance which of their Topics are public without opening each one.

#### Scenario: A Topic reports its active followers

- **WHEN** other users hold active subscriptions to a Topic the user owns
- **THEN** its Followers cell shows how many, and the footer adds it to the total

#### Scenario: The owner's own subscription is not a follower

- **WHEN** the owner holds a subscription to their own Topic and nobody else does
- **THEN** its Followers cell reads zero

#### Scenario: A deactivated subscription does not count

- **WHEN** a subscriber switches their subscription off rather than deleting it
- **THEN** the Topic's Followers count drops by one, and the row remains in that subscriber's own table

#### Scenario: A Topic reports who may see it

- **WHEN** the topics accordion renders a Topic
- **THEN** its Visibility cell names public, private, or invite, with the icon that stands for it

### Requirement: Subscriptions render in their own accordion, only when non-empty

A subscriptions accordion, titled "Topics you follow", SHALL show the Topics the user subscribes to on Topics they do not own, and SHALL render only when that list is non-empty.

A subscription row SHALL persist once created: switching it off deactivates it and cascades its email preference off, instead of deleting the row, and the row SHALL stay listed — active or not — until the user explicitly deletes it.

#### Scenario: A user manages a Topic they follow

- **WHEN** a user opens the list of Topics they follow
- **THEN** each row SHALL include the topic link, the Topic owner, the date the subscription was created, an Active on/off switch (off deactivates and cascades Emails off, on reactivates without changing Emails), an Emails on/off switch independent of Active, and a delete button that asks for confirmation before permanently removing the row.

Switching Active back on for an invite Topic SHALL tell the user that findings appear from the next scan onward, the same disclaimer the Topic page gives on a fresh subscribe, because an invite Topic gates its findings on when the subscription activated.

A Subscription written by a team join is the member's own row and SHALL render editable like any other; leaving the Team is the Teams page's job, not this table's.

#### Scenario: The section stays hidden when there are no subscriptions

- **WHEN** the user subscribes to no Topics they do not own
- **THEN** the subscriptions accordion does not render

#### Scenario: Each row names the Topic owner

- **WHEN** the subscriptions table renders
- **THEN** every row shows the name of the user who owns that Topic

#### Scenario: Deactivating cascades Emails off but keeps the row

- **WHEN** the user switches a subscription row's Active off
- **THEN** the subscription endpoint deactivates the row and turns its Emails switch off, and the row stays in the table

#### Scenario: Reactivating does not restore Emails

- **WHEN** the user switches a deactivated row's Active back on
- **THEN** the row reactivates and its Emails switch stays off until the user turns it on separately

#### Scenario: Delete asks first, and is the only thing that removes a row

- **WHEN** the user activates a subscription row's delete button
- **THEN** a confirmation dialog appears, and the row is permanently removed only on confirming — unlike switching Active off, which only deactivates it

#### Scenario: Reactivating an invite subscription says findings start from the next scan

- **WHEN** the user switches Active back on for a subscription to an invite Topic
- **THEN** they are told findings appear after the Topic's next scan

#### Scenario: Reactivating a public subscription says nothing extra

- **WHEN** the user switches Active back on for a subscription to a public Topic
- **THEN** no next-scan disclaimer appears, since a public Topic's existing findings are already visible

#### Scenario: A team-held subscription stays the member's own

- **WHEN** a row's subscription was written by a team join
- **THEN** its switches work like any other row's, and deleting it does not remove the member from the Team

### Requirement: Deleting a subscription ends invite access too

Deleting a subscription SHALL also remove the caller's invite to that Topic, so that Delete is a complete unsubscribe: the user loses the access the invite granted, and the Topic SHALL NOT reappear as an open invitation on the owner's Activity page. Re-entry SHALL require a fresh invite from the Topic owner.

Deactivating SHALL NOT remove the invite, which is what keeps a deactivated subscription reactivatable.

#### Scenario: Delete removes the invite alongside the subscription

- **WHEN** the user deletes their subscription to an invite Topic they were invited to
- **THEN** both the subscription and the invite are removed, and the owner's invitations table no longer lists that address

#### Scenario: Delete ends access to an invite Topic

- **WHEN** the user deletes their subscription to an invite Topic and then opens that Topic
- **THEN** access is rejected, since neither an invite nor a subscription grants it any longer

#### Scenario: Deactivating leaves the invite in place

- **WHEN** the user switches a subscription's Active off on an invite Topic
- **THEN** the invite remains, and the row stays listed and reactivatable

### Requirement: The topics table counts the emails a topic sent

Every email a Topic sends that Resend accepts — a scan delivery, a manual-scan report, an invitation — SHALL be recorded as one send row for that Topic with its recipient's user id, null for an invitee with no account. A send Resend refuses or that is skipped SHALL record nothing, so the log only says what actually went out. A deleted Topic's send rows go with it, and a closed recipient account leaves the row without naming anyone.

#### Scenario: A user checks their email deliveries for the month

- **WHEN** a Topic owner reads their Activity page
- **THEN** the topics table SHALL carry a sortable `Emailed` column beside the Emails toggle: the sends the Topic's owner received this month, on the same month grain as Brews and Cost, with a tooltip saying so and its sum on the totals line as `N sent`. A send to anyone else — a subscriber's scan delivery, an invitation, a report to an admin who ran the scan — stays in the log and out of the column. The column SHALL stay a count and the Emails cell a control, never merged into one cell. The admin page's per-user subtable shows the same column through the same table.

Every totals-row figure on the page's tables SHALL carry its noun, so a footer reads without its headers: `16 brews`, `0 followers`, `300 read`, `182 kept`, `4 invited`, `1 subscribed`. A toggle column's total SHALL read as its on-share of the rows — `N/M on` under Emails, `N/M active` on the subscriptions table — and the topics totals line also counts `N public` under Visibility beside the existing `N daily` under Schedule. Money keeps its bare dollar figure, which labels itself.

#### Scenario: An accepted send to the owner counts

- **WHEN** a scan email or manual-scan report to the Topic's owner is accepted by Resend
- **THEN** the Topic's Emailed count for the month rises by one

#### Scenario: A send to somebody else is logged but not counted

- **WHEN** a scan email reaches another subscriber, an invitation reaches an invitee, or a report reaches an admin who ran the scan
- **THEN** the send is recorded with its recipient and the Emailed count is unchanged

#### Scenario: A refused send does not count

- **WHEN** Resend refuses a send, or the send is skipped for missing configuration
- **THEN** the Emailed count is unchanged

#### Scenario: The totals line sums the column

- **WHEN** the topics table renders with topics that emailed this month
- **THEN** the totals line shows the sum of every topic's Emailed count as `N sent`, not just the visible page's, with `N public` under Visibility and `N on` under Emails

### Requirement: The page says whose it is and goes read-only when it is not the reader's

The Activity page SHALL carry an identity row under its heading — the subject's avatar and username, linking to their profile — and the payload SHALL name whose activity it holds. The Account page SHALL carry the same row.

#### Scenario: An admin views another account

- **WHEN** an admin opens another user's page
- **THEN** the admin SHALL get every figure and table read-only with the email and active toggles disabled, the delete and withdraw controls absent, the empty-state calls to action replaced with plain lines, and the account page's portal buttons and settings absent, since every one of those controls only ever acts on the caller's own rows.

The invitations table's Invitee cell SHALL show the invitee's avatar and username once the invited address has an account — opening their profile in a new tab, tooltip `<username>'s profile` — and the bare address until then.

#### Scenario: The identity row names the subject

- **WHEN** an admin opens another user's Activity or Account page
- **THEN** the heading carries that user's avatar and username, linking to their profile

#### Scenario: A foreign page has no live controls

- **WHEN** an admin reads another user's Activity page
- **THEN** every toggle is disabled and no delete, withdraw, or create control renders

#### Scenario: An invitee with an account shows as themselves

- **WHEN** an invited address belongs to an account
- **THEN** its row shows that user's avatar and username, opening their profile in a new tab

### Requirement: Topic invitations render in their own accordion, received first

An invitations accordion, titled "Your topic invitations", SHALL hold both directions of the user's Topic invitations, and SHALL render only when either list is non-empty. Received invitations render first, each with the Topic, who invited them, when, and accept and decline buttons — accepting does exactly what accepting the invitation's token does, and declining stamps the row, drops it from both directions' lists, and notifies nobody.

#### Scenario: A sender reviews invitations

- **WHEN** a user has sent invitations
- **THEN** their sent invitations SHALL appear below any received invitations, one row per invitation. Each row SHALL include the topic link, the invitee, the date of the invitation, a Followed column holding the date the invitee subscribed or Pending when they have not, and an Active toggle that withdraws the invitation, in the sent-invitations table the Teams page shares. Sorting by that column SHALL order by date, with every pending row sorting ahead of every date: last when descending and first when ascending. A footer SHALL total how many were invited and how many subscribed. The row identity, the withdraw target, and the query widen to cover username rows; declined rows leave the list while their stamp survives for reputation.

The invitee cell SHALL render the identifier the sender used — the address for an email invitation, the username for a username one — gaining the avatar and profile link whenever the invitee has an account, as invitee cells do today.

Withdrawing a sent invitation SHALL ask for confirmation, and SHALL remove that invitee's subscription along with the invitation, so the invitee loses the access both granted. Owner only.

#### Scenario: The section stays hidden when the user has sent no invitations

- **WHEN** the user has no pending received invitations and has sent none
- **THEN** the invitations accordion does not render

#### Scenario: Received invitations answer from the page

- **WHEN** the user accepts one received invitation and declines another
- **THEN** the accepted one subscribes them exactly as acceptance would, the declined one leaves the section with its row stamped, and the senders are not notified of the decline

#### Scenario: An unanswered invitation reads as pending

- **WHEN** an invited address or user holds no subscription to that Topic
- **THEN** its Subscribed cell reads pending

#### Scenario: An accepted invitation shows the date it subscribed

- **WHEN** an invited address or user holds a subscription to that Topic
- **THEN** its Subscribed cell shows the date they subscribed

#### Scenario: Pending sorts to one end, following the direction

- **WHEN** the user sorts by the Followed column descending
- **THEN** the answered invitations order newest first and every pending row sits below them, and reversing the sort brings the pending rows to the top

#### Scenario: Each row shows the identifier the sender used

- **WHEN** the table holds an email invitation and a username invitation side by side
- **THEN** one renders the address and the other the username, in one table with one column convention

#### Scenario: An invitee without an account is still listed

- **WHEN** an invited address has no user account yet, since an email invite names an address instead of a user
- **THEN** the row still renders, and its Subscribed cell reads pending

#### Scenario: Withdrawing an invitation revokes the subscription too

- **WHEN** the owner deletes an invitation whose invitee had subscribed
- **THEN** the invitation and that invitee's subscription are both removed, and the invitee loses access to the Topic

#### Scenario: Only the Topic owner may withdraw an invitation

- **WHEN** a user who does not own the Topic asks to withdraw one of its invitations
- **THEN** the request is rejected

#### Scenario: The footer totals both counts

- **WHEN** the sent invitations table renders
- **THEN** its footer reports how many invitations were sent and how many of those invitees subscribed

### Requirement: A waiting topic invitation shows as a badge on the Activity row, the Activity title, the avatar, and the tab title
The Activity menu item and page title SHALL count the signed-in user's pending Topic invitations. The web tab title,
header avatar, mobile menu button and app icon SHALL include those invitations in the total unread count. Both clients
SHALL use the same poll and query. The app SHALL clear its icon badge for visitors and on sign-out.

#### Scenario: Several types of update are waiting

- **WHEN** a destination has several kinds of update
- **THEN** it SHALL show one filled badge with their combined count
- **AND** the header avatar and mobile menu button SHALL include unread chats, unread notes and pending invitations
- **AND** the Profile row and profile avatar SHALL include Topic chats and notes
- **AND** the Teams row and Teams title SHALL include Team chats and notes
- **AND** a Topic or Team badge SHALL include that page's chats and notes
- **AND** the badge SHALL open chat first for a waiting chat mention, otherwise the mentions list or page
- **AND** the details SHALL group chats, Comment Mentions, notes and invitations in order under separate headings
  with bold names for users, Topics, Teams and notes

#### Scenario: The menu and table agree on pending invitations

- **WHEN** the app reads the pending count
- **THEN** the badge poll and `GET /api/invites/topics/pending` SHALL use the same query as the Invited rows
- **AND** the details SHALL show the first four invitations as bullets reading "{user} invited you to follow {topic}"
  and count any others
- **AND** the app SHALL refresh the count immediately after the user accepts or declines an invitation on Activity

#### Scenario: The user finds an invited Topic on Activity
- **WHEN** the user opens Activity on the web or in the app
- **THEN** each Invited row counts its own invitation once beside the Topic name, even before the next badge poll
- **AND** other updates for that Topic share the same badge
- **AND** a hover or long press names the sender and the Topic, even when the sender differs from the owner

#### Scenario: An admin checks someone else's invitations
- **WHEN** an admin views another user's Activity page
- **THEN** an Invited row shows its status without counting that invitation as the admin's own

#### Scenario: An answer fails to reach the server
- **WHEN** a user tries to accept or decline an invitation while offline
- **THEN** the invitation stays visible with its count and the user sees an error

#### Scenario: An invitation arrives while the user is elsewhere
- **WHEN** a user with no waiting invitation is invited to a topic and the badge poll next runs
- **THEN** the Activity row and the Activity title show a count of 1, the avatar badge and the tab title's leading count
  rise by 1, and the tooltip reads "{inviter} invited you to follow {topic}" with both names bold

#### Scenario: Answering the invitation clears it
- **WHEN** the user accepts or declines that invitation on the Activity page
- **THEN** the count drops before the next poll, and the avatar badge and the tab title's count drop with it

#### Scenario: A visitor has no badge
- **WHEN** a request for the waiting invitations arrives with no session
- **THEN** it is rejected with 401 and no badge shows

#### Scenario: An invitation waits in the app
- **WHEN** a user of the mobile app is invited to a topic and the badge poll next runs
- **THEN** the menu button, the Activity item, and the Activity title show a count of 1, the app icon's badge rises
  by 1, and a long press on the badge reads "{inviter} invited you to follow {topic}" under an "invitations"
  heading

### Requirement: Activity shows offers of a transfer

Activity SHALL list the open offers that name the signed-in person and the end of each offer that they made, on web and
mobile. The count beside Activity SHALL include an offer until it is opened or ends, and the end of an own offer until
the sender has seen it. An entry SHALL open the page of the offer.

#### Scenario: An offer waits

- **WHEN** a person with an open offer opens the app
- **THEN** the count includes it, and its entry opens the takeover page

#### Scenario: An offer was taken over

- **WHEN** the recipient accepts
- **THEN** the sender's Activity says who took over which Inspection, until they have seen it

#### Scenario: An address without a proof

- **WHEN** an offer names an address that the account hasn't verified
- **THEN** Activity doesn't show it
