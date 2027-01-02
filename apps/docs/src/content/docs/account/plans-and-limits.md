---
title: Plans and limits
description: >-
  What each plan includes and costs, buying one in the app, how overage and the coffee fund
  work, and what happens to your topics when you downgrade or close your account.
sidebar:
  order: 1
---

CarlNotes plans are built around brew volume. Every brew fetches pages and runs AI models, and both cost money. The
plans track the parts that cost: how many topics you have, how often they brew, and how many brews you start by hand in
a day.

## The plans

| | Free | Plus | Premium | Enterprise | Enterprise Growth | Enterprise Scale |
|---|---|---|---|---| --- | --- |
| Price, monthly billing | $0 | $20/month | $40/month | $299/month | $799/month | $1,999/month |
| Price, yearly billing | $0 | $200/year | $400/year | $2,990/year | $7,990/year | $19,990/year |
| Monthly with your own model key | — | — | — | $149 | $399 | $999 |
| Yearly with your own model key | — | — | — | $1,490 | $3,990 | $9,990 |
| Topics | 1 | 10 | 25 | 25 | 25 | 25 |
| Topics on a daily schedule | 1 | 3 monthly · 4 yearly | 6 monthly · 7 yearly | 6 monthly · 7 yearly | 6 monthly · 7 yearly | 6 monthly · 7 yearly |
| Brews a day | 5 | 15 monthly · 20 yearly | 30 monthly · 40 yearly | 30 monthly · 40 yearly | 30 monthly · 40 yearly | 30 monthly · 40 yearly |
| Coffee fund a month | $2 | $15 | $35 | $250 | $650 | $1,600 |
| Repos for Health Code Inspections | — | — | — | 1 | 3 | 10 |
| Send AI chats to Carl to read for your topics | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Send emails to Carl to read for your topics | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| Selected conversation imports | Included | Included | Included | Included | Included | Included |
| Send-only API keys | — | — | Up to 10 active | Up to 10 active | Up to 10 active | Up to 10 active |
| Members per team you lead | 15 | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |
| Coffee Break podcast episodes | Up to 10 minutes per brew, latest kept | Up to 30 minutes per brew, every full one kept | Up to 30 minutes per brew, every full one kept | Up to 30 minutes per brew, every full one kept | Up to 30 minutes per brew, every full one kept | Up to 30 minutes per brew, every full one kept |
| Image regenerations a month | 2 | 15 | 30 | 30 | 30 | 30 |
| Coffee Break Discussion regenerations a month | 2 | 10 | 20 | 20 | 20 | 20 |


