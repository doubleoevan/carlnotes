---
title: Health Code Inspections
description: >-
  Carl reads a GitHub repo and finds performance and maintenance issues. What an inspection costs, when it runs, what it
  makes, and how a fix prompt turns an issue into a change.
sidebar:
  order: 9
---

Carl reads your GitHub repository for performance issues or changes that take more work than they should. Carl and Vienna explain the findings in the Health Code
podcast. Open **Fix** for one issue or **Fix all** for a group. You can copy the prompt into your coding agent
as often as you like. Carl prepares the guidance during the inspection, so opening or copying it costs nothing.

## Quality inspections

A **Quality inspection** asks what would make your next change hard. For example, two copies of the same shipping
rule can drift apart when you update one. Two calculations for unrelated policies can look identical and still belong
apart. Carl checks callers and the rule each copy implements.

| Subject | What Carl checks |
| --- | --- |
| Duplication | Repeated logic, contracts, labels, UI patterns and test setup that need the same change |
| Cleanup | Unused dependencies, obsolete branches and layers that pass work straight through |
| Structure | Import cycles, misplaced code and separate responsibilities that get in each other’s way |
| Naming and comments | Misleading vocabulary, contradictory comments and unexplained workarounds, grouped by module |
| Consistency | Different ways of handling the same operation or checking its types |
| Conventions | Departures from written rules and documentation that no longer matches the code |
| Agent readiness | Missing, outdated or conflicting instructions, commands and entry points |

Carl follows your repository’s written rules, including local exceptions. He reads AGENTS.md, CLAUDE.md,
contribution guides, skills, Cursor rules and domain vocabulary as evidence. A local rule takes precedence over
general practice. Length, nesting and the number of exports can prompt a closer look. A Structure issue requires
separate responsibilities and a change they make harder. An accurate comment that restates the code is fine.

Quality issues go up to high. Naming and comments stops at medium and Agent readiness at low. **Report** uses
the same percentage calculation as Performance. Open **Sort** to change the order. **Severe** ranks issues by severity,
then by how many modules and places the fix touches. Reopened issues come first on a tie. **Recent**
puts the issues Carl saw most recently at the top. Use **Subject** to filter the list.

## What you need

Every signed-in account can create one free monthly Quality inspection for a public GitHub repo. The topic starts private.
The inspection includes the podcast and film. The first read covers the selection. Later reads follow changes and skip an
unchanged default branch. Daily spending limits can delay a run. Pausing the topic keeps your place. If you switch to paid inspections, the preview shows your plan’s frequency. The topic keeps its history and visibility. This topic uses neither a paid repository slot
nor a topic slot. **Inspect your private repo** on a public inspection page opens the web setup for paid access.

[Enterprise](/docs/account/plans-and-limits/) includes one active repository. Growth includes three and Scale
includes ten. If you switch to a smaller plan, choose which repositories stay active. Paused inspections keep
their history.

For a public repository, you can paste its GitHub URL. For a private one, choose **Connect GitHub**.
On the web, GitHub opens in the same tab. Select the repositories Carl can read and authorize CarlNotes.
When you return, search **Connected repositories** and choose a repository.

## Create an inspection

1. Press **New Topic** and pick **Inspection**. Choose **Performance** or **Quality**.
   Security and Tech Stack are coming soon.
2. Select a repository or paste its public GitHub URL and choose **Estimate cost**. Carl reads the repo and shows its title, its tags, when it runs,
   its visibility, and a table of its workspaces at the bottom, with the size at the right.
   For a paid inspection, the estimate appears below the table, for example "About $24.30". A small selection shows "Minimum $5.00". In an
   empty url box, the right arrow key fills in `https://github.com/`. In the app,
   swipe right on the empty box.
3. Keep the title or type your own. It starts as the repo's name and the kind, as "Chatwar Performance" for
   `doubleoevan/chatwar`. The tags start with **Health Code**. Take it off or add your own.
4. Pick a weekday and time in UTC. For a monthly inspection, also pick the week of the month. Private repositories stay private.
5. Switch on workspaces if you want Carl to read less of the repo. The estimate follows what you pick and flashes as it
   changes.
6. Press **Start inspection**. The first inspection starts right away. **Cancel** closes the dialog.

The estimate is free. For a paid inspection, the topic owner pays for the work the inspection does, even when a teammate starts it.
The estimate takes the size of your selection and past inspections into account. A full read includes time for
the architecture review, checking earlier issues, writing fix guidance and producing the episode and film.

You can change the schedule and workspaces under **Edit inspection**. A public repository starts with a private
topic unless you choose another visibility.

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

Carl reads the whole selection when you create the topic. After that, he checks monthly on Enterprise and weekly on
Growth and Scale. A scheduled inspection skips an unchanged commit.

On a paid topic, choose **Inspect** to check a change sooner. Carl reads the changed files and follows their connections to other
code. He checks earlier issues, including those you marked fixed. If the change is too broad or the last full
read is too old, he needs another full read. Review the cost estimate before you start. As the owner, you can also
choose **Full inspection** on the same commit.

A scheduled inspection can switch to a full read automatically when the budget covers it. Carl lets the owner know.
If the budget falls short, the inspection waits for funds.

