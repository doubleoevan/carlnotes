import type { CreditedTest, SecurityProof } from "@carlnotes/contracts/securityProof"
import { withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { z } from "zod"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import { isInspectionTestPath } from "./inspectionFilePriority"
import { buildInspectionFindingRecheckPrompt } from "./inspectionRecheckModel"
import { recheckPages } from "./inspectionRecheckPages"
import { matchingTests } from "./proofTestContext"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { assertionOutput, assessProof, coverage, locateTest, type ProofCandidate } from "./securityProofTests"

type TestChanges = Map<CreditedTest, ProofCandidate | CreditedTest | "restored" | "gone">

type CheckOptions = {
	options: RecheckInspectionFindingsOptions
	checkpoint: InspectionCheckpoint
	remaining: () => number
}

/** Check fixed rows independently of the mechanism comparison, including incremental snapshots. */
export async function refreshProofTests(input: CheckOptions): Promise<void> {
	const { options, checkpoint } = input
	const fixed = options.storedFindings.filter(
		(row) =>
			row.status === "fixed" &&
			(row.mechanism === undefined
				? row.hasCreditedTests !== false
				: row.securityProof?.behavior?.creditedTests?.length),
	)
	if (!fixed.length) {
		return
	}
	// Reproduce the same masked lines used by the original judgment.
	const files = redactInspectionModelFiles({ ...options, selectionFiles: options.snapshotFiles })
	const tree = new Set(options.treeEntries.map((entry) => entry.path))
	const testProjects = new Set(options.treeEntries.filter((entry) => entry.isTestProject).map((entry) => entry.path))
	checkpoint.securityProofUpdates ??= {}
	const updates = checkpoint.securityProofUpdates
	// Keep only one page of saved proof details alongside the shared evidence.
	for await (const page of recheckPages(fixed, options.signal)) {
		for (const row of page) {
			// Resume a prior paid judgment before reading the stored revision.
			const proof = updates[row.id] ?? row.securityProof
			if (!proof?.behavior?.creditedTests?.length) {
				continue
			}
			const tests = proof.behavior.creditedTests
			// Identify all changes before paying for any one of them.
			const changes = changedTests(tests, files, tree, testProjects)
			// Skip all model work for unchanged tests.
			if (!changes.size) {
				continue
			}
			await reassessChanged(input, row, proof, changes)
		}
	}
	// Flush local deletions along with charged checks.
	if (Object.keys(updates).length) {
		await options.checkpointStore.write(checkpoint, 0)
	}
}

// Withhold credit while any cited range awaits review.
function remainingTests(creditedTests: CreditedTest[], changes: TestChanges): CreditedTest[] {
	return creditedTests
		.filter((test) => changes.get(test) !== "gone")
		.map((test) => {
			const change = changes.get(test)
			if (typeof change === "object" && "digest" in change) {
				return change
			}
			// Reuse an earlier judgment when the original digest returns.
			return change ? { ...test, pending: change !== "restored" } : test
		})
}

async function reassessChanged(
	{ options, checkpoint, remaining }: CheckOptions,
	row: RecheckableInspectionFinding,
	proof: SecurityProof,
	changes: TestChanges,
): Promise<void> {
	const behavior = proof.behavior
	if (!behavior?.creditedTests) {
		return
	}
	const tests = remainingTests(behavior.creditedTests, changes)
	// Recompute coverage from surviving credits after every decision.
	const save = (): void => {
		checkpoint.securityProofUpdates ??= {}
		checkpoint.securityProofUpdates[row.id] = {
			...proof,
			behavior: { ...behavior, creditedTests: [...tests], proofTest: coverage(behavior.expectedBehavior, tests) },
		}
	}
	// Persist the unjudged result before issuing a bounded proof-only call.
	save()
	await options.checkpointStore.write(checkpoint, 0)
	// Skip deletions and restorations that the saved digest resolved locally.
	for (const [prior, candidate] of changes) {
		if (typeof candidate === "string" || "digest" in candidate) {
			continue
		}
		if (remaining() <= 0) {
			break
		}
		// Ask only about this changed test, with production evidence omitted.
		const { prompt } = await buildInspectionFindingRecheckPrompt({
			inspectionKind: "security",
			finding: row,
			symbolLines: { text: "", isCut: false, ranges: [] },
			proof: { expectedBehavior: behavior.expectedBehavior, candidates: [candidate], proofOnly: true },
		})
		// This schema cannot change the finding's status, severity or evidence.
		const call = await withFindingDecision("security", "recheck", () =>
			sendSchemaLockedInspectionCall({
				inspectionKind: "security",
				litellmApiKey: options.litellmApiKey,
				prompt,
				signal: options.signal,
				canSkipFailedInspectionRequest: true,
				outputSchema: z.strictObject({ assertions: assertionOutput }),
			}),
		)
		const result = assessProof(behavior, [candidate], call.output?.assertions ?? null)
		if (result.proofTest) {
			const index = tests.findIndex(
				(test) => test.pending && test.path === prior.path && test.startLine === prior.startLine,
			)
			if (index >= 0) {
				tests.splice(index, 1, ...(result.creditedTests ?? []))
			}
		}
		// Save each charge together with its revised credit.
		save()
		checkpoint.guidanceDollars = (checkpoint.guidanceDollars ?? 0) + call.dollars
		await options.checkpointStore.write(checkpoint, call.dollars)
	}
}

function changedTests(
	tests: CreditedTest[],
	files: Map<string, string>,
	tree: Set<string>,
	testProjects: Set<string>,
): TestChanges {
	const changes: TestChanges = new Map()

	for (const test of tests) {
		const source = files.get(test.path)
		if (source === undefined && tree.has(test.path)) {
			continue
		}
		// Treat an omitted path differently from a deleted test.
		const match = source === undefined ? relocatedTest(test, tests, files, testProjects) : locateTest(test, source)
		// Restore previously credited assertions without paying when the old digest returns.
		if (match !== "same") {
			changes.set(test, match)
		} else if (test.pending) {
			changes.set(test, "restored")
		}
	}

	return changes
}

// Require a unique replacement in already selected tests, without reusing another credit.
function relocatedTest(
	test: CreditedTest,
	tests: CreditedTest[],
	files: Map<string, string>,
	testProjects: Set<string>,
): CreditedTest | "gone" {
	let found: CreditedTest | undefined
	for (const [path, source] of files) {
		if ((!isInspectionTestPath(path) && !testProjects.has(path)) || !source.includes(test.label)) {
			continue
		}
		// Check each occurrence so duplicate matches in a single file remain ambiguous.
		for (const match of matchingTests(test, path, source.split("\n"))) {
			if (found || tests.some((other) => other.path === path && other.digest === match.digest)) {
				return "gone"
			}
			// Retain the location until uniqueness is established.
			found = match
		}
	}
	return found ?? "gone"
}
