# subscription-billing Specification

## Purpose
TBD - created by archiving change add-authz-plans-billing. Update Purpose after archive.

## Requirements

### Requirement: A Billing Subscription maps a provider's subscription to a plan and derives the user's plan

The system SHALL persist a `billing_subscriptions` row for a user's active paid subscription, with the user, the
provider that bills it (Stripe, the App Store, or Google Play), the provider's customer id and subscription id, plan,
status, and current period end. A Stripe row holds the Stripe customer and subscription ids; a store row holds the
purchase processor's original app user id and the store's latest transaction id. The user's current plan SHALL be
derived from their active billing subscription; a user with no active row SHALL be `free`. `users.plan` SHALL be a
projection kept in sync from the providers' webhooks and the store sync so the gate and quota reads stay a single row.
The Billing Subscription noun SHALL be distinct from the topic `Subscription` (subscriber ↔ Topic).

#### Scenario: No active row means free
- **WHEN** a user has no active `billing_subscriptions` row
- **THEN** their derived plan is `free` and `users.plan` reads `free`

#### Scenario: An active subscription sets the plan
- **WHEN** a user has an active `billing_subscriptions` row for `plus`
- **THEN** their derived plan is `plus` and `users.plan` mirrors it

#### Scenario: A store row names its provider

- **WHEN** a user's plan was bought in the App Store
- **THEN** their row's provider is the App Store, and the web and the app both read the plan from `users.plan`

### Requirement: Checkout runs through Stripe Checkout and the Customer Portal, with Link enabled by Dashboard toggle

On the web, upgrades SHALL run through a Stripe Checkout Session for the target plan's price, and subscription
management (payment method, cancel) SHALL run through the Stripe Customer Portal. Link — including Link Instant Bank
Payments at the lower bank rate — SHALL be enabled as a Stripe Dashboard payment-method toggle, not a code path, so the
integration stays Stripe Billing subscriptions, webhooks, and the Customer Portal. The mobile app SHALL never open
Stripe Checkout or the Customer Portal; it sells through the stores.

#### Scenario: Upgrading opens Checkout for the plan price
- **WHEN** a signed-in user chooses to upgrade to a paid plan on the web
- **THEN** the app creates a Stripe Checkout Session for that plan's price and redirects the user to it

#### Scenario: Managing billing opens the Customer Portal
- **WHEN** a Stripe subscriber chooses to manage billing on the web
- **THEN** the app opens the Stripe Customer Portal for their customer

### Requirement: Stripe webhooks are the source of truth for subscription state
A Stripe webhook endpoint SHALL verify the Stripe signature and reject unsigned or invalid events with a 400. On
subscription lifecycle events it SHALL create, update, or clear the user's `billing_subscriptions` row and its
`users.plan` projection. If the event changes the user's plan, or the user's LiteLLM key has a max budget that differs
from the user's budget or cannot be read, it SHALL resize the user's LiteLLM key budget to the plan's monthly backstop
(or the per-user override if set). An event that leaves the plan as it was, such as a renewal at each billing date,
with a key whose max budget matches, SHALL keep the key, so the key's spend keeps counting the whole month and resets
only with the monthly budget reset. A verified event that could not be applied, such as during a database outage, a
key resize that still fails after its retries, and any event while the webhook secret is unset, SHALL get a 500, so
Stripe resends it within its retry period, and an event past that period needs a manual resend from the Stripe
dashboard. Both a rejection and a failure SHALL be reported.

#### Scenario: A completed checkout activates the plan
- **WHEN** a valid subscription-active webhook (for example `checkout.session.completed`) arrives for a user
- **THEN** their `billing_subscriptions` row and `users.plan` reflect the purchased plan and their key budget is resized
  to it

#### Scenario: A cancellation reverts to free
- **WHEN** a valid subscription-cancelled webhook arrives
- **THEN** the active row is cleared, `users.plan` becomes `free`, and the key budget is resized to the free backstop

#### Scenario: A renewal on the same plan keeps the key
- **WHEN** a valid subscription-updated webhook arrives for a user and names the plan the user is already on
- **THEN** the `billing_subscriptions` row is updated and the user's LiteLLM key is kept, with its spend this month

#### Scenario: A renewal reissues a key whose budget is stale
- **GIVEN** a user whose plan changed while the key resize failed, so the key keeps the old plan's max budget
- **WHEN** a valid subscription-updated webhook arrives that names the plan the user is already on
- **THEN** the user's LiteLLM key is reissued at the plan's budget

#### Scenario: An unsigned webhook is rejected
- **WHEN** a request to the webhook endpoint fails Stripe signature verification
- **THEN** the endpoint responds 400, writes nothing, and reports the rejection

#### Scenario: A verified event that fails to apply is retried
- **WHEN** a correctly signed subscription event arrives while the database is unreachable
- **THEN** the endpoint responds 500 and reports the failure, and Stripe resends the event within its retry period

#### Scenario: An unset webhook secret is a failure, not a rejection
- **WHEN** an event arrives while `STRIPE_WEBHOOK_SECRET` is unset
- **THEN** the endpoint responds 500 and reports the failure, Stripe resends the event within its retry period, so the
  event applies if the secret is set inside that period, and an event past that period needs a manual resend from the
  Stripe dashboard

### Requirement: Metered manual-scan overage makes the daily limit soft only with a card on file

When a user has a card on file **and their subscription includes the metered overage price**, the daily scan limit SHALL
be soft: each manual Scan beyond the plan's daily scan limit SHALL be allowed and reported to Stripe as a usage record
for per-update billing. Otherwise the limit SHALL be a hard limit and the api SHALL reject manual Scans beyond it.

Only a Stripe subscription can include that price. Whether overage can be billed SHALL derive from one shared rule over
the row's provider, billing interval, and card on file, read by the quota check and the account page alike, so a store
subscription's limit is always hard.

