# Design

## Context

A test with 20 issues on a database of its own showed the fault. After an attempt ran out of time with four open
requests, 4 of 20 issues were checked, and the second attempt failed at once with "Inspection outcome unconfirmed or
already committed". The finding pass had the same fault and got its repair in the change
`send-lost-finding-requests-again`, which left the later steps out.

## Decisions

- **One list of roles.** `repeatableInspectionCallRoles` names the finding pass, the architecture read, the rechecks,
  the second checks and the titles. The closing in the database and the mark of a lost response both read it. Each of
  these answers is stored with its charge under its own key, so a repeat never replaces or charges a finished one.
- **Field notes, ranks and scripts keep the old rule.** They come after the report and are optional or have their own
  retry. Their requests stay out of this change.
- **The old attempt cannot interfere.** Its deadline is the end of its 30 minutes. After it, the client sends no
  request, and the database accepts no write of that attempt. The next attempt can close its requests at once.
- **An interrupted check does not reduce the next attempt's limit.** Its hold is $1.30 to $2.60, and its cost is
  5 to 14 cents. Eight holds would use up a small limit. The finding pass keeps its holds in the committed amount, as
  before.
- **The owner pays once.** A worker that only lost its connection to the scheduler can still save an answer after the
  next attempt sent the same check again. The settlement records both bills and charges the owner for the repeat alone.
- **Eight checks at a time.** The finding pass and the checks never run at the same time, so one Inspection still has
  at most eight requests open. The provider's waiting times and retries are the same for both.
- **Batches of 500.** An issue takes up to 29 parameters, so a batch takes 14,500 of the 65,535.
- **One queue.** The stored issue of a rejected report takes that report's slot. A queue of its own came after every
  other check, so a small limit could leave out a critical issue.

## Risks

- A provider can bill a request that was interrupted. The platform pays for it, at most eight for each attempt.
- An attempt that stops during its last try leaves its requests open for the steps after the report, as today.
