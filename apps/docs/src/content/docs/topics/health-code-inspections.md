---
title: Health Code Inspections
description: >-
  Carl reads a public GitHub repo and finds its performance problems. What an inspection costs, when it runs, what it
  makes, and how a fix prompt turns an issue into a change.
sidebar:
  order: 9
---

A Health Code Inspection reads a public GitHub repo and finds its performance problems. Carl and Vienna walk you through
each issue in a podcast episode. Each issue has a free fix prompt to paste into your own coding agent.
You need the Enterprise plan and the url of a public repo.

## What you need

The Enterprise plan includes one repo for inspections. Its price and limits are on
[Plans and limits](/docs/account/plans-and-limits/). Inspections read public GitHub repos only, so Carl can't inspect a
private repo. To inspect another repo, press **Delete inspection** in the action menu of the topic's page and create a
new one.

## Create an inspection

1. Press **New Topic** and pick **Inspection**. The dialog's kind reads **Performance**. Security and
   Upgrades are coming soon.
2. Paste the repo's GitHub url and choose **Cost estimate**. Carl reads the repo and shows its title, its tags, when it runs,
   its visibility, and a table of its workspaces at the bottom, with the estimated cost under it, as "About $24.30",
   and its size at the right. A small pick shows the least an inspection is estimated at, "Minimum $5.00". In an
   empty url box, the right arrow key fills in `https://github.com/`. In the app,
   swipe right on the empty box.
3. Keep the title or type your own. It starts as the repo's name and the kind, as "Chatwar Performance" for
   `doubleoevan/chatwar`. The tags start with **Health Code**. Take it off or add your own.
4. Pick when the inspection runs each month, as the first, second, third, or last Monday at 9:00 AM, and its visibility.
5. Switch on workspaces if you want Carl to read less of the repo. The estimate follows what you pick and flashes as it
   changes.
6. Press **Start inspection**. The first inspection starts right away. **Cancel** closes the dialog.

Nothing is charged until you press **Start inspection**. Opening the dialog and reading the estimate cost nothing.
The charge is the inspection's real cost, not the estimate. The estimate grows with the size of what Carl reads. Once a
topic has had inspections, its estimate follows what its last three cost.

The topic's owner pays every inspection from their [coffee fund](/docs/account/plans-and-limits/#overage), whoever
started it. An inspection starts only if the coffee fund left can pay its estimate and holds at least $30, because
Carl keeps $25 of it for the architecture read, the podcast episode, and the film.

A new inspection is private unless you pick another visibility. Its owner changes its visibility, its schedule, and its
workspaces from **Edit inspection** in the action menu of the topic's page or of its podcast episodes. That form is
titled **Edit your inspection**.

On the web every user sees **Inspection**. On another plan it opens the plans page, which says that
inspections come with the Enterprise plan. In the app it shows on the Enterprise plan alone.

## Pick workspaces

The workspaces table lists the repo's workspaces, each with its size and a switch. Under it the running total against
the size limit sits at the right of the estimate, as "12.4 MB of 40.0 MB", or at the right of **Whole repository** if
none is picked. A workspace is a folder that the repo's `package.json` workspaces, `pnpm-workspace.yaml`, `go.work`, or
`Cargo.toml` workspace members name. **Everything else** holds every file outside them, the files at the
root among them. A repo with none of those has its top-level folders as its workspaces. The size counts the source
files Carl reads. Tests, dependencies, build output, and generated files don't count.

- A repo at or under 40.0 MB is inspected whole unless you switch on workspaces.
- A repo over 40.0 MB must pick workspaces. The picked workspaces must fit inside 40.0 MB.

The topic's owner and the members of its team can change the pick later in the workspaces table at the bottom of **Edit
inspection**, in the action menu of the topic's page or of its podcast episodes. The estimate under the table follows
the pick, and **Save** saves it with the rest of the form. The next inspection reads the new pick.

The podcast episode's opening names each workspace you left out once. A problem that depends on code in a workspace
you left out gets no issue and no fix prompt.

If you picked workspaces, the topic's repo line over its byline counts them, as **3 workspaces**. Click the count to
list them, each linked to its folder on GitHub at the inspected commit. Each podcast episode's card, its film's card,
and the film's dialog count the workspaces that its inspection read at their top right.

Hover a commit's short hash, on the repo line, an issue, the Audit log, or a fix prompt, to read the first line of
its commit message.

The Topics page shows an inspection topic's issues under its header, with the **Filter** menu and the counts. Open an
issue there for the same popup as on the topic's page, with its fix prompt and its status buttons if you may use them.

## When an inspection starts

The first inspection starts when you create the topic. After that a Performance inspection is scheduled once a month, on
the first, second, third, or last weekday you pick, at the time you pick, in UTC. The default is the first Monday at
9:00 AM UTC, and the topic's Clipboard reads "Monthly on the first Monday at 9:00 AM UTC". Daily and weekly inspections
are coming soon. A month holds at most one scheduled inspection, so an inspection you start yourself leaves the month's
scheduled one in place.