A manual Scan the user stopped SHALL NOT be reported as a usage record, because a stopped Scan gives its daily scan back
and so no longer exceeds the limit the overage bills for. The dollars it spent before the stop SHALL still count against
the user's monthly budget.

Only a monthly subscription has that price, because Stripe rejects a subscription whose prices disagree about their
billing interval. The subscription SHALL record its billing interval, and whether overage can be billed SHALL derive
from it instead of being stored as a second flag that could disagree.

The recorded interval SHALL be read from the prices the Stripe subscription actually has, not from the metadata stamped
on it at checkout. Changing plan in the Customer Portal swaps the price and leaves our own metadata untouched, so the
stamp goes stale the moment a subscriber switches — holding a yearly subscriber to monthly limits, or leaving a
subscriber who moved back to monthly with a limit that can no longer be softened. Because the metered overage price
always bills monthly, a subscription SHALL count as yearly when any of its prices does. An event with no prices SHALL
fall back to the stamped interval, and one with neither SHALL read as monthly.

#### Scenario: A card on file bills the overage
- **WHEN** a monthly subscriber with a card on file makes a manual Scan beyond their daily limit
- **THEN** the Scan is allowed and a usage record is reported to Stripe

#### Scenario: A stopped overage Scan is not billed
- **GIVEN** a monthly subscriber with a card on file whose manual Scan beyond their daily limit is running
- **WHEN** they stop it
- **THEN** no usage record is reported to Stripe

#### Scenario: No card keeps the cap hard
- **WHEN** a user with no card on file reaches their daily limit
- **THEN** further manual Scans are rejected

#### Scenario: A yearly subscription has no soft limit
- **GIVEN** a yearly subscriber with a card on file
- **WHEN** they reach their daily scan limit
- **THEN** further manual Scans are rejected, because there is no metered price for the usage to bill against

#### Scenario: The interval is the stored fact
- **WHEN** the webhook records a subscription
- **THEN** it stores the billing interval, and overage-billability is derived from it instead of stored alongside it

#### Scenario: A plan changed in the portal is recorded at its new interval
- **GIVEN** a subscriber who checked out monthly and then switched to yearly in the Customer Portal
- **WHEN** the webhook records the subscription
- **THEN** it reads yearly from the subscription's price, not monthly from the stamp checkout left behind

#### Scenario: A monthly subscription carrying its overage price reads as monthly
- **WHEN** the webhook records a monthly subscription holding both its plan price and the metered overage price
- **THEN** it reads as monthly, since neither price is yearly

#### Scenario: An event with no prices falls back to the stamp
- **WHEN** the webhook records a subscription whose payload has no price items
- **THEN** it reads the interval stamped at checkout, and reads monthly when there is no stamp either

#### Scenario: A store subscription never bills overage

- **WHEN** a monthly store subscriber reaches their daily scan limit
- **THEN** further manual Scans are rejected, and the account page shows no "billed by the scan" line

### Requirement: Metering and dunning are surfaced to the user
The UI SHALL show the user their scan usage against the daily limit and any metered overage, SHALL show their monthly
spend against their effective budget with chat spend, scan spend, and podcast episode spend rendered as distinct
segments of one bar, and SHALL surface a past-due / dunning state when a payment fails, with a path to update payment:
the Customer Portal for a Stripe subscription, and the store's subscription management page for a store subscription.

#### Scenario: Usage shows against the limit
- **WHEN** a subscribed user views their billing state
- **THEN** the UI shows scan usage against the daily limit and any billed overage

#### Scenario: Chat spend reads apart from scan spend
- **WHEN** a user with both chat spend and scan spend this month views their account page
- **THEN** the spend bar shows the two as distinguishable colored segments against one budget total

#### Scenario: Podcast Episode spend reads apart from scan and chat spend
- **WHEN** a user with podcast episode spend this month views their account page
- **THEN** the spend bar shows it as its own segment against the same budget total

#### Scenario: A past-due subscription prompts dunning
- **WHEN** a Stripe subscriber's subscription is past due after a failed payment
- **THEN** the UI surfaces the dunning state with a link to the Customer Portal

#### Scenario: A store subscriber's payment fails

- **WHEN** a store subscriber's subscription is in its billing grace period
- **THEN** both apps show the failed-payment notice, and its Update opens the store's subscription management page

### Requirement: Plan keys are free, plus, premium, and enterprise end to end
Use the same plan keys in checkout, the plan enum and entitlements. Map each subscription from configured price IDs alone. Product names and metadata SHALL NOT determine tier, interval or payer. A missing or ambiguous setting SHALL log a warning and disable the affected checkout while leaving the plans page available.

#### Scenario: A Stripe price maps to a plan enum value
- **WHEN** a Stripe price is resolved to a plan
- **THEN** it maps to exactly one of `free`, `plus`, `premium`, `enterprise`, `enterpriseGrowth`, `enterpriseScale`, matching the `plan` enum

#### Scenario: The Enterprise plan has one key
- **WHEN** a user buys the Enterprise plan
- **THEN** the `billing_subscriptions` row, `users.plan`, and the gate all read
  `enterprise`

### Requirement: A plan card describes its limits in scans, beside its coffee fund

Free, Plus and Premium cards SHALL list Topics, daily Topics, manual scans per day, monthly coffee fund, approximate monthly scans and podcast access in order. Divide the budget by average scan cost and round up to tens. Free says “Short podcast for latest brew only”. Plus and Premium say “Full podcasts for every brew”. Each Enterprise tier lists inspections and both prices, with its monthly coffee fund last and no scan total.

#### Scenario: A card reads in scans

- **WHEN** the free, plus, or premium card renders
- **THEN** it lists topics, daily-scheduled topics, manual scans a day, its coffee fund, an approximate monthly scan
  total, and its podcast line

#### Scenario: The free card

