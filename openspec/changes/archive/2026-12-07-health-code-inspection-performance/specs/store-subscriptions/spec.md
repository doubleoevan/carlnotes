# Spec Delta

## ADDED Requirements

### Requirement: The app shows the Enterprise card and never sells it

On the app, Plans SHALL show the Enterprise card after the premium card, from the shared plan card, with the
catalog's price and no purchase control at either interval, whatever the storefront rules allow for the plans the
stores sell. The card SHALL open no web checkout and no Customer Portal. The note on it, "More repos? Let's talk.",
above any button the card shows, SHALL open the support email and SHALL NOT be a purchase label.

#### Scenario: A storefront with the offering shows the card with no purchase control

- **WHEN** the store returns the offering with the four plan packages and a signed-in free user opens Plans on the app
- **THEN** the plus and premium cards offer Upgrade, and the Enterprise card shows the catalog's monthly price with no
  purchase control

#### Scenario: The yearly interval shows the catalog's yearly price

- **WHEN** the user switches Plans on the app to the yearly interval
- **THEN** the Enterprise card shows the catalog's yearly price with no purchase control

#### Scenario: The note opens the support email

- **WHEN** a user presses "More repos? Let's talk." on the Enterprise card on the app
- **THEN** the support email opens, and no store purchase sheet, web checkout, or Customer Portal opens

#### Scenario: A user on the Enterprise plan opens Plans on the app

- **GIVEN** a user whose Enterprise plan Stripe bills
- **WHEN** they open Plans on the app
- **THEN** the Enterprise card is marked as the current plan, no card offers a store purchase, and Plans and Account
  say the plan is billed on the web, with no link

### Requirement: The Enterprise plan has no store product and no entitlement id

The entitlement ids SHALL name the plus and premium plans alone. The Enterprise plan SHALL have no entitlement id and
no store product, so the four store products, plus and premium at each interval, SHALL stay the full offering.

#### Scenario: The four packages are still the full offering

- **WHEN** the store returns the plus and premium packages at both intervals and no package for the Enterprise plan
- **THEN** the storefront rules read the offering as holding every plan package

#### Scenario: No store entitlement projects the Enterprise plan

- **WHEN** the api projects a store customer's active entitlements
- **THEN** the row's plan is plus or premium, and never the Enterprise plan

### Requirement: An upgrade is offered only if a higher plan can be bought here

A shared rule SHALL decide whether a user has a higher plan to buy where they are: a plan of a higher rank that this
place sells and that the storefront rules let this user buy. The web sells every paid plan, and the app sells the plus
and premium plans alone. An upgrade offer that depends on a higher plan SHALL read this rule, and none SHALL compare
the user's plan with premium. The mic past the spoken questions cutoff reads it, as `monthly-budget-cutoffs` states.

#### Scenario: A premium user on the web has a plan above

- **WHEN** a premium user whose plan Stripe bills taps a chat mic that is past the spoken questions cutoff on the web
- **THEN** the rule finds the Enterprise plan, so the mic opens the plans page

#### Scenario: A premium user on the app has no plan above

- **WHEN** a premium user taps a chat mic that is past the spoken questions cutoff on the app
- **THEN** the rule finds no higher plan that the stores sell, so Plans does not open and no upgrade is offered

#### Scenario: A user on the Enterprise plan has no plan above

- **WHEN** a user on the Enterprise plan taps the podcast player's mic past the spoken questions cutoff on the web
- **THEN** the rule finds no higher plan, so the plans page does not open and no upgrade is offered

#### Scenario: A storefront without the offering has no plan to buy

- **WHEN** a plus user taps a chat mic past the spoken questions cutoff on the app while the storefront rules allow no
  purchase
- **THEN** the rule finds no higher plan that this user can buy here, so no upgrade is offered

#### Scenario: A user billed through a store has no plan to buy on the web

- **WHEN** a premium user billed through a store taps a chat mic past the spoken questions cutoff on the web
- **THEN** the rule finds no higher plan that this user can buy on the web, so no upgrade is offered

