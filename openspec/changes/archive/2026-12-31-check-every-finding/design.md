# Design

## Context

The architecture read, the rechecks of stored findings and the second check of each new finding share one allowance. It
was fixed at $15 for every kind and could only fall. A second check cost about 6 cents in production, so $10 paid for
161 of them.

The stored exchanges of our tests give the costs on Opus: 507 second checks at 4.9 cents on average, 7.4 cents at the
90th percentile and 14.1 cents at most. A recheck of a stored finding costs 2.2 cents on average. Fable costs twice as
much.

## Decisions

- **15 cents for each finding.** That is more than twice the average on Opus and above the average of 12 cents on
  Fable. A finding that needs a recheck and a second check fits as well.
- **$15 stay the least.** A small Inspection gets what it got before.
- **The reservation is the most.** The allowance ends where the 1,500 cents of the recording begin. It subtracts the
  finding pass, the context and any other charge of the Inspection.
- **The architecture read keeps a third of $15.** It reads the repository once, so the number of findings says nothing
  about its cost.
- **Calculate it after the finding pass and again before the rechecks.** The first place knows the new findings. The
  second one also knows the stored findings that the pass did not report. An Inspection that saved $15 under the old
  rule gets the larger amount at the next of these two places.
- **A saved allowance never falls because of this rule.** Findings can leave the read when two of them are merged. The
  saved amount stays, unless the reservation has less left.
- **One order for every check.** Critical findings go first. Then come the ones that an earlier Inspection left without
  a second check, then high, medium and low severity. New and stored findings share one queue. A new finding goes before
  a stored one of the same place, because a new Security finding needs its check before it is shown.
- **Rechecks keep half free if a finding is critical.** Rechecks run before the second checks. Without this rule they
  could use a small allowance alone. Security had the rule before.
- **A refused check is no error.** The dispatcher holds the highest possible price of a call before it sends it, about
  $1.30 on Opus. If that no longer fits, the check stays open, the report says so and the step goes on.
- **Title batches in the title step itself.** The Inspection, the stopped read and the backfill all use the same loop. A
  call that fails keeps the titles of the batches before it.
- **The share of leads that becomes a finding is measured.** Of 1,110 leads in public repositories it was 25 percent for
  Performance, 40 for Quality and 14 for Security. A price that a Topic learned from its own Inspections already holds
  its second checks, so it does not change.

## Risks

- The recheck step has 30 minutes for each of three attempts and makes 4 calls at a time. At 17 seconds a check that is
  about 420 checks for each attempt. A larger report continues with its saved results in the next attempt.
- The last $1.30 to $3 of an allowance cannot be used, because a call needs room for its highest price. The $15 cover
  it.
- An Inspection whose recheck step ended before the release keeps its unchecked findings until the next Inspection.
