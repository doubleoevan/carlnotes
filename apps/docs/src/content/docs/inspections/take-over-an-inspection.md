---
title: Take over an inspection
description: >-
  What you get when somebody hands you an inspection of your repository, what stays with them, what the next one costs
  and who can still read it.
sidebar:
  order: 7
---

Somebody had your repository inspected on CarlNotes and offers you the result. Taking it over is free. You get every
report at once, and the next inspection reads only what changed since the last one.

CarlNotes reads a repository at one commit and lists what to fix, with the lines that cause it and a prompt for your
coding agent. There are four kinds of inspections: **Performance**, **Code Quality**, **Tech Stack** and **Security**.
[How an inspection works](/docs/topics/health-code-inspections/#how-an-inspection-works) shows each step with pictures.

## Accept the offer

1. Open the link in the email. The page shows the repository, the score of each report and the number of open issues.
   The report of a Security inspection shows only to you, and only after you sign in.
2. Press **Take it over**. If you have no account, you sign up and then come back to the same page.
3. Use the address that got the email. The offer is for one person, so a forwarded email opens the page but nobody else
   can accept it.
4. Now the page also shows the first open issues, the estimated cost of the next inspection and who can still read each
   report. Press **Take it over** once more.

If you turn it down with **No thanks**, the offer ends and nothing changes hands. An offer also ends by itself, after 30
days or earlier. The email and the page show the date.

### A private repository

The email and the page name nothing about a private repository. Sign in, press **Connect GitHub** and select the
repository there. Carl checks that your own GitHub account can read it, and only then shows its reports.

## What you get

- Every report, every open, fixed and dismissed issue, and the history of all inspections.
- The fix prompts, for one issue or for all of them.
- The podcast episodes and the films.
- The first full inspection. Carl kept what he learned from it, so your next inspection doesn't start over.

The address of each inspection stays the same, and so does its README badge.

## What the next inspection costs

Nothing runs and nothing is charged until you start it. Every inspection arrives paused.

The page shows an estimate for each inspection before you accept. It is for reading only what changed. Carl reads
everything again only for one of these reasons, and the page names it:

- The last full read is 90 days old.
- More than 30% of the selected code changed.
- A change reaches files that the last inspection didn't read.
- The rules of the inspection changed.
- The last report can't be compared with your code.

Reading the reports, the history and the fix prompts needs no paid plan. Running the next inspection needs an
[Enterprise plan](/docs/account/plans-and-limits/).

To start it, open the inspection and press **Inspect**. To run it on a schedule, open **Edit inspection** from the
actions menu and turn **Paused** off.

## Who can still read it

| Inspection | After you take it over |
|---|---|
| Performance, Code Quality and Tech Stack of a public repository | The followers and the person who made the offer, until you remove them. A public inspection stays open to everybody |
| Security | Only you |
| Any inspection of a private repository | Only you |

To remove somebody, open **Activity** and delete their row under **Your topic invites**. To close an inspection for
everybody else, choose the visibility **private** under **Edit inspection**.

## What stays with the other person

- **What they paid.** The costs of earlier inspections stay on their account, and nothing that you start is billed to
  them.
- **Their access.** Their API key, their model provider and their GitHub access are never used for your inspections.
- **What they wrote for themselves.** Their chats with Carl and their notes stay theirs. Comments on the page stay on
  the page.

## If it doesn't work

| The page says | What to do |
|---|---|
| This offer is for another account | Log out, and sign in with the address that got the email |
| Confirm your address to take it over | Open the link in the email that you got when you signed up, or press **Send the link again** |
| Carl is still working on one of these inspections | Wait an hour and press **Take it over** again |
| You already have one of these inspections | You have an inspection of the same kind for this repository, so nothing changed. Delete yours and accept again, or keep yours |
| Carl can't read this repository with your GitHub account | Press **Connect GitHub** and select the repository there |
| This offer has ended | Ask the person for a new one |
