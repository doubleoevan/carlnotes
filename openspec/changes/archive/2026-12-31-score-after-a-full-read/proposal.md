# Proposal

## Why

The first full read of CarlNotes scored 5.57%. Its issues are real, but the score says more about the formula than
about the code. The formula was set when Carl read only a part of a repository. It adds up every issue in full, so one
habit in 150 places costs as much as 150 different mistakes. A small project fares no better: 35 small issues in 5,481
lines score 8%.

The same report has two more faults. It shows 13 queries a second time, at a function that only calls them. And 11 of
its issues read "Reopened" although the problem never went away. Each had a partial fix, and Carl called it fixed on a
model's word alone. A stopped Inspection that had finished no area closed four of them. Two older Inspections closed
the other seven, at a time when an area could end with files unread.

## What Changes

- Score a repeated issue less each time. Four equal issues of one type in one area cost as much as two.
- Set the scale again from full reads: CarlNotes, three open source projects and our test projects. In 10,000 lines
  each penalty point now costs about one percent.
- Show no change in score between two reports whose scores come from different formulas.
- Count one query as one issue. Leave its repeats out of the counts, the score and every list, and bring one back if
  only the query is fixed.
- Close an issue on a model's word only if the Inspection read the issue's area to the end.

Severities, prompts, questions and saved verdicts stay as they are. The change needs no new model call. An issue that
stays open is checked again by the next Inspection, like every other open issue.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-report-cards` has the new formula, its version and the rule for comparing two scores.
- `inspection-findings` covers repeated queries and the proof that an issue is fixed.

## Impact

The change covers the report card, the merge at the end of a read, the check step, the publication and the reads that
list issues. The stored report card has two new optional fields, and the checkpoint has one. No prompt, workflow step
or database column changes. A published report keeps its old score until the next Inspection of its Topic, or until
someone runs `bun run inspection-reports:rescore --apply`.
