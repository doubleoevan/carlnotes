## Context

A Skill gets its entries from two kinds of job. A Scan's job reads that Scan's Findings and starts in a workflow after
the Scan. A guide job reads the package's upgrade guides and release notes, and only the sweep ran it. Each sweep picked
one job of all Skills and started requests for 25 seconds. Four sweeps on the `hono` guide sent ten requests.

## Goals / Non-Goals

Finish a guide in minutes and start every waiting guide at the same time. Keep the writer version, the allowances, the
rules for an official source, the checks before publication, and the publishing job. Add no migration and no setting.

## Decisions

- **One workflow for each job.** `startSkillExtractions` starts `extractSkillEntriesWorkflow` for every unfinished job
  under an id made from the job's id, so a second start of a running job does nothing. The job lease still stops two
  runs of one job. The alternative, a larger share of each sweep, keeps the 15-minute wait and the sweep's 10-minute
  limit.
- **Short runs, repeated.** One activity run takes at most five minutes and starts requests only in its first 55
  seconds, because one request may take three minutes. The workflow calls it again until the job needs no other run. A
  run that ends puts its next one at the back of the queue, so the waiting jobs take turns. A new history starts after
  100 runs.
- **A queue of its own.** `skill-extractions` runs a job's workflow and its activity, with three slots on each replica
  of `temporal-worker`. That makes six on the two replicas that always run, and twelve on the four of a busy hour. The
  workers of the release before never poll this queue. A job that starts during the deploy waits for the new workers
  and takes no Journal slot, and a job that is running at a rollback waits instead of failing. The queue's workflow
  bundle takes about 35 MB more memory on each replica.
- **A stopping worker gives up its jobs.** A run that sees the stop signal sends no other request, saves the one in
  flight, and ends. Another worker goes on with the job at once.
- **Guides are collected in a process of their own.** A documentation page of just under 1 MB can keep the link search
  busy for minutes, and in the worker's process that stops the heartbeats of every Scan. The child process has three
  minutes and ends with the run. It gets GitHub's token and the Redis address and no other secret. It returned the same
  sections as the worker's own process for eight real packages and took less than a second longer. A child used 108 to
  387 MB at its peak for sixteen packages, so three at once take up to 1.2 GB of a replica's 4 GB for some seconds.
- **Guide sections are kept in memory until the job ends, for a day and 500 jobs at most.** Every run would otherwise
  collect the guide from GitHub again, 4 to 102 requests each time. With hundreds of open jobs, hours can pass between
  two runs of one. A guide takes 200 KB on average, so 500 take 100 MB of a worker's 4 GB. A section keeps the address
  that its paid reply was stored under, even if the file has a new commit since then.
- **A refused request to GitHub is not a missing guide.** The run fails and the job stays open. An expired or missing
  token counts as a refusal, and so does every 403, because GitHub can limit requests without a header that says so. A
  job that is a day old closes with what was found.
- **A guide that cannot be read gets a second look.** Its page may fail for a moment. The job reads its other sections,
  collects its guides once more, and closes without the guide if it fails again. The job's row records the second look,
  so no replica adds a third. Three of the eleven packages in the proof link a guide that never loads, so a new
  collection in every run would use up the GitHub limit.
- **Failed runs wait.** The first wait is 15 minutes and the longest is four hours, because each request that never
  settles keeps its hold of about $0.45 on the job's allowance. A request that the provider refuses for its rate limit
  costs nothing, so its hold is released. One such hold would end a Scan's job, whose allowance is $0.75.
- **Only the owner's own Scan starts a job.** An admin can scan another account's Topic. The job of such a Scan never
  ran, because the owner did not order it, and every sweep would have started it again.

## Proof

Local runs read real guides with the real writer, on a database, a Temporal server, and a model proxy of their own.

| Run | Before | After |
| --- | --- | --- |
| `hono` alone, 15 sections | 10 requests for $0.58 in four sweeps, and not done | done in 12 minutes: 57 requests for $2.96 and 61 entries |
| ten Skills, with a deploy after 15 seconds | one job a sweep, about 10 requests an hour for all of them | all ten jobs ended within 4 minutes: 174 requests for $6.18 |

Eight of the ten jobs had an allowance of $1, so they ended on their allowance. No section was paid twice in one pass,
and no request stayed unsettled. At most six requests ran at once, and seven while the deploy replaced the workers. In
these two runs the workflow still ran on `topic-memories` and its activity on the new queue.

Two more runs took three Skills each through a release from the old code, a rollback, and a second release, with both
steps on the new queue. The new sweep started the jobs while only old workers ran, and none of them sent a request. The
new workers then took over at once. After the rollback the old workers left the waiting jobs alone, and one old sweep
read on from the receipts. The proxy answered 66 requests, and the jobs hold 67 receipts. The other receipt is a request
that an old worker cut off at its stop. Its hold stays, and the request was never sent again.

A last run checked the child process, the second look, and the released holds on two workers. With $0.60 for each job,
`hono` and `tokio` ended within 30 seconds. The proxy answered ten requests for $0.29, and the jobs hold ten receipts.

## Risks / Trade-offs

- Six to twelve guides at a time spend the platform's money faster: about 29 requests a minute on six slots at $0.05
  each. Twenty new Skills can use up to $200 in a day, which can pass the daily spend alert. A new writer version reads
  every guide again, which for 300 Skills is about $1,400 in 17 hours. The allowance of each guide stays $10.
- Pausing the sweep no longer stops a guide. A running guide goes on until its package is cleared from its Topic.
- The jobs take turns, so a large backlog delays a new Skill. With 300 open guides one turn takes about 48 minutes. For
  twenty new Skills it takes three.
- The link search that a hostile page slows down is in a file of the writer version, so only the next writer version can
  fix it. Until then such a page uses one core for three minutes in each run of its job, and the job reads nothing.
- The writer shares its provider key with Inspections. Six to twelve more requests at a time can meet the provider's
  rate limit sooner.
- During a deploy, the old and the new replicas both hold slots for up to two minutes, so more jobs than that can run.
- A workflow that is running at the deploy ends after its one activity, as before. The next sweep starts its job on the
  new queue.
