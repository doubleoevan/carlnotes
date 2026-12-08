## ADDED Requirements

### Requirement: Enterprise tiers inherit Premium and differ by repositories and cadence

Enterprise, Enterprise Growth and Enterprise Scale SHALL rank 3, 4 and 5 and include every built inspection kind. Count distinct active GitHub IDs across kinds. Use Performance, Security and Tech Stack in copy. The future Security and upgrades kinds SHALL remain disabled until built.

#### Scenario: Enterprise

- **WHEN** the owner has one active repository
- **THEN** allow multiple kinds for it, with monthly Performance and Security and weekly Tech Stack

#### Scenario: Growth

- **WHEN** an owner buys Growth
- **THEN** allow three repositories and weekly cadence for all kinds

#### Scenario: Scale

- **WHEN** an owner buys Scale
- **THEN** allow ten repositories, weekly Performance and Tech Stack, and Security on default-branch pushes with weekly URL fallback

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

Inspection pages SHALL omit the private repository promotion. Web signup and Enterprise checkout SHALL preserve signed intent to open the authorized picker. Respect native purchase restrictions.

#### Scenario: Visitor conversion

- **WHEN** a visitor signs up and payment is verified
- **THEN** show the picker first with Connect GitHub inline and require confirmation before inspecting

#### Scenario: Existing customer

- **WHEN** an eligible member opens the private repository picker
- **THEN** open the picker without repeat checkout

#### Scenario: Unverified return

- **WHEN** checkout is canceled or the signed return belongs to another account
- **THEN** grant no entitlement or repository access

### Requirement: Six plan cards share one responsive layout

Web and mobile SHALL use the same cards, Monthly and Yearly toggle and plan order. Show Free, Plus and Premium first, then Enterprise, Enterprise Growth and Enterprise Scale. Display both prices on each enterprise card. Place “Even more repos? Let's talk.” once beneath the group as a support link.

#### Scenario: Wide screen

- **WHEN** six cards fit in two rows of three
- **THEN** render that order without a fourth column

#### Scenario: Phone

- **WHEN** the viewport is 320 pixels wide
- **THEN** stack cards and allow the three Enterprise Feature windows columns to scroll horizontally under visible headers with pinned row labels and no page overflow

### Requirement: Enterprise card text follows availability

Each Enterprise card SHALL lead its checklist with “Health Code Inspections” and put the frequency first for each inspection kind. Its sixth and seventh lines SHALL be “Carl learns your codebase over time” and “Use your own Anthropic, OpenAI, Bedrock or Vertex key”. The last checked line SHALL show the monthly coffee fund from the catalog at either billing interval. Generate the suffix “ (soon)” for each unbuilt kind in both cards and Feature windows.

#### Scenario: Enterprise first lines

- **WHEN** only Performance ships
- **THEN** show “Carl reads your code.” below the plan name
- **AND** show “Health Code Inspections”, “1 repo, public or private”, “Monthly performance inspections”, “Monthly security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Growth first lines

- **WHEN** only Performance ships
- **THEN** show “Carl reads more of your code.” below the plan name
- **AND** show “Health Code Inspections”, “Up to 3 repos, public or private”, “Weekly performance inspections”, “Weekly security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Scale first lines

- **WHEN** only Performance ships
- **THEN** show “Carl reads all of your code.” below the plan name
- **AND** show “Health Code Inspections”, “Up to 10 repos, public or private”, “Weekly performance inspections”, “On every push to main · security inspections (soon)” and “Weekly tech stack inspections (soon)” as the first five checked items in order

#### Scenario: Kind enabled

- **WHEN** a future kind becomes executable
- **THEN** remove its suffix in both places automatically and keep other unbuilt kinds marked

## MODIFIED Requirements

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

Each pricing card SHALL describe its plan in the units a reader can reason about. The free, plus, and premium cards'
limits SHALL read in Topics and scans, and each enterprise tier SHALL use its inspection lines and two prices. All six cards show their monthly coffee fund.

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
- **THEN** it shows standard and own-key prices without an
  approximate monthly scan total and no "Full podcasts for every brew" line

### Requirement: Monthly spend is the sum of scan, chat, podcast episode, and Inspection spend

For every platform budget calculation, exclude customer-paid model spend and keep platform costs. Monthly spend SHALL be the sum of a user's recorded Scan, chat turn, Podcast Episode, and Inspection cost for this UTC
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

## REMOVED Requirements

### Requirement: The Enterprise card lists its own eight lines

**Reason**: The three Enterprise tiers share a checklist with tier-specific limits.

**Migration**: Use the shared availability-driven Enterprise card text.

### Requirement: The Enterprise card is the fourth card, after Premium

**Reason**: The catalog now holds six plans.

**Migration**: Display two rows of three where space permits.

### Requirement: The Enterprise card's note opens the support email

**Reason**: The contact action serves all three enterprise tiers.

**Migration**: Move the support link below their shared row.