- **WHEN** the free card renders at the monthly interval for a visitor
- **THEN** it reads 1 topic, 1 on a daily schedule, 5 manual scans a day, a $2 coffee fund, and about 20 scans a month,
  and its podcast line reads "Short podcast for latest brew only"

#### Scenario: The paid cards

- **WHEN** the plus and premium cards render at the monthly interval
- **THEN** plus reads 10, 3, 15, $15, and about 150, and premium reads 25, 6, 30, $35, and about 350, and each podcast
  line reads "Full podcasts for every brew"

#### Scenario: The Enterprise card reads in its own lines

- **WHEN** the Enterprise card renders at the monthly interval
- **THEN** it shows standard and own-key prices without an
  approximate monthly scan total and no "Full podcasts for every brew" line

### Requirement: The yearly toggle marks the limits it raises

When the yearly interval is selected, the cards SHALL show that interval's limits, and SHALL mark the lines whose value actually changed.

Prepaying raises the daily-topic and manual-scan limits but not the topic limit, so without a marker a reader has to hold two states in their head and diff them. Marking the moved lines makes the benefit of prepaying visible rather than something to be noticed.

#### Scenario: The moved lines are marked

- **WHEN** a reader switches the toggle to yearly
- **THEN** the daily-topic and manual-scan lines show the yearly values and are marked as raised, while the topic-limit line is not

#### Scenario: Monthly shows no markers

- **WHEN** the toggle is on monthly
- **THEN** no line is marked, since none has moved from anything

### Requirement: The billing state carries the subscription's billing interval

The billing state the account page reads SHALL include the user's billing interval, taken from the same `billing_subscriptions` row that already resolves their daily scan limit. It SHALL NOT be stored a second time on the user row to save the read, because the interval is the stored fact overage-billability derives from and a copy is a value that can disagree with it.

A user with no subscription SHALL resolve as `monthly`, which is the key the limit lookup needs rather than a claim about how they are billed.

#### Scenario: A paid subscription reports its interval

- **WHEN** a yearly subscriber's billing state is loaded
- **THEN** it carries `yearly`, read from the same subscription row as their daily scan limit, with no additional query

#### Scenario: A free user resolves as monthly

- **WHEN** a user with no `billing_subscriptions` row has their billing state loaded
- **THEN** the interval resolves as `monthly` so the limit lookup has a key

### Requirement: The account page names a paid plan's billing interval

The account page's plan card SHALL name the billing interval alongside the plan for a paid plan, so a subscriber can read what they pay for and how often without opening the Customer Portal.

A free plan SHALL show no interval. It has no subscription, and its resolved `monthly` is a lookup default rather than a billing frequency, so naming it would state a charge the reader does not have.

#### Scenario: A paid plan names its interval

- **WHEN** a premium subscriber billed yearly views their account page
- **THEN** the plan card names both the plan and the yearly interval

#### Scenario: A free plan names no interval

- **WHEN** a free user views their account page
- **THEN** the plan card names the plan alone

### Requirement: The pricing page opens at the reader's own billing interval

The pricing page's monthly/yearly toggle SHALL open at the signed-in user's billing interval, so a subscriber sees the prices and limits they are actually on rather than having to find their own row.

A visitor and a free user SHALL open at monthly, which is already correct for them, and the page SHALL NOT read billing state on their behalf.

The toggle and the plan cards SHALL NOT be shown at one interval and then moved to another once the reader's interval is known. On a page whose content is prices, a card that changes after it is read is worse than one that arrives a moment later, and a toggle that is live before the interval lands can take a reader's click and then overwrite it.

#### Scenario: A yearly subscriber opens on yearly

- **WHEN** a yearly subscriber opens the pricing page
- **THEN** the toggle is on yearly and the cards show yearly prices and limits without the reader touching it

#### Scenario: A visitor opens on monthly

- **WHEN** a signed-out visitor opens the pricing page
- **THEN** the toggle is on monthly and no billing state is requested

#### Scenario: A free user opens on monthly

- **WHEN** a signed-in free user opens the pricing page
- **THEN** the toggle is on monthly and no billing state is requested

#### Scenario: The toggle and cards do not move after paint

- **WHEN** a paid subscriber opens the pricing page and their interval has not yet loaded
- **THEN** the toggle and the cards are withheld until it has, rather than rendering at monthly and switching

### Requirement: A pricing card is the current plan only at the matching interval

A pricing card SHALL be marked as the reader's current plan only when both the plan and the billing interval match their
subscription. The same plan at the other interval is a different price, different limits, and a different subscription,
so marking it current would name something the reader is not on.

A signed-in reader SHALL see no badge on a card that is not their exact subscription. The recommendation badge is for a
visitor choosing a plan, and reads as advice to someone who has already chosen.

A card whose plan matches at a non-matching interval SHALL offer the management action every other card offers a paying
user, instead of an inert current-plan control: the Customer Portal for a Stripe subscriber on the web, the store's
management page for a store subscriber on the web, and the store's plan switch for a store subscriber on the app.

#### Scenario: The matching card is marked current

- **WHEN** a premium-yearly subscriber views the pricing page with the toggle on yearly
- **THEN** the premium card is badged as their current plan and its action is inert

#### Scenario: The same plan at the other interval is not current

- **WHEN** that subscriber switches the toggle to monthly
- **THEN** the premium card has no badge and its action opens the Customer Portal

#### Scenario: A signed-in reader sees no recommendation badge

- **WHEN** a signed-in user views a card that is not their current subscription
- **THEN** the card has no badge at all

#### Scenario: A store subscriber's other cards on the web

- **WHEN** a store subscriber views the web's pricing page
- **THEN** the other cards' action reads Manage in the App Store or Manage in Google Play and opens the store's page

### Requirement: A user's budget period is the UTC calendar month

