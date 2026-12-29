## 1. Restore evidence and test offline

- [x] 1.1 Port the private read path and preserve current admission, fallback and model settings.
- [x] 1.2 Compare every verdict rule, audit the 14 follow-ups and move mapped evidence into the initial judgment.
- [x] 1.3 Replace open sessions with one targeted masked follow-up. Verify citations.
- [x] 1.4 Merge equivalent repairs across subjects before guidance. Replay stored responses and test both sides of the merge.
- [x] 1.5 Confirm the offline gates and isolate one ledger for the new proof.

## 2. Measure Opus

- [x] 2.1 Score eight saved fixture selections under $6 and compare with today's flow.
- [x] 2.2 Clean note prose, preserve privacy and route missing files and open leads to the existing finder and tools.
- [x] 2.3 Require a $100 release start, retain the $200 maximum, update documentation and tests.
- [x] 2.4 Repeat the 40-file sample on the full pinned map at 96d87807 and project cold cost with fallback.
- [x] 2.5 Run every release suite, require 39/39, 97/97 and no extras, and measure second-kind reuse on the same ledger.
- [x] 2.6 Enable only the pairs that qualify and retain the ordinary path for others.

## 3. Release

- [x] 3.1 Run ship through step 12 and audit names across the full diff.
- [x] 3.2 Take the release turn, merge main, verify the next free migration number and rerun affected checks.
- [x] 3.3 Repeat the full naming audit on the merged tree and record the release checks and rollback.

### Deployment after archive

Archive through ship, commit and push to main. Follow CI and the automatic migration.
Confirm app, web and both worker services run the commit, then publish prompts with
`bun run prompts:sync:prd`. Record each outcome in the release report.
To disable shared reads, return `[]` from `qualifiedReaders()` in `packages/server/inspectionSettings.ts` and redeploy.
