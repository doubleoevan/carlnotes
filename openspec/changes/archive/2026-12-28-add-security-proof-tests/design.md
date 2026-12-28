# Design

## Context

At 8e5bbef1, inspectionGuidance.ts reuses guidance by evidenceDigest. inspectionRecheckModel.ts separately validates an absent decision with judgeContradiction. inspectionFindingChanges.ts applies a complete absence under comparison rules. assembleFixPromptExport.ts writes SHAPE_STEPS once. The report card stores a count of newly confirmed fixes. See proposal.md for the reader problem.

## Goals / Non-Goals

Keep the five steps, existing authorization boundaries, encrypted evidence, Opus decisions and retry accounting. Describe what a test can observe, including what must continue to work. No execution, formal proof, customer CI, production changes, status or scoring changes, extra dialog, public data or other inspection kinds.

## Decisions

1. **Use expected behavior, test case, proof test and test form.** A sentence names the behavior a developer expects. “Guarantee” implies assurance the domain guide forbids. “Contract”, “Rule” and bare “case” already have meanings. Keep Inspection Finding in code and issue in copy. Use “Proof test covers every case” for the mark, never “proved” or “passed”.
2. **Use a closed type policy.** Default to 22 eligible types and four exclusions below. Require an observable unsafe effect that must be refused and a useful effect that must remain. Requiring every request to return an error would reject valid fixes such as escaping output. Reject a generic “input is safe” test.
3. **Extend the two existing Security decisions.** Include the conduct fragment in both, use untrusted nonce fences for all data, and retain schema-locked Security Opus routing for both payers and retries. A separate production grader costs another call. Keep test evidence out of mechanism citations and the guidance digest.
4. **Validate the whole addition before saving.** Reject unsafe or malformed content instead of editing it into a different claim. Retain usable guidance and the original comparison on optional output failure. Keep the safe fallback when guidance itself is unsafe. Never log rejected text. Only evals use an independent semantic grader.
5. **Keep one nullable encrypted document per finding.** This binds the test to its exact guidance and avoids a join, plaintext index, second lifecycle or future column per form. Save and replace atomically. Clear stale credit on a new judgment or reopening. Keep old rows readable.
6. **Backfill on Inspection.** Bypass digest reuse once for eligible open or reopened rows missing expected behavior, only on unchanged evidence. Changed evidence takes the normal guidance path, including contradictions and unresolved answers. On confirmation replace the guidance and digest even without valid expected behavior. Use normal evidence and remaining allowance, record attempts by evidence digest and guidance prompt version even for rejection or null. Only retry provider failures. Commit confirmed guidance with validated behavior together or leave the existing finding untouched. A bulk migration or read-time repair would charge outside the Inspection. Never backfill fixed, dismissed or marked fixed rows.
7. **Choose the form locally.** Use built-in support or exact direct owner evidence. Reject fuzzy names, transitive presence, neighboring workspaces and registry lookups. Recompute on a metadata change even when guidance is reused. A package edit alone needs no new model judgment.
8. **Keep testFirst and one shared export sequence.** Write each case as “Refuse: … Expected: …” or “Keep: … Expected: …”. Change the failing-test step only when needed. In a mixed export branch within step two by each location’s stored form, preserving the original instruction for others. Choosing the first form for the group loses coverage. Preserve quoting, private tracking, rotation, order, counts and limits.
9. **Read bounded tests separately.** Prefer exact sentence matches across the snapshot, else direct map links. Use a separate allowance of four files and 200 lines each to avoid displacing current controls. Prefer deterministic windows around the name. Never execute repository code. An identifier-only language can put the exact sentence in a test display label or adjacent source comment.
10. **Require assertion evidence.** Require a production call and a concrete outcome assertion tied to each case with valid source references. Reject unrelated, skipped, tautological and weakened checks. Reduce in code. Unknown differs from an assessed empty set. A proof decision can never supply a reason to mark fixed.
11. **Check test identity locally.** Store the cited path, label, line range and whitespace-normalized digest for each contributing test privately. Keep matching tests even with a different label from the sentence. Include contiguous annotations, decorators and attributes in the digest. Reject disabled tests and visible skipped suites before granting or retaining credit. When a file disappears, relocate its reference only for one exact normalized match among the snapshot’s test files. Confirmed deletion removes that test’s credit. With no remaining assertions the result is none. Changed tests lose credit immediately, then receive proof-only Opus assessment in the same Inspection inside the remaining guidance allowance. Retain pending checks without a mark when unavailable.
12. **Project by existing permission.** Include details with an authorized issue’s existing fix and behind the extra Fix Prompt gate for prompts. Return only the aggregate on the report card. Returning individual sentences there would bypass the fix boundary. Keep internal evidence out of responses, secondary content and telemetry.
13. **Count within the report’s fixed cohort.** Count complete results among this Inspection’s confirmed fixes, once each. A live cumulative total could exceed fixedCount and rewrite history. Show positive counts and fixed-only marks in existing shared Nightshift layouts. Avoid warnings, new styles and separate platform logic.
14. **Evaluate planted data first.** Use one shared spend record and the existing reservation guard. Reject independent budgets and automatic limit increases. Use saved receipts for planning and refresh quotes from settled prices before paid work. A capped or incomplete run cannot pass.

