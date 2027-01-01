# Design

## Context

A saved position belongs to one commit, because each verdict depends on the files of that commit. `read()` of the
checkpoint store finds the Inspection before and takes its position over, but only at the same commit. The pin always
took the newest commit, so an owner could continue only until the next push.

## Decisions

- **The pin decides.** `findInterruptedInspection` runs before the commit is stored. If it finds a read to continue, the
  pin stores that read's commit and the size measured there. Every later step reads the row, so nothing else changes.
- **One search for both.** The pin and the checkpoint store share `findResumableInspection` with every condition of
  today: Topic, owner, kind, model, payer, provider, visibility, policy and folders, a manual full read, no Stop, no
  used-up Budget. The pin adds four: the earlier read is full, it failed or has a gap for an error or an outage, it
  started within seven days, and no open request of it blocks the new one.
- **The plan stays full.** The new row takes over the reasons of the earlier full read, so the plan at the old commit is
  full again. `incomplete` stays out, because it only marks a finished report.
- **A start without a saved step hides nothing.** Its revision is 0, or empty if it was refused before its workflow
  began. The search looks past it, unless its finding pass finished without a step. If no saved work is found, the
  checkpoint store takes such a start as before, because an answer that it paid for still counts at the same commit.
- **A continued Inspection counts from zero.** At the takeover its pass starts with nothing spent and with the limit of
  its own row. The architecture read and the checks that it takes over cost it nothing either. `inheritedCents` and
  `usage.inheritedDollars` keep what the earlier ones spent, as a record. Security shows why. It spent $469, and its
  next limit is $136 to $289, so it would have ended at once.
- **The total can't run away.** An owner has to confirm a price for each start. Each start stops at twice that price, or
  earlier if the month's Budget has less left. One that uses up its limit can't be continued.
- **Missing credit is a refusal.** Anthropic answers with status 400 and one of two fixed sentences. The retry reads the
  body of a 400 only and treats these two like the statuses 401 to 404 and 429. Nothing is charged, the pass pauses at
  once, and the operator gets the notice of a paused provider. Any other 400 fails as before.
- **Requests of the whole chain are closed.** The rule is the one between two attempts: the platform pays, no bill is
  known, and the response was not lost. The holds stay in the earlier Inspection. A request after the report, such as
  one for a podcast script, has no part in the new Inspection and no longer blocks it.

## Rejected

- Moving the verdicts to the newest commit. An interrupted read has no stored evidence to compare the files with.
- Continuing every report with gaps. A finished read is a base for a small one, which costs less.
- A button of its own. The owner's normal start is enough, and there is one rule to explain.
- A limit for all starts together. It would stop a large Inspection at another number, with its work unfinished.

## Risks

- If GitHub no longer has the old commit, each start fails until the seven days are over. Another choice of folders or
  another model reads the newest commit at once.
- The estimate shows the price of a whole read, so more is reserved than needed. The rest is released at the end.
- A customer's own account without credit still ends the read. The proxy for customer keys returns only the status 400.
- The older code subtracts the earlier spend from the limit. A rollback while a continued Inspection runs would end it
  with a used-up Budget, and it couldn't be continued again. Roll back only when none runs.