All three Enterprise plans include Premium and [Health Code Inspections](/docs/topics/health-code-inspections/). Choose one public or private GitHub repository on Enterprise, up to three on Growth or up to ten on Scale. New inspections default to monthly. All three plans offer weekly Tech Stack inspections. Growth and Scale also offer weekly Performance, Security and Code Quality inspections. Scale also lets any inspection run on every push to the default branch, at most once a day, for a repository with the GitHub App.
[Security inspections](/docs/inspections/what-carl-checks/#security) run monthly on Enterprise and weekly
on Growth and Scale.

Buy Enterprise on the web. The mobile app shows the prices. With your own key, you pay your model provider directly for inspection model calls. CarlNotes still bills the subscription.

Existing Free accounts keep their three-Topic allowance. New Free accounts can create one Topic.

AI Agent sends and emails share one provisional ceiling of **200 accepted sends per UTC day** on every plan, solely to stop runaway agents. Filing to several Topics still counts once. At the ceiling, Carl says “The day's limit is reached.” Upgrading does not raise this ceiling. Deletion does not refund a send, retries do not charge twice, and imports do not count. The count resets at midnight UTC.

Yearly billing costs ten times the monthly price instead of twelve, so you get two months free. Yearly plans get higher
daily limits instead of overage. A yearly subscription has no monthly invoice to add overage to.

"Topics on a daily schedule" limits how many of your topics run **Daily** or **Weekdays**. Weekly and monthly topics
don't count against this limit. "Brews a day" counts scheduled and manual brews together. The count resets at midnight
UTC.

## Buy a plan in the app

In the iPhone and Android app, **Plans** sells Plus and Premium through your App Store or Google Play account, monthly
or yearly. Each card shows the store's price in your store's currency, which can differ from the prices above. The plan
renews until you cancel it in the store. A plan bought in the app has the same limits and coffee fund as one bought on
the site, and the site shows it too.

If you already pay on the site, the app's **Plans** and **Account** say "Your plan is billed on the web." instead of
offering a purchase. Manage that plan on the site's account page. If you bought in the app, the site's **Plans** and
account page show **Manage in the App Store** or **Manage in Google Play** instead of checkout, and the button opens
your store's subscription settings. If a plan from the app ranks above the one you pay for on the site, as after a
restore, the site's subscription is canceled at the end of the period you paid for, so you aren't billed for both.

**Restore purchases** on the app's **Account** screen brings back a plan your store account bought, after a reinstall or
on a new phone. A store account's plan belongs to one CarlNotes account at a time, so restoring it while signed in to
another account moves it there.

Where your store doesn't sell CarlNotes plans, **Plans** shows the prices without a purchase.

## Overage

On a monthly paid plan bought on the site with a card on file, reaching the daily brew limit doesn't stop you. Manual
brews past the limit keep working until the month's spend reaches 90% of the coffee fund. Each one bills as metered
overage on your monthly invoice. The account page says so: "Extra scans beyond your daily limit are billed by the scan."

On the free plan, on a plan bought in the app, or without a card, the daily limit stops brews until midnight UTC. Yearly
plans don't bill overage. Their higher daily limits replace it.

Your account page shows how much of **Carl's coffee fund** you've spent this month.
The monthly fund is $2 on **Free**, $15 on **Plus**, and $35 on **Premium**.
It rises to $250 on **Enterprise**, $650 on **Enterprise Growth**, and $1,600 on **Enterprise Scale**.
You get the same monthly fund with yearly billing or your own model key.

The plans page shows each fund, and on Free, Plus, and Premium the brews it buys as an estimate:
"About 20, 150, or 350 Brews a month". If the coffee fund runs out, your brews pause until it resets on the first of the
month, UTC.

![Carl's coffee fund on the account page: the month's spend against the plan's monthly limit, split into brews, the
Coffee Break podcast, and Coffee Talk, with a circle above the bar for each cutoff, the list of cutoffs under it, and
the day's brews and the current plan below](../../../assets/screenshots/account-coffee-fund.png)

## When the coffee fund runs low

Features pause until the next month as Carl runs out of coffee. As the month's spend climbs, they pause in this order,
and brews pause last:

| | Free | Plus | Premium | Enterprise | Enterprise Growth | Enterprise Scale |
| --- | --- | --- | --- | --- | --- | --- |
| Performance | — | — | — | monthly | monthly or weekly | monthly, weekly or on push |
| Security | — | — | — | monthly | monthly or weekly | monthly, weekly or on push |
| Tech Stack | — | — | — | monthly or weekly | monthly or weekly | monthly, weekly or on push |
| Code Quality | — | — | — | monthly | monthly or weekly | monthly, weekly or on push |
| Speaking with Carl and Vienna pauses. You can still text with Carl | 15% | 40% | 50% | 50% | 50% | 50% |
| New podcast episodes go short and replace the last short one | Always short | 60% | 70% | 70% | 70% | 70% |
| New podcast episodes pause | 20% | 75% | 85% | 85% | 85% | 85% |
| Daily brews go weekly | Moves each day | Moves each day | Moves each day | Moves each day | Moves each day | Moves each day |
| Check the Budget before running an inspection | | | | 80% | 80% | 80% |
| Manual brews pause. Scheduled brews keep running | 90% | 90% | 90% | 90% | 90% | 90% |
| Brews and new inspections pause until the 1st | 100% | 100% | 100% | 100% | 100% | 100% |

The daily brews cutoff moves. It sits where the rest of the fund covers your daily brews to the 1st, so it starts low
and climbs each day. Past it, each daily topic brews once a week. Manual brews keep working until 90%.

Carl accounts for upcoming inspections when calculating the reminder on your account page.
An inspection that you start needs enough available Budget for the estimate after existing holds.
[Who pays](/docs/inspections/costs-models-and-schedule/#who-pays) lists the other cases. For a connected model, Carl
checks your provider limit and reserves the recording separately. Opening or copying a fix prompt is always free. The
podcast cutoffs only shorten episodes for brews.

A short podcast episode covers up to 5 findings instead of 15. Past the speaking cutoff, the microphone opens the plans
page. On **Premium**, it says when speaking comes back instead.

The [plans page](https://carlnotes.com/plans) shows the same table under **Feature windows**. The account page marks
each cutoff on the coffee fund's bar with a circle. Hover a circle to see what it pauses. A list under the bar says the
same, and strikes through each cutoff the month has passed.

## Track your budget

Go to your own **Profile** page. Your topics table has a **Cost** column with each topic's total for the month. Expand a
topic to see the brews that charged it. Each brew's cost includes the podcast episode and the film it led to. The last
row shows the month's total. The **Cost** column tells you which topics spent the most.

![Your profile's topics table, with the per-topic Cost column and the month's
total](../../../assets/screenshots/activity-spend-bar.png)

## Upgrade, downgrade, cancel

**Manage plan** on the account page opens checkout for upgrades and manages the subscription you have. Canceling puts
you back on the free plan's limits.

A plan bought in the app is switched on the app's **Plans** screen and canceled in your store's subscription settings,
which **Manage plan** in the app opens. A canceled store plan lasts to the end of the period you paid for. A refunded
one ends when the store refunds it.

Downgrading never deletes anything. Every topic and finding stays, and you keep following the topics you follow. Two
limits tighten:

- If you're over the topic limit, you can't create new topics until you're back under it. Your existing topics keep
  working.
- If you're over the new daily-schedule limit, your oldest daily topics keep their schedule. The newer ones stop brewing
  on their own. They keep their findings, and you can still brew them by hand. Switch them to a **Weekly** or
  **Monthly** schedule, and they no longer count against the daily limit.

## Closing your account

**Close account** is at the bottom of the account page. The page states the terms: "Your topics, findings,
and chats go with it, and you stop following every topic. Any paid plan is canceled. This cannot be undone."

Closing your account can't cancel a plan bought in the app. It keeps billing through the App Store or Google Play until
you cancel it there, so the section says so and links to your store's subscription settings. Cancel it there before or
after you close the account. Closing deletes the record RevenueCat, the service that checks app purchases, keeps for
your account.
