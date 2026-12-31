## 1. Go on after a stopped worker

- [x] 1.1 Send no new request once the worker is told to stop, and schedule the pass again.
- [x] 1.2 Close the open requests of a stopped worker, keep their holds and ignore their late outcomes.
- [x] 1.3 Keep blocking a request whose answer was lost while its worker ran.

## 2. Run requests side by side

- [x] 2.1 Let the finding roles of one batch hold reservations together.
- [x] 2.2 Add the shared helper with one limit, step numbers, a write queue, the Budget wait and the outage pause.
- [x] 2.3 Read file batches side by side after the first one.
- [x] 2.4 Judge files side by side, each on its own copy of the pass, and restore the order of the findings.
- [x] 2.5 Count provider failures for each file alone and give an outage after new responses its own hour.
- [x] 2.6 Let a file wait only for the earlier files whose reports its next request can depend on.

## 3. Prove it

- [x] 3.1 Compare random answer orders with one request at a time.
- [x] 3.2 Test the limit, Stop, the time limit, the Budget, an outage and a worker shutdown with several requests open.
- [x] 3.3 Resume checkpoints of the previous release in the read and in a judgment, and read a new checkpoint with it.
- [x] 3.4 Test two kinds on one repository at once.
- [x] 3.5 Run the pinned 40-file Performance sample in both orders and project the whole repository.

## 4. Ship

- [x] 4.1 Update the guides, verify the specs and run the full gate.
- [x] 4.2 Audit names and comments and write the hand-off.
