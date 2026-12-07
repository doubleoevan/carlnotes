# Spec Delta

## ADDED Requirements

### Requirement: The Enterprise plan costs $299 a month with a $250 monthly budget

The plans catalog SHALL price the `enterprise` plan at 29900 cents a month and 299000 cents a year, ten times the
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

The `enterprise` plan SHALL have the `rank` 3, the highest in the catalog and one above `premium`'s 2. Each of its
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
inspection Topics may inspect. It SHALL be 1 on `enterprise` and 0 on `free`, `plus`, and `premium`.

#### Scenario: The Enterprise plan allows one repository

- **WHEN** the catalog is read for `enterprise`
- **THEN** its `repositoryLimit` is 1

#### Scenario: The other plans allow none

- **WHEN** the catalog is read for `free`, `plus`, or `premium`
- **THEN** each `repositoryLimit` is 0

### Requirement: Stripe sells the Enterprise plan from two configured prices

Checkout SHALL charge the Stripe Price that `STRIPE_PRICE_ENTERPRISE_MONTHLY` names for a monthly Enterprise
subscription and the one that `STRIPE_PRICE_ENTERPRISE_YEARLY` names for a yearly one. The checkout request SHALL
accept every plan that Stripe sells, derived from the catalog, and SHALL reject `free`. The Checkout Session SHALL
stamp `enterprise` as the plan in the subscription's metadata.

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

### Requirement: The Enterprise card lists its own eight lines

The Enterprise card SHALL have the title "Enterprise" and, right under it, the tagline "Carl reads your code." It SHALL
list eight lines in this order: "Everything in Premium", "1 repo for Health Code Inspections", "Performance
inspections", "Monthly Performance inspections", "Full podcast and film for every inspection", "Fix prompts for your
coding agent", "Unlimited team members", and the monthly budget line. It SHALL list no other line of the free, plus, and
premium cards.

#### Scenario: The card reads its eight lines in order

- **WHEN** the Enterprise card renders
- **THEN** under the tagline "Carl reads your code." it lists, in this order, "Everything in Premium", "1 repo for
  Health Code Inspections", "Performance inspections", "Monthly Performance inspections", "Full podcast and film for
  every inspection", "Fix prompts for your coding agent", "Unlimited team members", and "$250 coffee fund a month"

#### Scenario: The card has no approximate monthly Scan total

- **WHEN** the Enterprise card renders
- **THEN** it lists no Topic count, no daily Topic or manual Scan limit, and no "About N Brews a month" line

#### Scenario: The card lists none of the other cards' own lines

- **WHEN** the Enterprise card renders
- **THEN** it lists no "Send AI chats to Carl to read for your topics" line, no "Send emails to Carl to read for your
  topics" line, no "Full podcasts for every brew" line, no image regenerations line, and no Comments line

#### Scenario: The yearly toggle marks no line on the card

- **WHEN** a reader switches the toggle to yearly
- **THEN** the Enterprise card shows the yearly price and the same eight lines, and none is marked as raised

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

### Requirement: The Enterprise card is the fourth card, after Premium

The plans page SHALL show the Enterprise card after the Premium card, from the shared `PlanCard` on web and mobile.
On the web the four cards SHALL share one row of four columns from the `lg` breakpoint up, so a desktop shows them
in one row. From the `sm` breakpoint up to `lg` they SHALL lay out in two columns, and under `sm` in one. In the
mobile app the cards SHALL stack with the Enterprise card last.

#### Scenario: A desktop shows four cards in one row

- **WHEN** a visitor opens the plans page in a window 1280 pixels wide
- **THEN** the Free, Plus, Premium, and Enterprise cards share one row in that order

#### Scenario: A tablet shows two columns

- **WHEN** a visitor opens the plans page in a window 768 pixels wide
- **THEN** the cards lay out in two columns and two rows with the Enterprise card last

#### Scenario: A phone shows one column

- **WHEN** a visitor opens the plans page in a window 375 pixels wide
- **THEN** the four cards stack in one column with the Enterprise card last

#### Scenario: The app shows the card last

