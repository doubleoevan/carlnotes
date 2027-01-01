# Design

## Context

The full read of December 31 at `aeca30da` left 279 open issues in 691,598 lines. 155 of them are queries without a
limit and 66 are queries for each item of a list. The old formula summed all points and divided them by the lines in
units of 10,000 raised to 0.8, with a scale of 30.

## Decisions

### D1. Equal issues count as their square root

Within one finding type and subject the costliest issue counts in full, and the issue at place `k` counts
`√k − √(k − 1)` of its points. The lines count as their square root too. Both roots belong together: ten times the
lines with ten times the issues give the same score, for every mix of severities. The sum rises with every issue, so a
fix never lowers a score. Sorting by points puts the critical issues first, where they weigh most.

Rejected:

- `1 / k` instead. The sum grows so slowly that the hundredth place of a habit costs almost nothing.
- Full points for each critical issue. One habit with 17 critical places would then cost four times as much as the same
  habit does now, and the rule "each further issue adds less" would not hold.
- The old power of 0.8 for the lines. With falling weights a large codebase would score well for its size alone.
- A minimum of 10,000 lines. It would hide the issues of small projects, and the roots already soften them.

### D2. The scale is 100

The density is the sum of the points divided by the root of the lines. These are the densities of every full read that
we have:

| Reads | Density |
| --- | --- |
| Three open source projects, 40 reads | 0 to 48 |
| CarlNotes | 51 to 57 |
| 15 test projects with planted issues | 90 to 550 |

A scale of 100 puts 50% at a density of 69, between the real projects and the test projects. The middle between the two
groups gives a scale of 102. Without CarlNotes it gives 94. A scale of 100 has a plain meaning as well: in 10,000 lines
one point costs about one percent.

### D3. A report card names its formula

`scoreFormulaVersion` is 2 on new cards and missing on old ones. Two scores compare only if their versions match.
Calculating an old card again on each read would need the findings as they were at that time, and nobody stored them.
Only the last report of a Topic is shown, so one command can give it the new score. The command grades the stored
findings again and leaves a report alone if its counts no longer match them.

### D4. The merge is a view that the report card stores

The repeats of a query keep their rows, statuses, events and rechecks. The report card stores which finding each one
repeats, and every list leaves these ids out. So a repeat never looks fixed, a dismissed query keeps its repeats away,
and a repeat comes back by itself if only the query is fixed. No column and no migration is needed.

The repository map proves the path. It knows the calls between files and the lines with queries. The rule reads the text
of a call for a limit, and the calls inside one file. It covers `unboundedQuery` alone, because the other types describe
the calling code.

### D5. An absent answer needs a finished area

A recheck shows a model the stored words and the current code. After a partial fix the words no longer fit, so "absent"
is a correct answer to a narrower question than "is it fixed?". The finding pass asks the wider one. If it read the
area to its end and reports nothing, the issue is fixed.

All 11 reopened issues of the report had partial fixes. The problem that each one names today was already in the code
when it was called fixed. The stopped Inspection of December 30 closed four of them and had finished no area. The
Inspections of December 8 and 11 closed the other seven. An area could still end with files unread then. Since December
12 it has to read every file, so a finished area is the proof that the rule needs.

## Risks

- A subject counts as finished if a small share of its suspicions got no answer. An issue exactly there can still
  close too early.
- If only the query of a merge is fixed, its callers count on their own again. The score can then fall, because the
  report knows more than before.
- A stored finding of a file with more than 600 lines takes part in a merge if the lines around its symbol are
  unchanged.
