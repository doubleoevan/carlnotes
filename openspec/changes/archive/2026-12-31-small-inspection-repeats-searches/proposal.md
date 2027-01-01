# Proposal

## Why

A judge that can't settle a lead from the first question looks around with tools: it lists folders, searches and reads
files. Its verdict then depended on every file of the repository, so the next small Inspection asked it again after any
commit. Each of these leads costs about 54 cents, because it takes a whole session.

In three public projects 4% to 10% of the leads needed such a session. At these shares one commit to CarlNotes costs
$95 to $142 for Performance, $194 to $237 for Code Quality and $92 to $108 for Security. The pass stops at twice its
estimate, which counts these leads at the average price. So 11 of 17 Performance passes and every pass of the other two
kinds would stop early, store nothing and stop at the same place the next week.

## What Changes

The rule of the small read now covers what the judge looked up itself: **ask the model again only if it would be shown
something else than last time.**

- A verdict lists each different tool call of its session, with a digest of what the call showed.
- The next small read makes the same calls over the files that the lead may see now. It asks the lead again only if one
  of them shows something else.
- The digest leaves out the sizes in a folder list and the line numbers of a search and of the repository map, because
  an edit elsewhere moves them.
- A verdict from before this change keeps the old rule. It is asked once more after the next change.
- The estimate adds the sessions that the asked leads need beyond the usual share. Without this the first small
  Inspection after the release would ask all old searched verdicts, stop at its limit and store nothing.
- A search skips a file that doesn't contain the text before it splits the file into lines. Its result stays the same.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-file-notes` covers what a verdict depends on after its judge used tools.
- `inspection-read-planning` covers the sessions in the estimate of a small read.

## Impact

Over 20 steps of this repository's history, 18% of the searched Performance verdicts are asked again, 14% of the Code
Quality ones and 9% of the Security ones. Before, it was all of them. The sessions in this replay are simulated after
152 stored ones.

| One commit to CarlNotes | Before | After |
|---|---|---|
| Performance | $95 to $142, 11 of 17 stop early | $8 to $77, none stops |
| Code Quality | $194 to $237, all stop early | $9 to $100, none stops |
| Security | $92 to $108, all stop early | $2 to $31, none stops |

The first small Inspection of each Topic after the release still costs the price on the left, but it finishes.

No prompt, tool, schema, model, repository map or reader version changes, and no verdict gets another identity. A
verdict has one new optional field, which an earlier release ignores.