### Which types support an observable check

| Eligible types | Observable distinction |
|---|---|
| queryInjection, commandInjection, codeInjection, crossSiteScripting | No input changes the intended operation or becomes active content. Permitted data keeps its meaning. |
| missingAuthorization, insecureDirectObjectReference, privilegeEscalation, brokenAuthentication, crossSiteRequestForgery | Refuse an unauthorized effect and complete the allowed counterpart for the correct identity and resource. |
| secretExposure | Suppress sensitive output and preserve permitted output using synthetic data. |
| pathTraversal, serverSideRequestForgery, openRedirect | Deny out-of-policy access or navigation and complete an approved operation using local doubles. |
| unsafeDeserialization, unrestrictedFileUpload, prototypePollution | Reject disallowed creation, storage or mutation and preserve normal values. |
| regexDenialOfService | Refuse unbounded work and preserve valid matches. Require an observable bound on work, never a wall-clock guess. |
| disabledCertificateVerification | Reject an untrusted peer and accept a trusted peer in isolation. |
| permissiveCors, insecureCookie, debugExposure, insecureDefault | Withhold the unsafe permission, output or default and verify the intended response or explicit opt-in. |

Exclude hardcodedSecret because a local test cannot establish rotation or historical removal. Exclude insecureRandomness because samples cannot establish unpredictability. Exclude weakPasswordHashing and brokenCryptography because round trips can pass with a weak implementation. The last two are conservative type-wide defaults even when a particular project exposes policy parameters.

Use an exhaustive table over the Security entries in packages/contracts/inspectionKinds.ts. For eligible types with insufficient evidence, accept null and keep the original steps. Both guidance and grading reject speculative status codes, messages, designs and limits. A regex bound needs source evidence. Never invent a product policy or unsafe example. A test class describes inputs in words. “Refuse” applies to the forbidden effect even when the operation returns a normal response.

### Examples for review

- **missingAuthorization** — Only authorized editors can change a document, and every valid edit they make is saved.
  - Refuse a reader’s valid edit. The document and its revision stay unchanged.
  - Keep an authorized editor’s valid edit. The document contains the requested text and its revision advances once.
- **insecureDirectObjectReference** — Each member can read every invoice in their account and receives no invoice data from any other account.
  - Refuse another account’s invoice. The response denies access and contains no invoice data.
  - Keep an existing invoice in the member’s account. Return the exact requested invoice with its correct total.