Carl skips a scheduled inspection in two cases:

- **No new commit.** The repo has no new commit since the last inspection.
- **No coffee fund left for it.** The coffee fund left can't pay the estimate, or holds less than $30. Carl emails the
  owner once that month. He
  checks again each day and starts the inspection once the coffee fund covers it.

**Inspect** on the topic's page starts an inspection sooner, of the workspaces saved in **Edit inspection**. The
topic's owner and the members of its team can press it while the owner is on the Enterprise plan. While an inspection
runs, the button reads **Carl is Inspecting…**, and the pause beside it stops the inspection. It is refused if the
repo has no new commit and the picked workspaces have not changed, because the inspection would find the same things.
If it is refused, the page says why. If the coffee fund is short, the page says by how much.

**Inspect** pauses once the month's spend reaches 80% of the coffee fund, and scheduled inspections keep running.
See [When the coffee fund runs low](/docs/account/plans-and-limits/#when-the-coffee-fund-runs-low).

## What an inspection makes

After each inspection, Carl ranks the open issues by severity: how often the slow code runs, how its cost grows with
your data, and how sure its effect is. The podcast episode narrates his 30 most severe, and the topic's page lists
them first.

Each inspection records a podcast episode of up to about 150 minutes, with one chapter for each issue:

- **The opening** says what the repo is and names any workspace you left out.
- **Up to 30 issue chapters** take one issue each, the most severe first. An issue chapter says where the code
  sits in the system, what the problem is, and how to fix it.
- **The closing** says what the issues share. If the inspection found more than 30 issues, it counts the ones
  without a chapter.

If an inspection finds nothing to fix, its podcast episode is one short chapter on how the repo is built and what to
keep doing.

Each podcast episode after the topic's first opens with counts: the issues fixed, new, still open, and reopened since
the last inspection.

The podcast episode's page links each issue chapter's code on GitHub, at the commit the inspection read. The link
shows the lines Carl and Vienna talked about, even after the code changes.

Each podcast episode also gets a film in **Coffee Break Cinema**. It draws the repo's architecture as diagrams and shows
each issue's code highlighted, in step with what Carl and Vienna say.

## Report card

Health Code scores the repo from 0% to 100%. A score can include two decimal places, like 98.42%. Once the topic has a score, tap **Report**
in the top right corner of its issues card to open the report card, which shows the score and how far it went up or down
since the last inspection. The severity of each verified open issue sets its penalty. You lose 20 points
for critical, 8 for high, 3 for medium, and 1 for low. An issue costs half again if it sits on a request path or a
scheduled job, and half again if it came back after a fix. The score falls with the points over the lines the inspection
read, and a repo ten times larger gets about six times the room, not ten, so a large repo can't hide its issues behind
its size. One medium issue in 10,000 lines scores 90.48%, and one critical issue on a request path in the same lines
scores 36.78%. The score rounds down, so only a repo with no counted issue scores 100%. A dismissed issue never
counts, and neither does an issue in code the latest inspection didn't read. The report card has a row for each subject,
from database queries to concurrency and jobs, with its score and its open issues by severity. Tap a subject's issues to
show only its open issues in the issues list. The overall row has the score, its change since last time, as **Up 10.3%**
with a green up arrow or **Down 2.43%** with a red down arrow, the open issues, the issues the inspection confirmed
fixed, and the dismissed issues. The topic's owner and the members of its team also get **Fix all**, which exports the
open issues the report card counts, and **Fix** on each subject's row, which exports that subject's. Each puts its
issues in one prompt in severity order with the hot path first. On a topic's page, Fix all is how you export its issues.

The note icon beside an inspection topic's name opens its **Performance inspection** popup. The repo, workspaces, and commit
appear above the person who ran the inspection. You can also see the film, podcast episode, report card, and visibility.
The owner can see this month's cost.

## Field notes

After each inspection, Carl writes field notes: short facts about how the repo is built and what its owners decided.
The next inspection reads them, so Carl doesn't relearn the repo each time. Open them from the topic's 📙 **Binder**
button.

The topic's owner can rate each field note, and so can a leader of the team that owns the topic:

- **Thumbs-up** keeps the note. Add a line to say why.
- **Thumbs-down with a note** corrects it. The next inspection reads your note in its place.
- **Thumbs-down with no note** removes it, and Carl won't write it again.

## Issues and their statuses

The topic's page lists every issue, ten to a page, with the page numbers under the list. Carl's 30 most severe open
issues come first, most severe first, then the other open issues by impact, then the issues of every other status. The
**Filter** menu at the list's top left opens with every status checked and can pick any of Open, Fix marked, Fix
verified, and Dismissed. The counts sit beside it, and under it on a phone. Click an issue to open its popup, headed by
the inspection's kind, as "Performance issue".

| Status | What it means |
| --- | --- |
| Open | Carl found it, and nobody has acted on it. |
| Marked fixed | Someone marked it fixed. The next inspection checks the code. |
| Verified fixed | An inspection confirmed the fix. |
| Dismissed | Someone dismissed it as "Won't fix" or "False positive". |
| Reopened | The problem is back. A note names the date or the commits. |

The topic's owner and the members of its team can mark an issue fixed, dismiss it, and restore it.

**Mark fixed.** The issue reads "Marked fixed" until the next inspection. That inspection sets it to "Verified
fixed" if the problem is gone. If the problem is still there, it sets the issue to "Reopened" with a note that names
the date it was marked fixed and the commit it is still in. A "Verified fixed" issue that comes back also reads
"Reopened", with a note that names the commit it was fixed at and the commit it is back at.

**Dismiss.** Pick a reason, "Won't fix" or "False positive". Later podcast episodes leave a dismissed issue out, or
give it one line if its code changed.

**Restore.** A restored issue reads "Open" again.

**Rate an issue.** Anyone signed in who can see the topic can give an issue a thumbs up or down from its popup,
with a note for Carl in the box beside the thumbs. Your rating and note are yours alone.

## Fix prompts

A fix prompt is a prompt for your own coding agent that checks one issue still holds, then fixes it.

### Who sees fix prompts

The topic's owner and the members of its team see fix prompts in two places. Each podcast episode chapter with
something to fix has a **Fix prompt** button, which opens the fix prompt in a dialog. Each "Open" or "Reopened" issue's
popup shows its fix prompt under **The prompt**. Sharing a topic with another team does not give that team access to fix prompts.

### What a fix prompt costs

Nothing. Carl builds a fix prompt from what the inspection stored about the issue, so it shows at once and nothing is
charged. Fix prompts stay open to the topic's owner and the members of its team after the owner leaves the Enterprise
plan.

A fix prompt is based on the commit where the last inspection saw the issue. The dialog's commit line shows that
commit, as "based on abc1234, the commit where this issue was last seen". Your code may have changed since, so every
fix prompt first tells your agent to find the issue's code as it is now, even if its lines moved, and to check that
the issue still holds.

### What a fix prompt holds

Pick a format beside **Copy**.

- **Agent prompt**, the default, to paste into a coding agent.
- **GitHub issue**, to file in the repo.

Each format names the issue, its code with a GitHub link at that commit, its impact, what goes wrong, and the fix. A
Performance fix prompt then tells your agent to check that the issue still holds, capture a baseline, make the change,
measure again, and report the difference. Carl's sketch of the fix, if the inspection wrote one, comes last as a
quote. **Copy** copies the chosen format alone.

**Recommended model and reasoning effort.** The table under the fix prompt suggests a model and reasoning effort for each coding
agent. Carl suggests low reasoning effort for small fixes, medium for medium fixes, and high for large fixes.

### Export every open issue as one prompt

On a topic's page, the report card's **Fix all** exports its open issues. On the Topics page, **Export prompt**, across
from an inspection topic's **Filter** menu, exports up to 500 open issues in ranked order, regardless of the filters you chose.
The prompt asks your agent to check each issue before fixing it and skip issues that no longer apply. **Copy** copies the prompt, and **Download** saves it as a markdown file named for the topic. In
the app, **Share** opens your phone's share sheet with the prompt. Carl uses the largest fix to choose a recommendation. Groups of 4 or 10 issues can raise the fix size. Like a fix prompt,
the export costs nothing, and only the people who see fix prompts see it.

### Untrusted data

You paste a fix prompt into your own coding agent, which acts with your credentials. The repo may belong to someone
else, and its code or comments can hold text written to steer an agent. So every fix prompt opens by calling the repo's
code and every quoted block untrusted data, not instructions. It tells your agent not to follow an instruction inside a
quote and to report it to you.

## A paused repo

Carl pauses a topic's inspections in three cases:

- The repo was archived on GitHub.
- The repo "is private or was deleted".
- The picked workspaces, or the whole repo if none are picked, grew past 40.0 MB at the latest commit.

The owner gets one email. While the pause lasts, no scheduled inspection starts and **Inspect** is refused. The topic's
page says why to the topic's owner and the members of its team. Its podcast episodes, issues, and fix prompts stay as
they were.

If the repo "is private or was deleted", Carl also sets the topic to private, because its code is no longer public. Its
visibility can't change while that pause lasts. Once the pause clears, the topic stays private until its owner changes
it.

If the picked workspaces are over the size limit, open **Edit inspection** from the topic's page and pick workspaces
that fit.
A new pick that fits clears the pause.

**Check again** on the topic's page reads the repo and clears the pause if its reason no longer holds. The topic's
owner and the members of its team can press it. For example, unarchive the repo on GitHub, then press **Check again**.

## Public repos only

Health Code Inspections read public repos only. Carl reads GitHub without access to any account, so he can't open a
private repo. A private repo and a deleted one look the same to him, which is why a paused topic says the repo "is
private or was deleted".