A user's key budget SHALL reset on the first of every month at midnight UTC, the same boundary the monthly spend sum
starts from, so the budget the proxy enforces and the spend the account page shows run over one window. The app SHALL
perform the reset itself by replacing the user's key with a fresh one at their current budget and retiring
the old one, the replacement a plan change or a budget override already makes. A key SHALL NOT have a
`budget_duration`, so the proxy has no window of its own. It SHALL keep its `max_budget`, so spend can never run past
the budget between resets.

The user's row SHALL record when their current key was created, and a key created before the start of the current
month SHALL be replaced. A key created during the month, by signup or by any other replacement, SHALL be kept until the
next
first.

The replacement SHALL be done by the reset job, run on its own schedule once a day shortly after midnight UTC and never
inside the scheduled sweep, so replacing every user's key on the first holds up no Scan. The job SHALL replace keys
with bounded concurrency, several at a time against the proxy and never all at once, and each user's replacement SHALL
be its own attempt: a failure is reported, the remaining users are still replaced, and that user is tried again by the
next day's reset. The job SHALL take its own database lease, the same kind the sweep takes, so two overlapping resets
cannot
replace a key twice. The job's summary SHALL count how many keys it replaced and how many replacements failed. A key the
job has not yet replaced keeps working until its budget is spent, so the sweep never waits on the job.

#### Scenario: A key from last month is replaced on the first

- **WHEN** the first reset of a month finds a user whose key was created in the previous month
- **THEN** the user has a fresh key at their budget, its spend at zero, the old key is retired, and the row
  records the new key's time

#### Scenario: A key replaced mid-month is replaced again on the first

- **WHEN** an admin's budget override replaced a user's key on the 25th
- **THEN** the first reset of the next month replaces it again, since the period is the month and not the key's age

#### Scenario: A key created this month is kept

- **WHEN** a user signed up on the 3rd
- **THEN** no reset that month replaces their key, and the first reset of the next month does

#### Scenario: A failed replacement is retried

- **WHEN** the proxy rejects a replacement for one user
- **THEN** that user's row still shows last month's key time, the failure is reported, and the next day's reset tries
  again

#### Scenario: The reset holds up no Scan

- **WHEN** the reset job replaces ten thousand keys on the first
- **THEN** the sweeps that run meanwhile dispatch Scans on whatever key each owner holds, fresh or not

#### Scenario: A second reset replaces nothing twice

- **WHEN** a reset starts while another holds the lease
- **THEN** it exits having replaced no key

### Requirement: Plus costs $20 a month and premium $40, with $15 and $35 budgets

The plans catalog SHALL price plus at $20 a month and premium at $40 a month, and yearly billing SHALL stay ten times
the monthly price, so $200 and $400 a year. The monthly budget SHALL be $15 on plus and $35 on premium. Free's price,
the daily Topic limits, the daily scan limits, and metered overage SHALL NOT change. The pricing page, the Plans and
limits docs page, and the homepage's structured data SHALL show the catalog's prices. Checkout SHALL charge the Stripe
Price that the plan and interval's `STRIPE_PRICE_*` value names. A user's key SHALL take the new budget the next time it
is replaced: at the monthly reset, a plan change, or a budget override.

#### Scenario: The pricing page shows the new prices

- **WHEN** the plus and premium cards render at the monthly interval
- **THEN** plus reads $20 a month and premium reads $40 a month

#### Scenario: Yearly stays ten times monthly

- **WHEN** the plus and premium cards render at the yearly interval
- **THEN** plus is billed $200 a year and premium $400 a year

#### Scenario: An existing key takes the new budget at the monthly reset

- **GIVEN** a plus user whose key was created before the change with a $10 budget
- **WHEN** the monthly reset replaces their key
- **THEN** the new key's budget is $15

#### Scenario: Free does not change

- **WHEN** the free card renders
- **THEN** it reads $0, and its Topic and scan limits are the ones it had before

### Requirement: Monthly spend is the sum of scan, chat, podcast episode, and Inspection spend

The account meter and all manual scan, chat, voice, Podcast Episode and Inspection gates and cutoffs SHALL use recorded platform spend for the UTC month. Sum Scans, chat turns including voice, Podcast Episodes and Inspections. Exclude customer-paid model charges and the entire free Quality read and media. Count an inspection’s podcast and video once under Podcast Episodes. Retain inspection costs after Topic deletion.

#### Scenario: Chat spend counts toward the monthly budget

- **WHEN** a user has recorded chat turn cost this month
- **THEN** that cost is included in the monthly spend figure that the manual-scan gate reads

#### Scenario: A budget spent on Scans stops chat

- **WHEN** a user's Scan cost alone reaches their monthly budget
- **THEN** further chat turns are rejected

#### Scenario: Podcast Episode spend counts toward the monthly budget

- **WHEN** a user has recorded Podcast Episode cost this month
- **THEN** that cost is included in the monthly spend figure that the chat gate and the account meter read

#### Scenario: Voice spend counts as chat spend
- **WHEN** a user's recording is transcribed and the reply is spoken
- **THEN** the monthly spend sum rises by both, read by every gate alike

#### Scenario: Inspection spend counts toward the monthly budget

- **WHEN** an Inspection that bills a user has recorded cost this month
- **THEN** that cost is included in the monthly spend figure that every gate and the account meter read for that user

#### Scenario: An Inspection's podcast episode counts as Podcast Episode spend

- **GIVEN** an Inspection that cost 2100 cents, whose podcast episode and topic video cost 240 cents
- **WHEN** the owner's monthly spend is read
- **THEN** it rises by 2340 cents, with 2100 as Inspection cost and 240 as Podcast Episode cost

#### Scenario: A deleted inspection Topic's cost stays in the month

- **GIVEN** an owner whose Inspection cost 2100 cents this month
- **WHEN** the owner deletes the inspection Topic
- **THEN** the owner's monthly spend still includes the 2100 cents

#### Scenario: A budget spent on Inspections stops chat

- **WHEN** a user's Inspection cost reaches their monthly budget
- **THEN** further chat turns are rejected

