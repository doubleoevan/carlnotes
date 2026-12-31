# Design

## Context

A stopped worker's open request already keeps its hold, closes without a charge and is sent again. A request that loses
its response while its worker runs still blocks every later request of the Inspection.

## Decisions

- **One rule for both.** A lost request is closed the way a stopped worker's request is: status `failed`, no cost and the
  hold in `unbilledHoldCents`. A bill that arrives late replaces the hold. The code of the version before reads such a
  row, so a rollback goes on.
- **What counts as lost.** A connection that closes, a 500, 502 or 504 of the gateway, a body that breaks off and a 200
  without usage. A refused request, a rate limit and a provider stop have a known outcome and keep their own rules.
- **The count lives in the database.** The loss is counted under the lock of the Inspection's row, so two losses at once
  or a restarted worker cannot pass the limit of 25. The 25th request stays open, which ends the pass as today.
- **Wait before the next try.** Wait up to 15 seconds after the first loss and up to 30 after the second. The third in a
  row pauses the Inspection, and the workflow's outage timer takes over.
- **Pause at once if all eight open requests lose their responses.** Three tries of eight files would use up 24 of the
  25 losses in one incident. After the pause a single request checks the provider before the others follow.
- **The platform pays for the risk.** The provider may bill a lost request and its repeat. Only the answered request is
  charged to the owner.

## Risks

- A gateway that answers every request with a 502 pauses the read after 8 to 15 losses, and each check after a wait
  loses up to three more. The 25th ends the read as partial, after about 10 to 20 minutes without a single answer.
