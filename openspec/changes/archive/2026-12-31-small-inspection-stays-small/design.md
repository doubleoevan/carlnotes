# Design

## Context

A shared read stores a note for each file and a verdict for each lead. A small read finds all leads again from the notes
of the whole repository. Then it has to choose which leads to ask again. Each verdict names the files that it depends
on with their hashes, and the searches that it used with their results.

These pins see a changed and a deleted file. They don't see an added one: a new settings file with a queue limit changes
no pin of the verdict "no setting limits this queue".

## Decisions

### D1. Compare what the question would show now

For each verdict that still holds, the read builds the list of linked files that its first question would show now. If a
changed file is in it that the verdict doesn't depend on, or with more lines than before, the lead is due. The code that
builds the question makes this list, so the two can't drift apart.

Only changed files and the files right beside them are compared. A verdict can come from a question about several leads
of one file, and another grouping shows other files. Comparing every file would ask such a lead again in each read.

Rejected:

- Ask again about every worker and every model call after any changed settings file. CarlNotes has 91 such leads, and
  most settings files say nothing about them.
- Keep walking the call graph to its end. No question shows these files, unless the judge asked for one, and then the
  verdict depends on it.

### D2. Ask about limits alone too

Leads of one file share one question, and it may show only the files that all its leads may see. A query beside a worker
hides every settings file. So a changed limit is also compared with the question that the worker would get alone.

### D3. A file counts as far as the question shows it

A question shows up to 24 linked files and names 24 more. Before, a change in any of them made the verdict outdated. Now
a file that is only named is stored as the hash of none of its lines. It makes the verdict outdated once it is gone or
once the question would show its lines. This reuses the form that a guide already has, so the stored format is the same.

### D4. The pass and its estimate choose with one function

`selectDueLeads` decides for both, and `loadLeadJudgmentInstructions` gives both the same identities. If the verdict
prompt can't be loaded, no earlier verdict matches, and the estimate counts every lead. Too high is safe, because the
price is an upper limit and unused money is released.

### D5. A recheck follows the direct neighbors

A recheck shows the issue's code, up to six functions that it calls, its cited places and, for Security and Performance,
up to four changed neighbors. It never shows a file two steps away. So only these files make it due. The digest of the
evidence covers the cited places, and for issues about limits also the files on their call path.

An issue that the last Inspection left unverified has no record of which neighbor changed. Its recheck shows the files
that changed now first and then other neighbors, with the words "may have changed".

Rejected: keep the top-level folder as the area of a change. In this repository it is `packages` or `apps`, so one
changed file made every issue due.

### D6. An outage after the read is a missed check

The read is stored only after every area was read to its end. So a stored read beside the gap `outage` proves that only
checks are missing. The next Inspection makes them. A start by the owner then reads the newest commit, because there is
no read left to continue.

### D7. A second check depends on what its judge can read

The judge has no tools. Of a guide it reads the path, the folder, the first 2,000 characters, whether the text is cut
and the headings. The request also holds the hash of the whole guide and the line of each heading. Both stay in the
request and leave its evidence, so the request doesn't change and needs no new evaluation.

## Risks

- **A new test for an open Security issue.** A recheck shows tests with the exact words of the expected behavior. A new
  test makes no issue due, as before. A test doesn't remove the problem, and it is read once the code changes.
- **An estimate from just before a prompt change.** An estimate lives 15 minutes, and a changed prompt reaches a process
  within 5. A start in this window can stop at its limit once. The next estimate counts every lead.
- **A file that leaves the view of a lead** makes nothing due, because the question shows less and not more.
- **A secret value that is new in one file** is hidden in every file, also in those that nobody changed. The note of
  such a file is written again and its leads are asked again. A verdict that only shows the file is kept, because
  nothing but the hidden value changed.