### Requirement: A guard keeps purchase paths out of the app's reach

Preflight SHALL fail when the mobile app reaches the web's checkout or portal capability, through its own imports or
the shared packages. It SHALL fail when a module the app reaches contains a plans path or a purchase label without
reading the storefront purchase rules, except the exceptions the guard lists with a reason: the modules that map,
route, or return to the Plans screen. The failure SHALL name the file and what to import.

#### Scenario: An app file regains a purchase link

- **WHEN** a file under `apps/mobile` gains a plans link and reads no storefront rules
- **THEN** preflight fails and names the file

#### Scenario: A listed exception passes

- **WHEN** the modules that map and route to the Plans screen are the only plans paths the app reaches outside the
  rules' readers
- **THEN** preflight passes

#### Scenario: A rules reader passes

- **WHEN** an app file names the plans path and reads the purchase offers from the storefront rules
- **THEN** preflight passes

### Requirement: The budget reset stops once it loses its lease

The budget reset SHALL run under the same kind of job lease the sweep takes, under its own job name. It SHALL check the
lease's abort signal before each user's key replacement, so a reset whose lease expired or was taken over replaces no
further key. A reset that stops this way SHALL exit non-zero, and the keys it did not reach SHALL stay due for the next
day's reset.

#### Scenario: A reset that lost its lease replaces no further key

- **WHEN** a reset's lease renewal fails while users are still due
- **THEN** no further key is replaced, the job exits non-zero, and the next day's reset replaces the keys still due

### Requirement: A plan card states its hot takes per podcast

The free, plus, and premium cards SHALL each list one line after its podcast line that states how many Comments the
plan shares with Carl and Vienna per Podcast Episode. The free card SHALL read "3 hot takes per podcast", and the Plus
and Premium cards SHALL read "5 hot takes per podcast". The numbers SHALL come from the same constants that set a
Topic's share shared comment slots. The line SHALL show on the web and in the mobile app. The Enterprise card SHALL
list no such line, because its first line reads "Everything in Premium".

#### Scenario: The free card

- **WHEN** the free card renders
- **THEN** the line after its podcast line reads "3 hot takes per podcast"

#### Scenario: The paid cards

- **WHEN** the Plus and Premium cards render
- **THEN** each reads "5 hot takes per podcast" after its podcast line

#### Scenario: The card and the shared comment slots agree

- **WHEN** the shared comment slot counts change in the contracts
- **THEN** the plan card lines and a Topic's shared comment slot count change with them

#### Scenario: The Enterprise card lists no Comments line

- **WHEN** the Enterprise card renders
- **THEN** none of its eight lines states a number of Comments per Podcast Episode

### Requirement: A plan card states its image regenerations a month

The free, plus, and premium cards SHALL each list one line stating how many topic image regenerations the plan allows
a month, 2 on free, 15 on plus, and 30 on premium, and the plans documentation SHALL carry the same row. The Enterprise
plan SHALL allow premium's 30 a month. Its card SHALL list no such line, and the plans documentation's row SHALL
show 30 for it. A user's monthly spend SHALL include their recorded topic image render costs.

#### Scenario: The cards show the limit

- **WHEN** a reader opens the plans page
- **THEN** the free card reads 2 image regenerations a month and the premium card reads 30

#### Scenario: The Enterprise card lists no image regenerations line

- **WHEN** a reader opens the plans page
- **THEN** none of the Enterprise card's eight lines states image regenerations, and a user on the Enterprise plan
  is allowed 30 a month

### Requirement: An admin plan change grants a plan through the billing projection

An admin plan change SHALL write a `billing_subscriptions` row with the `admin` provider through the same projection the
providers' webhooks use, so `users.plan`, the sessions, the topic limit, the full podcast episodes, and the LiteLLM key
budget change together. The row SHALL have no period end. Each admin plan change SHALL be logged in
`admin_plan_changes` with the user, the admin, the plan, and when.

#### Scenario: An admin plan change sets the plan and resizes the key

- **WHEN** an admin changes a free user's plan to premium
- **THEN** the user's plan reads premium, their LiteLLM key is reissued at the premium budget, and an
  `admin_plan_changes` row records the admin

#### Scenario: A billed user is rejected

- **WHEN** an admin changes the plan of a user who has an active Stripe or store subscription
- **THEN** nothing is written and the user keeps the plan they pay for

#### Scenario: A subscription replaces an admin plan change

- **WHEN** a user with an admin plan change subscribes through Stripe
- **THEN** the Stripe row replaces the admin billing row without a conflict report, and the user's plan follows the
  subscription

#### Scenario: An admin plan change to the free plan clears the admin plan change

- **WHEN** an admin changes the plan of a user with an admin plan change to the free plan
- **THEN** the admin billing row is cleared and the user's plan reads free

#### Scenario: The account page names no provider for an admin plan change

- **WHEN** a user with an admin plan change opens their account page
- **THEN** the billing state names no provider

### Requirement: The Enterprise plan costs $299 a month with a $250 monthly budget

These amounts apply to standard Enterprise until any budget change is approved. The plans catalog SHALL price the `enterprise` plan at 29900 cents a month and 299000 cents a year, ten times the
monthly price. Its monthly budget SHALL be 25000 cents, one monthly budget that the user's Scans, chat, podcast
episodes, and Inspections all spend. The plans page, the Plans and limits docs page, and the homepage's structured data
SHALL show the catalog's price.

#### Scenario: The Enterprise card shows the monthly price

- **WHEN** the Enterprise card renders at the monthly interval on the web
- **THEN** it reads $299 a month

#### Scenario: Yearly is ten times monthly

- **WHEN** the Enterprise card renders at the yearly interval on the web
- **THEN** it is billed $2,990 a year

#### Scenario: A key takes the Enterprise budget

- **WHEN** a user's plan changes to `enterprise`
- **THEN** their LiteLLM key is reissued with a max budget of $250

