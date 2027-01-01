# Design

## Context

A judge that can't settle a lead from the first question gets a tool session. It can list folders, search, read files
and look into the repository map, always over the files that the lead's subject may see. A file that it reads is pinned
in the verdict with its hash. For every other tool call the verdict kept one digest of all file hashes of the
repository. So any commit made all of these verdicts outdated, whatever it changed.

## Decisions

### D1. Repeat the tool calls

The verdict lists each different tool call of its session with a digest of what the call showed. The next small read
makes the same calls over its own files and compares the digests. This is the rule of the first question, applied to
what the judge looked up itself: ask again only if it would be shown something else.

A search without a match is listed too, because a verdict can rest on finding nothing. So is a refused call, such as a
read of a file that doesn't exist: the file can appear later.

Rejected:

- Pin every file with a match. A search without a match has none, and a changed line elsewhere in such a file would ask
  the lead again.
- Store the results instead of their digests. They hold lines of the repository, and a saved position holds every
  verdict made so far.

### D2. Compare what the judge saw, without what an edit elsewhere moves

`listFolder` prints the bytes of each file and folder, so every commit changes the list of the root folder. A line added
above a match moves its line number. Neither tells the judge anything new, so the digest leaves out the sizes of a
folder list and the numbers in the rows of a search and of the map. The judge still sees both, because no tool and no
prompt changes.

The offset, the limit and the folder of a call are part of its input. So only the part of a result that the judge saw
counts, and a search is repeated over the files that the lead may see.

### D3. An old verdict keeps the old rule

`sessionToolCalls` is a new, optional field. A verdict without it is compared by `searchScope` as before, asked again
once after the next change, and then stored with its list. A session that an earlier release began gets no list, because
its first calls are unknown.

`searchScope` is still written. After a rollback the earlier release ignores the list and asks again after any change.

### D4. Keep the estimate responsive

The estimate chooses the leads with the same function, in a worker that also serves other jobs. One search over this
repository took 40 ms, because it split every file into lines. It now skips a file that doesn't contain the text, which
takes about 8 ms. Equal calls of one subject run once, and other jobs get a turn before each call.

Rejected: an index of the repository's words. It would have to be built for each read, and the calls take seconds.

### D5. Price the sessions that the asked leads need

The estimate multiplies the asked leads by an average price, which includes the usual share of sessions. The first
small read after this release asks every old searched verdict again, so most of its leads need a session. It would cost
up to nine times its estimate, stop at twice the estimate and store nothing. The next one would meet the same old
verdicts and stop again, until a full read.

So the choice of the leads also counts the sessions beyond the usual share: the asked leads whose last verdict came
from a session, minus the share of such verdicts in the last read. The estimate adds 50 cents for each on the default
model, the average of 155 sessions in three public projects. Later small reads ask a searched lead again somewhat more
often than another one. For a typical commit to this repository that adds $1 to $7 to the estimate, which then matches
the cost.

Rejected: no limit for that first read. The limit protects the Budget from a runaway read.

## Risks

- **A new file in a folder that a judge listed** asks its lead again, because the judge would see another list. It is
  the most frequent reason among the repeated calls in the replay.
- **A search whose first matches change** asks again even if the new match says nothing about the lead. The app can't
  know that without asking.
- **The share of leads that need a session** is not known for CarlNotes. The stored sessions of three public projects
  gave 4% to 10% of their leads.
- **The estimate can count some sessions twice.** A Topic's own average price comes from its last three reads, and small
  ones need more sessions than a full one. In a simulation of three small reads in a row the next one cost 67% to 105%
  of its estimate.
