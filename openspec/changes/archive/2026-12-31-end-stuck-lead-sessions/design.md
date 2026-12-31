# Design

## Context

A tool session replaces a refused answer with a correction, so the refused answer is never in its conversation. The
correction is all that the model learns about it. Before this change it was the word `reportEvidence` for almost every
rule, because the verifier's reason can hold private code or a value from the model.

## Decisions

- **One name for each rule.** `verificationRules.ts` holds the closed list with a short explanation for each rule. The
  type of a refusal requires a name beside its reason, so no verifier can refuse a report without one. A correction
  holds only these names, the field names of our own schema, its limits and the numbers of lines that exist in a
  permitted file.
- **Explain a rule in the correction, not in a prompt.** The session prompt is part of every kind's policy digest. A
  change there would make all four kinds pay for their judgments again.
- **Name every rule that the session has failed.** With only the last one, two of eleven replayed sessions repaired one
  rule and then broke the other again. With all of them those two ended after 4 and 6 responses instead of 8.
- **The verifier alone decides.** Every complete answer reaches it. A wrong model, a refusal and a cut-off answer never
  settle a lead.
- **Count refused answers without new evidence.** New evidence is a nonempty line, a folder, a search result or a map
  result that the session had not seen. A repeated read adds none.
- **One fresh conversation.** After three refused answers the session starts again and shows every line that it has
  read. A long conversation full of refusals no longer steers the model.
- **30 responses for a whole session.** Of 490 stored sessions 374 reached a verdict without repeating themselves, and
  the longest of them took 13 responses. The limit leaves more than twice that and costs up to $1.50 on Opus.
- **Unresolved, never rejected.** An ended lead stays open. `isLeadSessionEnded` only tells the pass to go on. The rule
  that a subject counts as read with up to five percent open leads stays. The next Inspection clears the mark and gives
  the lead one more session.
- **Optional checkpoint fields.** The version before reads a new checkpoint, ignores the counts and opens an ended lead
  again. A checkpoint of the version before has no counts, so they start at zero.
- **Remove a code fence only around the whole answer.** Text after the JSON can take the answer back, so it still
  refuses the answer.

## Risks

- A lead that needs more than 30 responses ends open. Among the 490 stored sessions only stuck ones took that many.
  Seven of those reached a verdict after 27 to 974 responses, with at least 19 refused answers in a row.
- The fresh conversation leaves out a single line over 6,400 bytes. The model can read it again.