**Inspect** pauses once the month's spend reaches 80% of the coffee fund, and scheduled inspections keep running.
See [When the coffee fund runs low](/docs/account/plans-and-limits/#when-the-coffee-fund-runs-low).

## What an inspection makes

After each Performance inspection, Carl ranks the open issues by severity: how often the slow code runs, how its cost grows with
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
its size. One medium issue in 10,000 lines scores 90.48%, and one critical Performance issue on a request path in the same lines
scores 36.78%. The score rounds down, so only a repo with no counted issue scores 100%. A dismissed issue never
counts, and neither does an issue in code the latest inspection didn't read. Each inspection kind has its own subjects. For example, Performance grades Database queries, and Quality grades Structure.
Each row shows the subject’s score and its open issues by severity. Tap a subject's issues to
show only its open issues in the issues list. The overall row has the score, its change since last time, as **Up 10.3%**
with a green up arrow or **Down 2.43%** with a red down arrow, the open issues, the issues the inspection confirmed
fixed, and the dismissed issues. The topic's owner and the members of its team also get **Fix all**, which exports the
open issues the report card counts, and **Fix** on each subject's row, which exports that subject's. Each puts its
issues in one prompt, up to 500. Performance uses severity with the hot path first. Quality uses **Severe** even when you sort by **Recent**. Both leave out issues the latest inspection didn’t read. On a topic's page, Fix all is how you export its issues.

The note icon beside an inspection topic's name opens its inspection popup. The repo, workspaces, and commit
appear above the person who ran the inspection. You can also see the film, podcast episode, report card, and visibility.
The owner can see this month's cost.

## Binder

Choose **Binder** beside the **Audit log** to see what Carl has learned.

- The **Inspection checklist** guides the next inspection of this topic. The count beside **Binder** shows how many
  notes are in this tab. Your corrections stay with this topic.
- The **Codebase checklist** covers the repository. Other inspections of the same repository under the same owner and
  team can use relevant notes. Choose **Filter** to narrow the list by subject. All subjects start checked.

The topic owner or a leader of the team that owns the topic can rate an audit note.

- **Thumbs-up** keeps the note. Add a line to say why.
- **Thumbs-down with a note** corrects it. The next inspection reads your note in its place.
- **Thumbs-down with no note** removes it, and Carl won't write it again.

## Issues and their statuses

The topic lists ten issues per page. In Quality, **Sort** defaults to **Severe** for all open and reopened
issues. Choose **Recent** to see what Carl last found. In Performance, the 30 highest-ranked issues come
first, followed by the other open issues by impact, then issues with other statuses.

The **Filter** menu at the list's top left opens with every status checked and can pick any of Open, Fix marked, Fix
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

A local Quality fix describes a direct edit. For a coordinated move or split, the prompt asks your agent to propose
an OpenSpec change first and names the destinations and imports. For a Naming and comments issue, **Copy Rule**
copies instructions for updating the written convention. **Copy Sweep** copies instructions for applying it across the module. Both count
as one issue in the export.

Carl can draft an AGENTS.md for a module with two entry points and at least 25 source files or 5,000 lines.
A smaller module can qualify when two local rules would otherwise be easy to miss. The draft cites files showing
the module’s responsibilities and entry points. Carl skips modules that inherited guidance already covers.

### Export open issues as one prompt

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
- Carl lost access to the repo. The GitHub App may need access again, or the owner may have deleted the repo.
- The picked workspaces, or the whole repo if none are picked, grew past 40.0 MB at the latest commit.

The owner gets one email. While the pause lasts, no scheduled inspection starts and **Inspect** is refused. The topic's
page says why to the topic's owner and the members of its team. Its podcast episodes, issues, and fix prompts stay as
they were.

If Carl loses access, the topic stays private during the pause. After you restore access, an inspection that has read
private code stays private. For a public repo that has never shared private code, the owner can change visibility again.

If the picked workspaces are over the size limit, open **Edit inspection** from the topic's page and pick workspaces
that fit.
A new pick that fits clears the pause.

**Check again** on the topic's page reads the repo and clears the pause if its reason no longer holds. The topic's
owner and the members of its team can press it. For example, unarchive the repo on GitHub, then press **Check again**.

## Private repositories

Carl uses the GitHub App’s read access to get the selected files at one commit. If you remove the repository from
the installation, suspend the app or uninstall it, inspections pause. Restore access in GitHub and reconnect the
repository. Choose **Check again** on the topic to resume. If a public repository turns private, connect it with the GitHub App first. An inspection that reads private code stays private even if the repository later goes public.

An inspection sends relevant code, file names and context to the model provider. Your provider’s data retention
terms apply. CarlNotes keeps encrypted inspection text, findings and takeaways. Reports, recordings and films can
include details from your code. Consider who can access the topic before inviting anyone.

## Use your own model key

If you use your own model key, open **Account** and find **Connected AI keys** under **Settings**. Set a monthly model limit in US dollars.
Your provider bills the model calls. The CarlNotes subscription covers speech and film.

- **Anthropic**. Enter an API key for an account that can use your chosen model.
- **OpenAI**. Enter a project API key. Your project must have access to a tested model.
- **Amazon Bedrock**. Choose the AWS region. Use an IAM role with the external ID shown in your account,
  or enter your access key ID, secret access key and session token if required.
- **Google Vertex AI**. Enter the project, location and service account JSON for a project with access to the model.

Choose **Connect API key**. CarlNotes checks access without sending your repository code.
A model can appear in the list before it passes the inspection tests. Use **Refresh** to check access again.
If no tested model is available, inspections wait. CarlNotes won’t switch the bill to another account.
