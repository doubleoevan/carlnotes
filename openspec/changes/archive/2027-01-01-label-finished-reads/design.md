# Design

## Context

Publication marks a report with any gap as incomplete. It adds `incomplete` to the read reasons and stores `isPartial`
and a label such as "Partial: 7 of 7 areas" on the report card. The baseline, the estimates, the scheduled Inspections
and the score change read these fields.

`hasOnlyFollowUpGaps` already tells which gaps leave a read finished. The baseline uses it. What readers see doesn't.

## Decisions

### D1. Decide the label when a report is read

The stored fields stay as they are. Two small functions beside `hasOnlyFollowUpGaps` return what readers see: the
report card without its partial fields, and the read reasons without `incomplete`. The Topic page, the Inspection log,
the report and the email call them.

So the reports in production change without a write, and nothing that depends on the stored fields changes.

### D2. The rule reads two stored columns

A report misses only follow-up checks if all three are true:

- It has a report card, and the card lists no unfinished area.
- Each recorded gap is a follow-up check, or a provider that failed. A report without a recorded gap doesn't count.
- An outage is recorded together with a missed recheck.

The gaps alone aren't enough. A read can end without opening every file of an area, and only the card lists that area as
unfinished.

The card alone isn't enough either. A small read covers all its areas in one conversation, and an area counts as read
once its last file is open. An outage before the model answers leaves no unfinished area on the card. The workflow
records a missed recheck with every outage of the follow-up checks. Without one, the outage cut off the read or its
architecture read.

Both columns are stored without encryption: the gap counts in `recovery_metrics` and the report card. The encrypted list
of gaps with its file paths stays out of the Topic page.

### D3. A report without a score keeps its label

A report card with no finished area has a label such as "0 of 7 areas finished" in place of a score. The card keeps it
in every case.

### D4. Name the gap, not the label

A gap without a file or package used to show "Partial read" in bold and its name below. Now its name is the bold line.
This is right for finished and for partial reports, so the shared report needs no second rule.

A report card without a partial label but with coverage gets "Some checks are still due." The old sentence, "This read
is partial.", stays for a report without a report card. This also corrects a complete report with a few leads without a
verdict, which said that it was partial.

Such a report also listed those leads under "Areas Carl didn't finish", because the report read passed them on as an
unfinished area. Now they stand on their own, and under that heading only if an area is unfinished.

## Rejected

- Storing a different label at publication. The published reports would stay wrong, and the score change compares the
  stored flag.
- A new field in the response. Leaving out two optional fields works in every client.
- Comparing the scores of a finished report and a complete one. It changes a scoring rule, and nobody asked for that.

## Risks

- A small read that an outage cuts off still says "Partial: 4 of 4 areas" and keeps its score, as before. Grading it as
  unfinished would take the score off the Topic page, which is a decision for the owner.
- The score change still needs the same stored flag on both reports. The next complete report after one with missed
  checks shows no change, as before.
- The Topic page now reads the report card of the last Inspection, and the Inspection log up to 20 of them. Both leave
  out the merged findings, the only part that grows with the number of issues.
