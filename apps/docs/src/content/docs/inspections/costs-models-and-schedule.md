---
title: Costs, models and schedule
description: >-
  What an inspection costs before it starts, which AI model reads your code, how much Carl reads, and when the next
  inspection runs.
sidebar:
  order: 5
---

You see an estimate before you start an inspection, and Carl stops at a limit that follows from it. Whoever presses
**Inspect** pays for the inspection from their own coffee fund.

## The estimate

The estimate is free. It shows below the workspaces table and beside **Start inspection**, and it follows the workspaces
and the AI model that you pick.

- **A range or one price.** Carl shows a range, as **Estimate: between** two amounts. A narrow range shows as one price.
- **Your own history.** After three comparable inspections Carl uses the past costs of your topic.
- **The minimum** is $5.
- **Tech Stack** checks package usage locally, so its price doesn't grow with the size of your source files.
- **Over your Budget.** If the estimate exceeds your remaining Budget, Carl shows the difference. Choose fewer
  workspaces, change the model or wait for your Budget to reset.

## Who pays

| Who starts the inspection | Who pays |
| --- | --- |
| You press **Inspect** | You, for an incremental or a full inspection with its podcast and film |
| The schedule or a push to GitHub | The topic's owner |
| Anybody, on a topic whose owner [uses their own key](#use-your-own-key) | The topic's owner |

- **Your plan.** You need an [Enterprise plan](/docs/account/plans-and-limits/) to start an inspection that you pay for.
- **The results stay with the topic.** The next inspection reads only what changed, whoever paid for the last one.
- **Full inspections.** On a topic that uses its owner's key, only the owner can start one.

## Spending limits

Carl checks your Budget before he starts. He first subtracts what other work has reserved.

| The models run on | What you need before the start |
| --- | --- |
| CarlNotes' account | Your available Budget covers the estimate, and at least $35 |
| Your own key | Your provider limit covers the model work, and your Budget covers $15 for the recording |

Carl spends up to twice the confirmed estimate on looking for issues, within the funds reserved. An inspection with no
estimate stops at $500. An inspection that picks up an interrupted one has its own limit.

If Carl reaches the limit, the report lists the issues he found and what he didn't finish.
[If an inspection stops early](/docs/inspections/report-card-and-readme-badge/#if-an-inspection-stops-early) says how to
go on.

## AI models

Choose **AI model** below the estimate of a new inspection. The topic keeps your choice for later inspections. In the
window that **Inspect** opens, **AI model** changes that one inspection, and Carl shows its new price.

| Inspection | Models |
| --- | --- |
| Performance, Code Quality and Tech Stack | Claude Opus 5.6 (the default), Claude Fable 5.2, GPT-6.2 Astra and GPT-6.2 Sol |
| Security | Claude Opus alone. Carl starts with Opus 5.6 and can retry a call on 5.5 |

The model you choose looks for issues. Unless you use your own key, these do the rest:

- **Reviews and rechecks.** Claude Opus reviews the issues it found itself. If you choose another model, Claude Fable
  5.2 reviews the cited code.
- **The podcast.** The default model writes the script.

### Change the model

To change the model of every later inspection:

1. Open **Edit inspection** from the topic's action menu.
2. As the owner, choose **AI model** below the estimate. The price changes as you choose.
3. Choose **Save**.

Saving starts no work and never starts a full read. The next inspection reads what changed after the last one, on the
new model. So you can read everything once on Claude Opus and follow the changes on Claude Fable.

An inspection in progress finishes on the model it started with. An issue that the earlier model found stays open until
its code changes or a check shows that it is gone. To read the whole selection on the new model, choose **Full
inspection**.

## Workspaces and size

A workspace is a folder that your repository names in its `package.json` workspaces, `pnpm-workspace.yaml`, `go.work`
or `Cargo.toml` workspace members. **Everything else** holds every file outside them, the root files among them. A
repository with none of these has its top-level folders as its workspaces.

The table shows the size of each workspace and the total against the size limit, as "12.4 MB of 345.0 MB". The size
counts the source files Carl reads. [Languages in inspections](/docs/inspections/languages/) lists what he skips.

| Your selection | What Carl reads |
| --- | --- |
| 345.0 MB or less | Every eligible file. Carl inspects the whole repository unless you switch on workspaces |
| Over 345.0 MB | Whole files up to 345.0 MB. The estimate covers only the files that fit |

Above the limit Carl reads in this order: manifests and rule files, production code, tests, fixtures, examples, docs,
then the rest. **Report** lists each skipped path.

- A problem that depends on code in a workspace you left out gets no issue and no fix prompt.
- The topic's owner and the members of its team change the selection under **Edit inspection**. The next inspection
  reads the new selection.

## Schedule

A new inspection runs monthly. Choose **Weekly** if your plan offers it for that kind.

| Plan | Active repositories | Weekly |
| --- | --- | --- |
| Enterprise | 1 | Tech Stack |
| Growth | 3 | Every kind |
| Scale | 10 | Every kind, and **On push** with the GitHub App |

- **Monthly.** Pick a weekday, a week of the month and a time in your own time zone. The default is the first Monday at
  9:00 AM.
- **On push.** Carl starts once pushes to the default branch stop for 5 minutes, or 15 minutes after the first push. He
  starts at most once a day, and weekly if he gets no push events from the GitHub App.
- **Move or skip.** Carl's Calendar shows each scheduled inspection, and you can move or skip one there.
- **Sooner.** The topic's owner and the members of its team can choose **Inspect** on the topic. They see the estimate
  before they start, and [whoever starts it pays](#who-pays).
- **A short Budget.** If the owner's Budget can't pay for a scheduled inspection, Carl skips it and emails the owner
  once that month.

If you switch to a smaller plan, choose which repositories stay active. Paused inspections keep their history.

### What the next inspection reads

The first inspection reads everything you selected. After that Carl reads the changed files and follows their
connections to other code. He checks an earlier issue again if its code changed or if you marked it fixed.

Carl skips a commit that he has already read, unless a check is missing. Tech Stack checks for new releases even then.

Carl reads everything again in these cases:

- The change is too broad, or the last full read is too old.
- You added or removed a rule file such as AGENTS.md, for Code Quality. A changed rule file needs no full read.
- An earlier inspection read one of your languages as plain text. Carl reads it in full once.
- You choose **Full inspection**, which also reads a commit that Carl has read before.

A scheduled inspection that needs a full read switches by itself. Carl checks your available Budget before he starts.

## Use your own key

With your own key your provider bills the model calls, and your CarlNotes subscription covers speech and film.

1. Open **Account** and find **Connected AI keys** under **Settings**.
2. Set a monthly model limit in US dollars.
3. Enter the details of your provider and choose **Connect API key**.

| Provider | What you enter |
| --- | --- |
| Anthropic | An API key for an account that can use your chosen model |
| OpenAI | A project API key. The project needs access to a tested model |
| Amazon Bedrock | The AWS region, and an IAM role with the external ID that your account shows, or your access keys |
| Google Vertex AI | The project, the location and the service account JSON |

- CarlNotes checks access without sending your repository code. Use **Refresh** to check again.
- You pay for every inspection of your topics, also if a teammate starts it.
- The connected model decides the choice, so the **AI model** field stays hidden.
- Security needs Claude Opus on Anthropic, Amazon Bedrock or Google Vertex AI.
- If no tested model is available, inspections wait. CarlNotes never switches the bill to another account.
- If your model can't run a required review, Carl keeps the verified issues and tries the check again next time.
