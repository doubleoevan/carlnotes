---
title: Health Code Inspections
description: >-
  Carl reads your GitHub repository and lists what to fix, with a score, a podcast episode and a fix prompt for your
  coding agent.
sidebar:
  hidden: true
---

Carl reads your GitHub repository at one commit and lists the issues he finds. You get a score, a podcast episode with a
film, and a fix prompt for each issue to paste into your coding agent.

## How an inspection works

1. **Carl reads your code.** He reads the workspaces you pick at one commit. He double-checks each issue in the code
   before you see it.

2. **Carl and Vienna explain the issues.** Each inspection gets an episode of the Health Code podcast and a film, with
   chapters for up to 30 issues. The film shows where an issue sits in your system, then the lines that cause it.

   ![A chapter of a Health Code film with a diagram of how requests travel from a web app to each model
   provider](../../../assets/screenshots/health-code-diagram.png)

   ![The same chapter with the code that loads the model lists one at a
   time](../../../assets/screenshots/health-code-code.png)

3. **You ask Carl.** Open **Coffee Talk** on the inspection and ask why an issue matters or where to start.

   ![Coffee Talk beside two issues of a Performance inspection, where Carl explains why loading the model lists one
   provider at a time slows the start](../../../assets/screenshots/health-code-inspection-chat.png)

4. **You see where the repository stands.** **Report** shows the overall score and the open issues of each subject. You
   can [show the score in your README](/docs/inspections/report-card-and-readme-badge/#readme-badge).

   ![The report of a Performance inspection with an overall score, a Fix all button, and a score for each of seven
   subjects, of which two have a Fix button](../../../assets/screenshots/health-code-report-performance.png)

5. **Your coding agent gets a fix prompt.** **Fix** covers one issue or one subject, and **Fix all** covers the open
   issues of the report. Each prompt recommends a model and an effort for the work.
   [Issues and fix prompts](/docs/inspections/issues-and-fix-prompts/) says who can copy one.

   ![The Fix prompt dialog with a prompt that replaces 40 database queries with one, a Copy button, and the recommended
   model for each coding agent](../../../assets/screenshots/health-code-agent-prompt.png)

6. **You inspect again.** Apply the fixes and start the next inspection. An issue that is gone reads **Fix verified**,
   and its chapter in the film and the podcast says **Fixed**.

   ![A Health Code film at Chapter 1 · Fixed, above two podcast chapters that say Fixed
   too](../../../assets/screenshots/health-code-chapter-status.png)

## What Carl checks

There are four kinds of inspections. Each one answers its own question.

| Kind | The question it answers | Example |
| --- | --- | --- |
| Performance | What makes a request or a job slow or expensive? | An import sends every row to a model at once |
| Code Quality | What would make your next change hard? | Two copies of one shipping rule drift apart |
| Security | Which weakness in your code can somebody reach? | A payment API key sits in a source file |
| Tech Stack | What is new in your packages, and where can your code use it? | An author retired a package you use |

[What each inspection checks](/docs/inspections/what-carl-checks/) lists the subjects of each kind.
[Languages in inspections](/docs/inspections/languages/) says how far Carl follows each language.

## Start an inspection

On any plan you can choose a repository and see what its inspection costs. To start it you need an
[Enterprise plan](/docs/account/plans-and-limits/).

1. Press **New Topic** and pick **Inspection**. Choose **Performance**, **Code Quality**, **Security** or **Tech
   Stack**.
2. Select a repository or paste the GitHub URL of a public one. For a private repository, choose
   [**Connect GitHub**](/docs/inspections/private-repositories/#connect-a-private-repository).
3. Choose **Estimate cost**. Carl suggests a title, tags, a schedule and the visibility. Keep them or change them.
4. Switch on workspaces if you want Carl to read less of the repository. The estimate follows what you pick.
5. Choose the **AI model** and press **Start inspection**. The first inspection starts right away.

   ![The end of the New inspection form, with the size and a switch for each workspace, the estimate, the AI model and
   the Start inspection button](../../../assets/screenshots/health-code-new-inspection.png)

If your plan has no inspections, **Start inspection** opens **Plans**. Nothing starts and nothing is charged.
[Costs, models and schedule](/docs/inspections/costs-models-and-schedule/) explains the estimate, the models and the
schedule.

## More about inspections

- [What each inspection checks](/docs/inspections/what-carl-checks/): the subjects and severities of each kind.
- [Report card and README badge](/docs/inspections/report-card-and-readme-badge/): how Carl scores your repository.
- [Issues and fix prompts](/docs/inspections/issues-and-fix-prompts/): what to do with what Carl found.
- [Languages in inspections](/docs/inspections/languages/): what Carl follows in each language, and its limits.
- [Costs, models and schedule](/docs/inspections/costs-models-and-schedule/): the estimate, the AI models and when an
  inspection runs.
- [Private repositories](/docs/inspections/private-repositories/): where your code goes and who sees the results.
- [Take over an inspection](/docs/inspections/take-over-an-inspection/): accept an inspection that somebody offers you.
- [Skills](/docs/topics/skills/): the tested package changes that Carl checks your code against.
- [Security FAQ](/docs/topics/security-faq/): who can read your code and how long CarlNotes keeps it.