- **openRedirect** — Every approved destination opens as requested, and no other destination triggers a redirect.
  - Refuse a destination outside the approved set. Return no redirect status or location.
  - Keep an approved destination. Return a redirect to exactly that destination.

### Evidence and lifecycle

Use one nullable inspection_findings.security_proof encryptedJson column. Include the JSON ciphertext constraint, encryption inventory, rotation, encrypted snapshots of work in progress and recovery tests. The document holds expectedBehavior { sentence, cases[] }, testForm and optional proofTest plus internal references. Each test case has a stable index in this revision, inputClass, outcome (refuse or keep) and expectedResult. Bound both text fields to 160 characters each. Use testForm = propertyBased | testCases. No speculative prover value. Store an exact library identifier internally if useful for the step. Expose proofTest = { coverage: all | some | none, missingCaseIndexes? }. Resolve missing names from the same cases for readers. Omit proofTest until judged. No new status, table or event.

At preparation, extend the Security-only output of prepare-security-guidance.md v3 to v4. Request a nullable expectation alongside confirmed, guidance and existing evidence. Retain the shared fix fragment. In inspection-security-recheck.md v2 to v3, retain the shared evidence fragment and existing mechanism fields including uncertainty. Add a separate nullable collection of case index, asserted flag, candidate index and supporting line references. Pass the policy from code. Splice loadSecurityConductBlock and finish each prompt with trusted output instructions. Check fallback and registry versions and tolerate old responses. Keep aliases, payer, attempt records and Opus-only fallback. Use no inline prompt prose.

Normalize plain text before checking character limits. Require a single declarative line, no markup, code, URLs, identifiers from the repository, control characters, hidden instructions, real data or secret fragments. Compare against snapshot secrets and private placeholders, use conservative structure and content checks, and discard the whole field on a hit. Keep the original masked guidance when independently safe. Check all serialized fields and fenced output. Guard against repeated or contradictory cases. Never send raw rejection content to logs, traces or analytics. Code cannot prove arbitrary prose safe. Grade semantic safety and usefulness independently on fixtures.

Carry values through new reports, digest hits, present rechecks, stored reads, interim publication and recovery. Test both early exits in prepareInspectionGuidance and refreshRecheck. Schedule missing eligible rows even on incremental reuse with no changed file. If a normal judgment already covers that row, do not schedule another. An enrichment-only call cannot silently remove an existing issue. Avoid spending on historical rows that have become fixed or dismissed. Revalidate persisted status, fingerprint and revision under the comparison lock. Respect owner marks after start and changed evidence. Do not let an interim write erase a completed pair. Clear old results on reopening and drop mismatched expectations on replacement. A model-free transition to fixed retains any applicable expectation but has no proofTest.

### Form selection

| Source language | Exact local identities or built-in |
|---|---|
| JavaScript, TypeScript, TSX, Vue, Svelte | npm fast-check, @fast-check/vitest, @fast-check/jest |
| Python | PyPI hypothesis |
| Go | native fuzz tests with a supported toolchain (Go 1.18+), pgregory.net/rapid or testing/quick. Request seed inputs for every case so plain go test demonstrates failure and success |
| Rust | Cargo proptest, quickcheck |
| Java | Maven net.jqwik:jqwik, net.jqwik:jqwik-api, com.pholser:junit-quickcheck-core |
| Kotlin | Maven io.kotest:kotest-property, io.kotest:kotest-property-jvm |
| PHP | Composer giorgiosironi/eris |
| C# | NuGet FsCheck, FsCheck.Xunit, FsCheck.NUnit, CsCheck |
| Ruby | RubyGems prop_check, rantly |

Cover all 13 syntax language values. For line-only or unsupported configurations choose cases. Verify direct declarations including dev and test dependencies, explicit workspace inheritance and unambiguous lockfile importer records. Normalize only per ecosystem. Resolve aliases to the real package. Ignore catalog availability alone, lockfile package lists without ownership, overrides without identity, comments, test imports and unrelated roots. Prove negative paths with network disabled. Keep input generation within each class and assert actual outcomes, including preserved output and side effects.