#### Scenario: Scans and Inspections spend one monthly budget

- **GIVEN** a user on the Enterprise plan with 2000 cents of Scan cost and 2300 cents of Inspection cost this month
- **WHEN** their monthly spend is read
- **THEN** it is 4300 cents against the one 25000 cent monthly budget

### Requirement: The Enterprise plan ranks above premium and holds at least premium's limits

The `enterprise` plan SHALL have the `rank` 3, one above `premium`'s 2. Each of its
limits SHALL be at least premium's: it SHALL hold premium's Scan, team, invite, image, and Topic Post limits at both
billing intervals, with `canEmailCarl` and `canUseAiAgentApiKeys` on. Its cutoff shares are the ones that the
`monthly-budget-cutoffs` requirement "Each plan stops kinds of spend at shares of the monthly budget" states.

#### Scenario: The Enterprise plan's rank is 3

- **WHEN** the catalog is read for each plan's `rank`
- **THEN** `free` is 0, `plus` is 1, `premium` is 2, and `enterprise` is 3

#### Scenario: An Enterprise user has premium's Scan limits

- **WHEN** the catalog is read for `enterprise`
- **THEN** it allows 25 Topics, 6 daily Topics and 30 manual Scans a day at the monthly interval, and 7 daily Topics
  and 40 manual Scans a day at the yearly interval

#### Scenario: An Enterprise user has premium's team, invite, image, and Topic Post limits

- **WHEN** the catalog is read for `enterprise`
- **THEN** it has no team member limit, a link invite lets in 250 people, its daily invite base is 50, it allows 30
  image regenerations, 7 chapter picture animations, and 20 Topic Post Discussion regenerations a month, and a Topic
  Post's body holds 40 images at premium's file size

#### Scenario: An Enterprise user keeps premium's capabilities

- **WHEN** a user on the Enterprise plan emails Carl or creates an AI Agent API key
- **THEN** the gate allows both, as it does for a premium user

#### Scenario: A premium store subscription meets an Enterprise Stripe row

- **WHEN** the store sync projects a premium store subscription for a user whose Stripe row is on `enterprise`
- **THEN** the user's plan stays `enterprise`, because its rank of 3 is above premium's 2

### Requirement: The catalog holds each plan's repository limit

The plans catalog SHALL hold a `repositoryLimit` for each plan, the number of distinct repositories the user's
inspection Topics may inspect. It SHALL be 1 on `enterprise`, 3 on `enterpriseGrowth`, 10 on `enterpriseScale` and 0 on `free`, `plus`, and `premium`.

#### Scenario: The Enterprise plan allows one repository

- **WHEN** the catalog is read for `enterprise`
- **THEN** its `repositoryLimit` is 1

#### Scenario: The other plans allow none

- **WHEN** the catalog is read for `free`, `plus`, or `premium`
- **THEN** each `repositoryLimit` is 0

### Requirement: Stripe sells the Enterprise plan from two configured prices

This price pair covers standard Enterprise. Checkout SHALL charge the Stripe Price that `STRIPE_PRICE_ENTERPRISE_MONTHLY` names for a monthly Enterprise
subscription and the one that `STRIPE_PRICE_ENTERPRISE_YEARLY` names for a yearly one. The checkout request SHALL
accept every plan that Stripe sells, derived from the catalog, and SHALL reject `free`. The webhook SHALL derive Enterprise from the configured price ID.

#### Scenario: A free user buys the Enterprise plan on the web

- **WHEN** a free user presses the Enterprise card's action with the toggle on monthly
- **THEN** the api creates a Checkout Session for the price that `STRIPE_PRICE_ENTERPRISE_MONTHLY` names and
  redirects the user to it

#### Scenario: A yearly checkout uses the yearly price

- **WHEN** a free user presses the Enterprise card's action with the toggle on yearly
- **THEN** the Checkout Session's plan price is the one that `STRIPE_PRICE_ENTERPRISE_YEARLY` names

#### Scenario: The env name names the plan

- **WHEN** the api reads the price for the `enterprise` plan
- **THEN** it reads `STRIPE_PRICE_ENTERPRISE_MONTHLY` or `STRIPE_PRICE_ENTERPRISE_YEARLY`

#### Scenario: A checkout for the free plan is rejected

- **WHEN** a checkout request names `free`
- **THEN** the api rejects it and creates no Checkout Session

#### Scenario: A user with a Stripe subscription switches in the Customer Portal

- **WHEN** a user whose Stripe subscription is on premium presses the Enterprise card's action on the web
- **THEN** the Customer Portal opens, as it does from every other card for a paying user

### Requirement: A monthly Enterprise checkout includes the manual Scan overage price

A monthly Enterprise Checkout Session SHALL include the metered manual Scan overage price beside the plan's price,
as premium's does. A yearly Enterprise Checkout Session SHALL include the plan's price alone. A Stripe subscription
on the Enterprise plan SHALL follow the same overage rule as every other paid plan's.

#### Scenario: The monthly checkout has two prices

- **WHEN** a monthly Enterprise Checkout Session is created
- **THEN** its line items are the monthly Enterprise price and the metered manual Scan overage price

#### Scenario: The yearly checkout has one price

- **WHEN** a yearly Enterprise Checkout Session is created
- **THEN** its one line item is the yearly Enterprise price

#### Scenario: A monthly Enterprise user's daily Scan limit is soft

- **GIVEN** a user on the Enterprise plan through a monthly Stripe subscription with a card on file
- **WHEN** they make a manual Scan beyond their daily limit
- **THEN** the Scan is allowed and a usage record is reported to Stripe

#### Scenario: A yearly Enterprise user's daily Scan limit is hard

- **GIVEN** a user on the Enterprise plan through a yearly Stripe subscription with a card on file
- **WHEN** they reach their daily Scan limit
- **THEN** further manual Scans are rejected

### Requirement: A Stripe subscription's plan is read from its prices

