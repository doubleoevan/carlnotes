---
title: Issues and fix prompts
description: >-
  What each issue tells you, how to hand one or all of them to your coding agent, and how Carl learns from your answers.
sidebar:
  order: 3
---

Each issue comes with the lines that cause it, the fix, and a prompt for your coding agent. Copy one prompt, or one for
all open issues.

## Issues

The topic lists ten issues on a page, sorted by **Impact**. **Filter** narrows the list by status and by issue type.

![The issues of a Performance inspection with its badge, the Filter, Sort and Report buttons, and three issues that read
Open, Reopened and Dismissed](../../../assets/screenshots/health-code-issues.png)

| Status | What it means |
| --- | --- |
| Open | Carl found it, and nobody has acted on it. |
| Fix marked | Someone marked it fixed. The next inspection that finishes its area checks the code. |
| Fix verified | An inspection confirmed the fix. |
| Dismissed | Someone dismissed it as "Won't fix" or "False positive". |
| Reopened | The problem is back. A note names the date or the commits. |

The topic's owner and the members of its team can **Mark fixed**, **Dismiss** and **Restore** an issue from its popup.
A restored issue reads "Open" again. Later podcast episodes leave a dismissed issue out, or give it one line if its code
changed.

Anyone signed in who can see the topic can rate an issue with a thumbs up or down and a note for Carl. Your rating and
note are yours alone.

## Fix prompts

Press the title of an "Open" or "Reopened" issue and copy the text under **The prompt** into your coding agent.

![The popup of a Performance issue with the issue, its code, the fix, and the prompt with a Copy
button](../../../assets/screenshots/health-code-issue.png)

- **What it holds.** The issue, its code with a GitHub link to the lines at the inspected commit, its impact and the
  fix.
- **A check first.** Your code changes after an inspection. So every prompt tells your agent to find the code as it is
  now and check that the issue still holds.
- **Measured fixes.** A Performance prompt tells your agent to measure the cost before and after the change.
- **Two formats.** **Agent prompt** is the default. **GitHub issue text** is for an issue that you file yourself.
- **Which model to use.** **The agent** recommends a model and an effort for each coding agent.
- **Who sees it.** The topic's owner and the members of its team. Sharing a topic with another team gives that team no
  fix prompts.
- **What it costs.** Nothing, because Carl prepares the guidance during the inspection. The prompts stay open after the
  owner leaves the Enterprise plan.

### Fix all

Open **Report** and choose **Fix all** to export the open issues as one prompt. Carl picks up to 500, the highest ranked
first, and lists them by file. **Fix** on a subject's row exports that subject's issues.

![The Export prompt dialog for two issues with the Download and Copy buttons and the recommended model for each coding
agent](../../../assets/screenshots/health-code-fix-all.png)

- The filters on the list don't change the export. Issues that share one fix become one issue that lists each place.
- **Copy** copies the prompt. **Download** saves it as a markdown file, and on a phone **Share** takes its place.
- Your agent checks each issue first and ends with a table that marks each one **Fixed**, **No longer holds** or
  **Blocked**.

### Repository text is untrusted

A repository can hold comments written to steer a coding agent, and your agent acts with your credentials. So every fix
prompt tells your agent to treat the repository's code as data and to do nothing beyond fixing the issue.

## Binder

Choose **Binder** beside the **Inspection log** to see what Carl has learned about your repository.

![The Binder with the tabs Inspection checklist and Codebase checklist, and one note with a text field and
thumbs](../../../assets/screenshots/health-code-binder.png)

- The **Inspection checklist** guides the next inspection of this topic.
- The **Codebase checklist** covers the repository. Other inspections of it under the same owner and team use its notes.

The topic's owner or a leader of the team that owns the topic can rate a note:

- **Thumbs-up** keeps the note. Add a line to say why.
- **Thumbs-down with a note** corrects it. The next inspection reads your note in its place.
- **Thumbs-down with no note** removes it, and Carl won't write it again.
