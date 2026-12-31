# Design

## Context

`pass.leadDecisions` holds one decision for each judged lead. Its `evidence.hashes` maps every file that the judge read
to the hash of its content. Only the next Inspection reads these hashes: it asks a lead again if one of its files
changed. The running Inspection never uses them, but writes all of them with every answer.

## Decisions

- **Convert at the storage boundary.** `packLeadDecisions` runs before the position, its object storage copy and the
  read's evidence are stored, and `unpackLeadDecisions` after they are read. Between the two, every decision has its
  `hashes` as before, so no other code changes. Restored decisions with the same files share one object. Nothing changes
  it in place, and 5,565 copies of 246 files would only use memory.
- **One list of files, and lists of positions.** The pass stores each pair of path and hash once. Each distinct list of
  files is stored once, as ranges of positions. A decision keeps the number of its list. Most decisions of one folder
  share a list.
- **The key stays `hashes`.** A stored decision has empty `hashes` and a `fileListNumber`. An earlier version reads that
  as a decision without files. It keeps the outcome and never carries the decision to another Inspection.
- **A missing list is safe.** If a decision names a list that is not there, it stays without files. The outcome counts
  in this Inspection, and the next one asks the lead again. Evidence with damaged lists counts as unreadable, so the
  next read is a full one.

## Rejected

- Compressing the whole position. A save would still build and compress 90 MB of text for each answer.
- A row for each verdict. It needs a migration and a second way to settle an answer with its charge.
- Leaving the files of old verdicts out. The next small Inspection would ask every lead again.

## Risks

- After a rollback, an Inspection that the earlier version finishes has verdicts without files. The next Inspection then
  asks its leads again, and the estimate before it counts too few of them.
