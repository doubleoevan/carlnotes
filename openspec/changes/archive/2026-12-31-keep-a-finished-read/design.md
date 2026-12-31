# Design

## Context

Three places drop a read today. The check step clears it if one second check has no answer or one earlier issue could
not be verified. The publication clears it for any gap of the report. The status write then skips the baseline and its
commit because of the `incomplete` mark.

## Decisions

- **One function decides.** `hasOnlyFollowUpGaps` is true if a report has gaps and each one is `recheck`,
  `earlierRecheck`, `guidance` or `package`. All three places ask it. A new gap reason drops the read until somebody
  adds it to the list.
- **The stored read proves the finished pass.** The finding pass stores its read only at its end, with every area
  finished. An Inspection that failed in its check step has the gap `recheck` alone and keeps its read too.
- **The mark `incomplete` stays.** It still means a partial report. The report card, the price history and a second
  start on the same commit read it as before.
- **The last checkpoint names the unverified issues.** An issue without its second check has no fix guidance, so it is
  checked again without this change. An issue whose recheck is missing looks verified in the next Inspection if neither
  its file nor its evidence changed since the kept read. The next Inspection therefore reads the results in the
  checkpoint of the baseline's Inspection. It counts no file as unchanged for an issue without a result, so the model
  sees the callers that changed. No new field is saved.
- **Unverified issues go right after the critical ones.** An incremental Inspection can afford only part of the rechecks
  of a repository with hundreds of issues. Without this place, the same issues would be left over each time.
- **A selected dispatch waits in the checkpoint too.** The next Inspection adds the file of a dispatch that got no
  decision to its own selection.
- **A quiet repository is inspected again.** The scheduled run skips an unchanged commit only if the last report made
  every check. That is today's behavior, because a partial report never moved the commit.
- **Packages.** An incremental Tech Stack Inspection asks each registry again, so a missing package answer never stays
  hidden. The takeaways keep their rule: an incomplete package list retires none.

## Risks

- An issue that may have moved stays open and unverified in each Inspection, and the report stays partial, as today.
  The issue costs no model call.
- Older Inspections without recorded gaps keep the old rule and drop their read.
