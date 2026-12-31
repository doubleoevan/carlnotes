# Proposal

## Why

A lead that a file's judgment leaves open gets its own tool session, and that session can repeat one refused answer
without end. On two open source repositories 11 of 12 Quality runs got stuck this way. One Opus session sent the same
answer 211 times in 34 minutes. Only the authorized limit or the 16 hour deadline ends it, so one stuck lead can cost up
to $190.

There are three causes. The model is never told which rule its answer failed. A corrected answer is dropped unread after
two equal refusals. The session has no limit of its own.

## What Changes

- Name the failed rule in every correction, from a closed list. Never repeat the answer, the verifier's reason or a name
  from the repository.
- Check every complete answer, also after a repeated refusal.
- After three refused answers in a row without new evidence, start the session once more with the evidence it has read.
  After three more, end it, leave its lead unresolved and go on with the next one.
- End every session at its 30th response.
- Keep the counts in the checkpoint, and count the ended sessions in the usage of the Inspection.
- Read an answer that one code fence encloses, in a verdict, a Skill review and a file note.
- Name the limit of 200 lines in the Quality verdict rules.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings` covers the corrections, the end of a tool session and the code fence.

## Impact

The change covers the lead judgments, the verifiers, the checkpoint and the usage record. Every verifier rule, threshold
and citation check stays, and so do the models, the file notes with their digests and the database schema. One prompt
changes, `inspection-quality-verdicts`, so Quality judges its leads once more. The other kinds keep their judgments.