### Requirement: The app offers an inspection only to a user who may create one

In the app, the New Topic dialog's third choice, "Inspection", SHALL show only to a user who passes
`inspection:create`, as `topic-creation-chat` states, and SHALL open the new inspection dialog. The app SHALL show the
choice to no other user, because it would lead to a plan that the stores do not sell. The choice SHALL open no store
purchase sheet, no web checkout, and no Customer Portal.

#### Scenario: A user who may create an inspection sees the choice

- **GIVEN** a user on the Enterprise plan, who passes `inspection:create`
- **WHEN** they press New Topic on the app
- **THEN** the dialog shows "Inspection", and the choice opens the new inspection dialog

#### Scenario: A user at the repository limit sees the choice and no purchase

- **GIVEN** a user on the Enterprise plan whose inspection Topics already name as many distinct repositories as the
  plan allows, who still passes `inspection:create`
- **WHEN** they pick "Inspection" on the app and enter another repository's url
- **THEN** the refusal as over the repository limit stays in the new inspection dialog, and no store purchase sheet,
  web checkout, or Customer Portal opens

#### Scenario: A user who may not create one sees no choice

- **WHEN** a premium user billed through a store presses New Topic on the app
- **THEN** the dialog shows the form choice and the Carl choice alone, and nothing leads to the Enterprise plan

## MODIFIED Requirements

### Requirement: The app sells the plus and premium plans as store subscriptions

The mobile app SHALL sell the plus and premium plans, monthly and yearly, as auto-renewing subscriptions through Apple
In-App Purchase on iOS and Google Play Billing on Android. The stores SHALL sell no other plan: the Enterprise plan
is sold through the web's Stripe checkout alone. A signed-in free user's plus and premium cards SHALL offer Upgrade, a
store subscriber's other plus or premium card SHALL offer a plan switch that changes the store product, and the
current plan and interval SHALL be marked. The app SHALL never open the web's checkout or Customer Portal.

#### Scenario: A free user buys plus

- **WHEN** a signed-in free user presses Upgrade on the plus card at the monthly interval
- **THEN** the store's purchase sheet opens for the plus monthly product, and after the store confirms, the account
  shows the plus plan billed monthly

#### Scenario: A store subscriber switches plan

- **WHEN** a plus store subscriber presses the action on the premium card
- **THEN** the store changes the subscription to the premium product with the store's proration, and the account shows
  premium after the change

#### Scenario: A visitor is sent to sign-up

- **WHEN** a visitor presses a plan card's action
- **THEN** sign-up opens and returns to Plans, where the purchase is offered

#### Scenario: No store sells the Enterprise plan

- **WHEN** a premium user billed through a store opens Plans on the app
- **THEN** the plus card offers a plan switch, and the Enterprise card offers no switch and no purchase

### Requirement: The app's plan card shows the store's price

On the app, the price and billing note of a card whose plan the stores sell SHALL come from the store's product for
the account's storefront, and the cards SHALL be withheld until the offering and the billing state resolve. The
Enterprise card, whose plan the stores do not sell, SHALL show the catalog's price in place of a store price. If the
offering fails to load, the cards SHALL show the catalog's prices with no purchase action. A line under the cards SHALL
say the subscription renews until canceled in the App Store or Google Play, with links to the Terms of Service and the
Privacy Policy under it.

#### Scenario: A German storefront shows euro prices

- **WHEN** a user whose store account is on the German storefront opens Plans
- **THEN** the plus and premium cards show the store's euro price and the yearly card's per-month price from the
  store, and the Enterprise card shows the catalog's dollar price

#### Scenario: The offering fails

- **WHEN** the store returns an error for the offering
- **THEN** the cards render the catalog's dollar prices, no card offers a purchase, and a retry is offered

## RENAMED Requirements

- FROM: `### Requirement: The app sells the paid plans as store subscriptions`
- TO: `### Requirement: The app sells the plus and premium plans as store subscriptions`