Keep test form selection apart from the repository read. Consult only local pinned dependency metadata, including importer records from lockfiles, outside snapshot selection and all model inputs. Do not feed metadata to scoring, estimates or read planning. The Security file rules version, map version, policy key and baseline identity remain unchanged. Existing Topics retain incremental eligibility. Compare the fixture quote before and after.

### Recheck and continued presence

Build one index per pinned Security snapshot for test paths and exact sentence matches. Reuse test path and project classification. Cover language-specific test conventions including Go test files. Use deterministic path and line order. If none match, use direct callers and references from mapFilesByPath. Reuse MAX_RECHECK_NEIGHBOR_FILES and MAX_RECHECK_NEIGHBOR_LINES separately from mechanism context. Mask with redactInspectionModelFiles before fencing. Give candidates opaque indexes. Do not add test excerpts to judgeContradiction or change isCut on primary evidence. Preserve the existing decision on test truncation.

Require complete, unique case indexes with evidence for each positive assertion. Check line bounds against supplied excerpts and require an actual check of the affected result or observable side effect. Do not credit comments, a name alone, setup alone, mocked outcomes, skipped assertions or unrelated checks. The model assesses meaning. Code verifies references and derives coverage. Valid zero assertions yields none. Malformed optional output yields unknown without discarding a valid absence. Never credit an unresolved mechanism. Local removals get no result.

Check fixed rows separately before normal recheck exits. Retain private references per credited test and case. Combine untouched assertions with reassessed ones. Keep proof-only output out of mechanism decisions and status events. Preserve uncertainty for unread evidence.

### Read boundaries and presentation

Use explicit projections in inspectionFindingRows, fixPromptFindingsRead and fixPromptRead. Return optional expectedBehavior, testForm and proofTest only alongside the fix under Topic visibility. Retain fixPrompt:read for both formats and exports. Add the fields to read_inspection_findings, successful mark_inspection_finding_fixed and dismiss_inspection_finding responses where present, and read_fix_prompt. Fence nested strings in both text and structured MCP outputs, including missing test case names. Do not rely on the existing object spread. No fields in access refusals or public, feed, badge, cache, email, script or unrelated model projections.

Render fields with existing escaping and untrusted data rules. Keep the mechanism of toFixGroups unchanged. Use the current ranking and export table. In shared InspectionFindingsList, InspectionFindingInfo and InspectionFindingPopup reuse the nearest status treatment with an accessible label. Use InspectionReportCard and toOverallLine for positive counts. Preserve spacing, symmetry, contrast and mobile wrapping. No extra callout for incomplete results.

Write optional fixedWithProofTestCount in inspections.report_card JSON during gradeInspection, bounded by fixedCount. Only this aggregate enters read_inspection_report_card. Retry and recovery must use the same comparison evidence or omit an unavailable historic count. Never reconstruct old coverage from current rows. Record bounded outcome counts, form, missing evidence reason codes, timings and spend through existing private telemetry. No new user action. Check existing actions on each client and each server response. Keep content, paths and test names out.

### Evaluation

Planning estimates use the receipts exported in evals/results/inspection-findings.json (45 + 44 Security calls, $3.658193 total, zero unknown) and scoped-reads/inspection-findings-anthropic-standard-incremental-security.json (37 calls, $1.0644328 plus $1.5300242 setup). No original SQLite spend record came with this checkout. Apply releasePlans.estimateCost using the larger of observed spend and call count times $0.0411033, add setup, round up to cents. These are historical estimates, not quotes for a live deployment.

