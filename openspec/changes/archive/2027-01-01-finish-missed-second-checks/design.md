# Design

## Context

`findInterruptedInspection` decides at the pin whether a full read goes on from the last one. It takes a failed read and
a published one whose gaps name an error or an outage. It leaves a report that misses single checks to a read of the
newest commit, because such a read is normally the baseline of a small one.

The Performance read of December 31 is the exception. Its report has one gap, `recheck`, which covers the rechecks of
earlier issues and the second checks of new ones. Its release dropped the read because of this gap. Its saved position
holds every verdict, the issues, the architecture and the checks made so far.

## Decisions

### D1. Missed double-checks count as an interruption if no read is stored

The rule asks for both: every gap is `recheck`, and the Inspection has no stored read. A report with a stored read keeps
its cheaper path. All other conditions of a takeover stay, such as the same owner, model and folders.

The workflow already skips what the position holds. The finder sees a finished pass and sends no request, the
architecture is taken over, and only the checks without a result are made. The publication then stores the read.

### D2. The comparison takes the start of the first Inspection

A mark counts against an Inspection only if it is newer than the Inspection's start, because the code was read then. An
Inspection that continues others reads the commit that the first of them pinned. So the comparison now takes the start
of the first one, found through `resumedFrom`.

### D3. A takeover finds out again which checks give no guidance

Two fields of the position remember the second checks that gave no fix guidance. They keep a restarted worker from
paying for such a check again and mark the report as incomplete. A takeover kept both, so the report had its gap even
after every missing check was made. A takeover now clears both.

Only a check without an answer is sent. Each answer is stored under its request, and all Inspections of a chain share
these answers. So an answer without guidance, a cut one and a doubt end as before, without a charge, and the gap stays
true. An Inspection that continues no other one has no saved answers and asks again.

An issue that a check rejected has left the report and is not checked again.

### D4. A takeover keeps the version of the area rules

A takeover counts the usage from zero. The report reads from the version in the same object whether the areas without
files are known. A pass that goes on sets the version again, but a finished one has no further step. So the takeover
keeps it.

## Rejected

- Continuing a report with any later check missing. A Tech Stack report that misses package data would stay on its old
  commit for a week.
- Writing the missing baseline into production by hand. It needs the private read and a change to production's data.
- Keeping all usage counters. A later quote would count their tokens and dollars twice.

## Risks

- The page still quotes the price of a whole read, about $273, and holds twice that until the report is published. The
  rest is released then.
- Only the last Inspection of a Topic is continued. Any other start of this Topic before the fix is live hides the saved
  position. Its schedule is paused.
- A retry at a commit that didn't move leaves a mark from between the two starts as it is. The next Inspection of a
  newer commit judges it.
