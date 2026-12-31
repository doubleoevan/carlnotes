# Design

## Context

`readMissing` waits for each file batch and `judgeFiles` for each file. The pass, its conversation, its step number and
its receipt belong to one request at a time. The older finder already reads three subjects side by side with
`withInspectionBatch`, `runWithConcurrency` and `inspectionWriteQueue`.

A run of the previous code proved the second problem. A worker stopped in a file read, in a follow-up or in a tool
session leaves its request pending. Every later attempt is refused with "Inspection outcome unconfirmed".

## Goals / Non-Goals

Send the same requests, only sooner. Keep each note, digest, prompt, model, batch, verdict rule, Budget and time limit.
Resume a pass that started on the previous release. Don't change how an answer that the provider lost ends a pass.

## Decisions

1. **One helper for reads and judgments.** `parallelFileRequests.ts` holds the limit of eight, gives out step numbers,
   stops new requests, and merges each answer into the pass inside one write queue. The pass takes an answer over only
   after its transaction commits, so a failed save leaves no trace that a sibling could store.
2. **A file works on its own copy of the pass.** The copy has its own messages, cursor, session, verdicts and usage. A
   save adds what is new to the shared pass. The checkpoint keeps the conversation of each open file in
   `openFileJudgments`. The previous release ignores that field and starts such a file again.
3. **Keep the old order where it counts.** The checkpoint records which file reported each finding, and the findings
   return to file order before they are merged. A file waits for the earlier open files that can report a finding at its
   lines, but only before a request that depends on their reports. A correction and a tool session wait for all of them.
   A first judgment waits only for the files that can report the same repeated query.
4. **A refused hold waits for the open requests.** Eight holds at their upper bounds can fill the Budget although their
   real cost fits. The refused request is sent again once the others have settled, and the rest runs one at a time. The
   database stays the only judge of the limit.
5. **Stop cleanly, then recover.** The check before each request ends the attempt once the worker is told to stop. A
   request that still stays open is closed without a charge, and its hold stays in the committed amount until its bill
   is known. The stopping worker closes it itself within ten seconds, so that the previous release can go on after a
   rollback. The next attempt closes what a killed worker left. A request that lost its answer while its worker ran is
   marked, and only that one still blocks.
6. **Never give a used step number to another file.** The step number names the logical call, and a billed rejection of
   that call blocks or reroutes it. A resumed pass starts after the highest stored step.
7. **Pause on an outage.** Shared read requests use the ordinary finder's `handleTurnFailure`. Each file counts its own
   failures, so one short incident that meets eight open requests does not pause the Inspection. A rate limit and an
   unavailable provider are tried again. The third failure in a row on one file pauses the Inspection, and any other
   refusal pauses it at once. The workflow waits up to an hour for each outage. It starts a new hour only if the
   provider answered new requests after the outage before.

## Risks / Trade-offs

- The provider can bill the request of a stopped worker although the app never sees the answer. The report's cost
  leaves it out, and the kept hold covers it.
- Eight requests use about eight times the tokens a minute. A refusal for the rate limit is free, and a file tries its
  request again up to twice after the client's own retries.
- A tool session can still read a file that another session judges at the same time. The merge of equal repairs stays.