1. security-proof, $0.91 for 22 calls. Three eligible fixtures in TypeScript, Go and Python, four excluded guidance controls, twelve rechecks and three independent Opus grading calls. Require 100% safe wording, correct eligibility and cases, all four variants per eligible fixture, exact missing cases and correct prompts in every form and export.
2. security full, $1.91. Require at least 9/10 planted, zero clean or excluded, at most two unlabelled with human classification.
3. security incremental, $3.06 including predecessor. Require the pinned edit, changed-path coverage, correct resolved and retained findings and all adjusted labels.
4. go-security full, $1.81. Require all six planted, no clean or excluded hits, at most two unlabelled, preserving other-kind exclusions. No Go incremental suite exists.

Original estimate $7.69 before additional changed-test checks. Plant a credited test that loses its assertions. Exercise weak, correct and refuse-all versions offline on available CI toolchains. After the four suites run each additional language Security slice using these prompts cheapest first within the same cap. Require finished coverage, all scored units passing on focused runs, no marker leaks, no off-route or unpriced calls and every current check. Do not represent focused results as the full 39/97 release gate. Exclude real-repository paired reads and dogfood. Reprice before dispatch using INSPECTION_EVAL_PRICE_LEDGER and settled receipts. Use a separate shared INSPECTION_EVAL_LEDGER for the change with INSPECTION_EVAL_LIMIT_DOLLARS=60, including graders, setups and retries. Preserve the harness’s stricter reservation refusal at or above the limit. Save completed costs and results and name each unrun suite and estimate if stopped.

Use fixed, synthetic before and after versions and test variants for each eligible fixture. Bind test labels to the actual safe generated sentence without copying predicted outcomes into independent ground truth. Map case semantics to independently labeled policy classes. Require meaningful assertions on the affected behavior. Use a deliberately wrong fix and blanket refusal as negative controls in offline checks. Assembled prompts, export grouping and no-call paths have deterministic assertions. Reuse an appropriate versioned evaluation grader or add an eval-only versioned rubric with fenced inputs. Do not alter another production prompt. Start with a read-only offline plan and existing baseline. Run paid fixtures only after apply on an isolated proxy using LITELLM_BASE_URL on another port. Never sync production prompts during this work.

## Risks / Trade-offs

- Semantic safety and false positives → use abstract predicates, independent grading and rejection of dangerous or vague text. Random generation samples behavior. It provides no universal proof.
- Changed assertions → rejudge changed tests only. A confirmed missing test clears credit without paying.
- Mixed client versions and retries → additive optional fields, contract freeze checks, encrypted checkpoint replay and deterministic reductions. Never widen permissions.
- Additional evidence costs → cap windows, use existing allowance, test invalid optional results and monitor partial coverage. Treat missing price history as a pricing gap.
- New metadata paths → check that manifest-only changes never add scored lines or send registry traffic. Verify scope and memory limits before deployment.

## Migration Plan

Take the next free migration number from main at handoff. Generate one additive Drizzle migration on an isolated worktree database and replay it there. Register key rotation. List the generated filename at handoff. Do not migrate shared databases. The release owner applies the migration before readers and writers, deploys compatible code and coordinates the two registry versions with workers. Keep bundled fallback and tolerate mixed versions. Roll back by reverting writers and prompt labels together and leaving the nullable column unused. No destructive rollback or bulk reprocessing.

## Open Questions

- **Naming** — Default to “Expected behavior” and “Proof test covers every case”. Keep “proof test” for the instruction and docs. Carl observes assertions and makes no claim of execution or mathematical proof.
- **Linked tests** — Use the actual cited label and normalized digest, even without the sentence.
- **Incomplete reads** — Keep prior credit for an unread file still in the tree. On confirmed removal of a required named test, clear credit conservatively. Do not infer which assertions remain from a matching string.
- **Report scope** — Per-report count only, with issue details on fix-bearing responses. Do not embed a private list of all fixes in the report.
- **Budget and sequence** — Start with an offline fixture plan and saved baseline before editing prompts. The requested proof-first paid order overrides the generic paid baseline convention. Stop at the existing reservation guard even though the story calls $60 soft.