- **WHEN** a user opens Plans in the mobile app
- **THEN** the Enterprise card renders after the Premium card from the same shared `PlanCard`

### Requirement: The Enterprise card's note opens the support email

The Enterprise card SHALL show the note "More repos? Let's talk." above its button, on web and mobile, as a link to the
support email address, `SUPPORT_MAILTO_HREF`. No other card SHALL show a note. The note SHALL NOT be a purchase label
in `PURCHASE_COPY`, so the purchase path guard does not read it as a purchase.

#### Scenario: The note opens an email to support

- **WHEN** a reader presses "More repos? Let's talk." on the Enterprise card
- **THEN** their mail app opens a new message to the support email address

#### Scenario: The other cards show no note

- **WHEN** the free, plus, and premium cards render
- **THEN** none shows a note

#### Scenario: The note passes the purchase path guard

- **WHEN** preflight checks the mobile app's purchase paths with the note on the Enterprise card
- **THEN** the guard passes

## MODIFIED Requirements

### Requirement: Plan keys are free, plus, premium, and enterprise end to end
The Stripe products and prices and the gate SHALL use one spelling of the plan keys, `free`, `plus`, `premium`, and
`enterprise`, reconciling the provisional Starter/Pro names so a single value reaches the Stripe product metadata, the
`plan` enum, and the gate. A checkout for the Enterprise plan SHALL write `enterprise` in the
checkout request, the subscription's metadata, `billing_subscriptions.plan`, and `users.plan`, and no second key SHALL
name the plan.

#### Scenario: A Stripe price maps to a plan enum value
- **WHEN** a Stripe price is resolved to a plan
- **THEN** it maps to exactly one of `free`, `plus`, `premium`, `enterprise`, matching the `plan` enum

#### Scenario: The Enterprise plan has one key
- **WHEN** a user buys the Enterprise plan
- **THEN** the subscription's metadata, the `billing_subscriptions` row, `users.plan`, and the gate all read
  `enterprise`

### Requirement: A plan card describes its limits in scans, beside its coffee fund

Each pricing card SHALL describe its plan in the units a reader can reason about. The free, plus, and premium cards'
limits SHALL read in Topics and scans, and the Enterprise card SHALL read in its own lines, which the requirement
"The Enterprise card lists its own eight lines" gives. Each card's only dollar figure outside the price SHALL be the
coffee fund, the plan's monthly budget.

The free, plus, and premium cards SHALL each list, in this order among their lines: how many Topics the plan allows,
how many of them run on a daily schedule, how many manual scans a day, the coffee fund, an approximate monthly scan
total, and the plan's podcast line. The podcast line SHALL read "Short podcast for latest brew only" on the free plan
and "Full podcasts for every brew" on the plus and premium plans.

The monthly scan total SHALL be stated as approximate, since it depends on how the user schedules their Topics. It SHALL
be derived from the plan's monthly budget and the average cost of one scan, rounded up to the next ten. The Enterprise
card SHALL show no monthly scan total.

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
- **THEN** its only dollar figure outside the price is in the line "$250 coffee fund a month", and it shows no
  approximate monthly scan total and no "Full podcasts for every brew" line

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

### Requirement: Monthly spend is the sum of scan, chat, podcast episode, and Inspection spend

Monthly spend SHALL be the sum of a user's recorded Scan, chat turn, Podcast Episode, and Inspection cost for this UTC
month. Every check SHALL read it: the manual-scan gate, the chat and voice gates, the account meter, the podcast episode
budget check, the Inspection's start gate, and the manual Inspections cutoff. An Inspection's cost SHALL stay after its
Topic is deleted, and its podcast episode and topic video SHALL count once as Podcast Episode cost. Voice spend SHALL be
chat turn cost.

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

## RENAMED Requirements

- FROM: `### Requirement: Plan tier names are free, plus, and premium end to end`
- TO: `### Requirement: Plan keys are free, plus, premium, and enterprise end to end`

- FROM: `### Requirement: Monthly spend is the sum of scan, chat, and podcast episode spend`
- TO: `### Requirement: Monthly spend is the sum of scan, chat, podcast episode, and Inspection spend`