The webhook SHALL read a Stripe subscription's plan from its prices. A price id that equals a configured plan price,
the `STRIPE_PRICE_*` value of a plan and a billing interval, names that plan. The metered manual Scan overage price
names no plan. If no price id equals a configured plan price, the plan SHALL be the one stamped in the subscription's
metadata at checkout. So a plan switch in the Customer Portal, which swaps the price and leaves the metadata, SHALL
change the user's plan.

#### Scenario: A Customer Portal switch from premium to Enterprise changes the plan

- **GIVEN** a user whose Stripe subscription was bought as premium, so its metadata names `premium`
- **WHEN** the Customer Portal swaps its price for the one `STRIPE_PRICE_ENTERPRISE_MONTHLY` names and the
  subscription-updated webhook arrives
- **THEN** the `billing_subscriptions` row and `users.plan` read `enterprise`, and the user's LiteLLM key is reissued
  at the Enterprise plan's budget

#### Scenario: A Customer Portal switch down changes the plan

- **GIVEN** a user whose Stripe subscription was bought as `enterprise`
- **WHEN** the Customer Portal swaps its price for a premium price and the subscription-updated webhook arrives
- **THEN** the `billing_subscriptions` row and `users.plan` read `premium`, and the key is reissued at premium's budget

#### Scenario: The overage price names no plan

- **WHEN** the webhook records a monthly subscription that holds the Enterprise monthly price and the metered manual
  Scan overage price
- **THEN** the plan reads `enterprise`

#### Scenario: A subscription with no configured plan price reads its metadata

- **WHEN** the webhook records a subscription whose price ids equal no configured plan price and whose metadata names
  `plus`
- **THEN** the plan reads `plus`

### Requirement: Plan display names come from one map

`PLAN_NAMES` in `packages/contracts/plans.ts` SHALL hold each plan's display name: "Free", "Plus", "Premium", and
"Enterprise". The plan card's title, the Feature windows table's column header, the account page's plan line, the
admin console, and the structured data's offer name SHALL read it. None of them SHALL build a name by capitalizing
the plan's key.

#### Scenario: The card's title reads Enterprise

- **WHEN** the `enterprise` plan's card renders on web or mobile
- **THEN** its title reads "Enterprise"

#### Scenario: The table's header reads Enterprise

- **WHEN** the Feature windows table renders
- **THEN** its column headers read "Free", "Plus", "Premium", and "Enterprise"

#### Scenario: The account line reads Enterprise

- **WHEN** a user on the Enterprise plan billed yearly opens their account page
- **THEN** the plan line reads "Enterprise" and "billed yearly", and never the key `enterprise`

#### Scenario: The structured data names the offer

- **WHEN** the homepage's structured data is built
- **THEN** it holds four offers, and the last is named "Enterprise" with the price 149.00 in USD

#### Scenario: The other plans' names do not change

- **WHEN** the free, plus, and premium cards render
- **THEN** their titles read "Free", "Plus", and "Premium"

### Requirement: The Enterprise card's monthly budget line is built from the catalog

The Enterprise card's last line SHALL be built from the plan's `monthlyBudgetCents`, in the same words as the other
cards' monthly budget line. It SHALL be the card's only dollar figure outside the price.

#### Scenario: The line reads the catalog's budget

- **WHEN** the Enterprise card renders with a `monthlyBudgetCents` of 25000
- **THEN** its last line reads "$250 coffee fund a month"

#### Scenario: A changed budget changes the line

- **WHEN** the catalog's `monthlyBudgetCents` for `enterprise` changes from 25000 to 26000
- **THEN** the card's last line reads "$260 coffee fund a month" with no change to the card's copy

### Requirement: Each plan's card lines are held in one list for the plan

The shared `PlanCard` SHALL draw each card's lines from a list held for each plan in
`packages/core/lib/planCards.ts`, which web and mobile both read. The free, plus, and premium lists SHALL hold the
lines those cards list today. A change to the Enterprise plan's list, as a later inspection kind makes to its
inspection lines, SHALL change no other card.

#### Scenario: Web and mobile show the same lines

- **WHEN** the Enterprise card renders on the web and in the mobile app
- **THEN** both show the same title, tagline, and eight lines in the same order

#### Scenario: A later inspection kind changes the Enterprise card alone

- **WHEN** the Enterprise plan's list changes its "Performance inspections" line
- **THEN** the free, plus, and premium cards list what they listed before

### Requirement: Enterprise tiers inherit Premium and differ by repositories and frequency

Enterprise, Enterprise Growth and Enterprise Scale SHALL rank 3, 4 and 5 and include every built inspection kind. Count
distinct active paid GitHub IDs across kinds. Free public slots are separate. Use Performance, Security, Tech Stack and
Quality in copy. Security SHALL stay disabled behind its availability flag until its findings evaluation passes.

#### Scenario: Enterprise

- **WHEN** the owner has one active repository
- **THEN** allow multiple kinds for it, with monthly Performance, Quality and Security and weekly Tech Stack

#### Scenario: Growth

- **WHEN** an owner buys Growth
- **THEN** allow three repositories and weekly frequency for all paid kinds

#### Scenario: Scale

- **WHEN** an owner buys Scale
- **THEN** allow ten repositories, weekly Performance, Quality and Tech Stack, and Security on default-branch pushes
  with weekly URL fallback

### Requirement: Changing tier or payer preserves work

Changing tier, interval or payer SHALL preserve Topics, inspections, fixes, media, repository memories and corrections. Owners SHALL choose active repositories before a downgrade below current usage.

#### Scenario: Downgrade

- **WHEN** a Growth account with three repositories chooses Enterprise
- **THEN** ask which stays active, pause all kinds on the other two and delete nothing

#### Scenario: External change

- **WHEN** a subscription webhook reduces capacity before selection
- **THEN** block excess starts until the owner chooses

#### Scenario: Upgrade or payer change

