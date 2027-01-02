---
title: Report card and README badge
description: >-
  How Carl scores your repository, how to show the score in your README, and what you get if an inspection stops early.
sidebar:
  order: 2
---

Each inspection grades your repository and shows where to start. Press **Report** in the issues list to open the report
card. You can show its score in your README.

## The score

Carl scores the repository from 0% to 100%. Each verified open issue costs points by its severity.

![The report of a Code Quality inspection with an overall score, its change since the last inspection, and a score for
each of seven subjects](../../../assets/screenshots/health-code-report-quality.png)

| Severity | Points |
| --- | --- |
| Critical | 20 |
| High | 8 |
| Medium | 3 |
| Low | 1 |

- **Costs more.** An issue on a request path or a scheduled job costs half again. So does one that came back after a
  fix.
- **Costs less.** The same mistake in many places costs less each time. A larger repository has room for more points.
  One medium issue in 10,000 lines scores 97.04%.
- **Costs nothing.** A dismissed issue never counts. Neither does an issue in code that the latest inspection didn't
  read.

The change beside the score, such as **Up 10.3%**, compares it with your last inspection. It shows only if Carl graded
the same areas both times.

**Not inspected** means the selected files have nothing for that subject, such as no model call. **Partial read** means
Carl didn't finish the subject, and only finished subjects count toward the score.

If Carl read every subject and only later checks are missing, the read isn't partial. The report says **Some checks are
still due** and names them, such as **Some issues weren't double-checked**. The next inspection makes them.

Follow the topic with email on, and Carl sends you each report with up to 50 issues.

## README badge

Each inspection has a badge with its score for your README.

1. Tap the badge beside **Issues**.

   ![The Issues heading of a Performance inspection with the badge beside
   it](../../../assets/screenshots/health-code-badge-issues.png)

2. Copy **Prompt** and ask your coding agent to add the badge. To add it yourself, copy **Markdown** or **HTML**.

   ![The README badge dialog with the Prompt tab selected and a Copy button below the
   instructions](../../../assets/screenshots/health-code-badge-prompt.png)

3. The badge links to the inspection and follows its score.

   ![The README of CarlNotes with its Performance, Tech Stack and Code Quality
   badges](../../../assets/screenshots/health-code-badge-readme.png)

Anyone with the badge URL sees the inspection kind and the score, even for a private topic. The link includes the topic
name, and readers still need access to open the topic.

The badge shows **pending** until Carl publishes a report. If he finished no subject, it shows the number of open
issues, except for Security. A new score takes up to five minutes to show.

## If an inspection stops early

An inspection that stops early still publishes its report, with the issues Carl found, their fix prompts, a podcast
episode and a film. **Areas Carl didn't finish** shows how many files he read in each area.

![A report that reads Partial: 5 of 6 areas, with the area that Carl didn't finish and a file that he could not
read](../../../assets/screenshots/health-code-report-partial.png)

| What ended it | How to go on |
| --- | --- |
| You pressed **Stop**, or Carl reached the [spending limit](/docs/inspections/costs-models-and-schedule/#spending-limits) | Start a new inspection. Carl goes back to your last complete one, or reads everything if you have none |
| An error, or a model provider that stayed down for more than an hour | Start it again within seven days, with the same model and workspaces. Carl picks up where he stopped, and you pay only for what is left |

You pay for the work Carl did. He closes an earlier issue only after he read its area to the end.