- **WHEN** the owner changes standard to own-key or upgrades
- **THEN** preserve existing data, validate billing and access and do not start paid work automatically

### Requirement: Launch prices and measured margins

Each tier SHALL have configured standard and own-key prices at both intervals. Annual prices SHALL equal ten monthly payments. Standard Enterprise stays $299 monthly and $2,990 yearly. Show a 70% gross margin target with 60% and 80% sensitivities. Monthly and annual launch prices are $299 and $2,990 for Enterprise ($149 and $1,490 with your own key), $799 and $7,990 for Growth ($399 and $3,990 with your own key), and $1,999 and $19,990 for Scale ($999 and $9,990 with your own key).

#### Scenario: Price review

- **WHEN** the measurements are complete
- **THEN** record costs, budgets, fees, sustainable limits, margins and recommended revisions without interrupting checkout or requiring another approval
- **AND** a price revision creates a new price and archives the previous price while preserving existing subscriptions

#### Scenario: Subscription selection

- **WHEN** a verified price changes through checkout or the portal
- **THEN** resolve tier, interval and payer from configured prices and keep metered extras separate

### Requirement: Verified private inspection returns open the repository picker

Every public inspection page SHALL offer “Inspect your private repo” on web. Web signup and Enterprise checkout SHALL preserve signed intent to open the authorized picker. Respect purchase restrictions on iOS and Android.

#### Scenario: Visitor conversion

- **WHEN** a visitor signs up and payment is verified
- **THEN** show the picker first with Connect GitHub inline and require confirmation before inspecting

#### Scenario: Existing customer

- **WHEN** an eligible member opens the private repository picker
- **THEN** open the picker without repeat checkout

#### Scenario: Unverified return

- **WHEN** checkout is canceled or the signed return belongs to another account
- **THEN** grant no entitlement or repository access

#### Scenario: A free inspection owner

- **WHEN** the owner selects the offer on web
- **THEN** preserve the signed intent through Enterprise checkout, then show authorized GitHub App selection without starting work

#### Scenario: Purchase restrictions on iOS and Android

- **WHEN** the owner opens the topic on mobile
- **THEN** show no checkout or portal link

### Requirement: Six plan cards share one responsive layout

Web and mobile SHALL use the same cards, Monthly and Yearly toggle and plan order. Show Free, Plus and Premium first, then Enterprise, Enterprise Growth and Enterprise Scale. Display both prices on each enterprise card. Place “Even more repos? Let's talk.” once beneath the group as a support link.

#### Scenario: Wide screen

- **WHEN** six cards fit in two rows of three
- **THEN** render that order without a fourth column

#### Scenario: Phone

- **WHEN** the viewport is 320 pixels wide
- **THEN** stack cards and allow the three Enterprise Feature windows columns to scroll horizontally under visible headers with pinned row labels and no page overflow

### Requirement: Enterprise card text follows availability

Enterprise cards SHALL lead with “Health Code Inspections”, the catalog's monthly coffee fund and the repository line.
List Performance, Security, Tech Stack and Code Quality with frequency first, then “Carl learns your codebase over time”
and “Use your own Anthropic, OpenAI, Bedrock or Vertex key”. Append “ (soon)” to Security in cards and Feature windows
until its availability flag turns on.

#### Scenario: Enterprise first lines

- **WHEN** Security is available
- **THEN** show “Carl reads your code.” below the plan name
- **AND** show “Health Code Inspections”, “$250 coffee fund a month”, “1 repo, public or private”,
  “Monthly performance inspections”, “Monthly security inspections”, “Monthly or weekly tech stack inspections” and
  “Monthly code quality inspections” as the first seven checked items in order

#### Scenario: Growth first lines

- **WHEN** Security is available
- **THEN** show “Carl reads more of your code.” below the plan name
- **AND** show “Health Code Inspections”, “$650 coffee fund a month”, “Up to 3 repos, public or private”,
  “Monthly or weekly performance inspections”, “Weekly security inspections”,
  “Monthly or weekly tech stack inspections” and “Monthly or weekly code quality inspections” as the first seven
  checked items in order

#### Scenario: Scale first lines

- **WHEN** Security is available
- **THEN** show “Carl reads all of your code.” below the plan name
- **AND** show “Health Code Inspections”, “$1,600 coffee fund a month”, “Up to 10 repos, public or private”,
  “Monthly or weekly performance inspections”, “On every push to the default branch · security inspections”,
  “Monthly or weekly tech stack inspections” and “Monthly or weekly code quality inspections” as the first seven
  checked items in order

#### Scenario: Kind enabled

- **WHEN** Security's availability flag turns on
- **THEN** remove its suffix on the cards and in Feature windows in the same release, and a rollback that turns the flag
  off marks Security again

### Requirement: Quality availability agrees across plan cards and the Feature windows table

Free, Plus and Premium cards SHALL add “1 free monthly Quality inspection for a public repo”. Feature windows SHALL show
a Quality inspections row with “1 public repo monthly” on those plans and the paid frequency on each Enterprise tier.
Explain that the free public repository allowance applies on every plan. Show Quality without a suffix, including when
new runs are paused.

#### Scenario: Compare plan cards with Feature windows

- **WHEN** Quality ships
- **THEN** show Quality without a suffix in the picker, on cards and in Feature windows. Mark Security as coming soon
  until its availability flag turns on and match the plans documentation

### Requirement: Plan cards and estimates match inspection access

The plan cards SHALL list inspections only for Enterprise plans. The setup flow SHALL show one estimate before confirmation and charge the owner’s standard inspection budget.

#### Scenario: Compare plans

- **WHEN** the reader switches billing intervals
- **THEN** show weekly Tech Stack on Enterprise plans and the plan’s monthly or weekly code quality inspections

#### Scenario: Retired offer

- **WHEN** a previously included inspection Topic exists
- **THEN** keep the report and its original cost attribution and pause future runs without a paid conversion
