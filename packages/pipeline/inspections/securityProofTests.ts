import type { CreditedTest, ExpectedBehavior, ProofTest, SecurityProof } from "@carlnotes/contracts/securityProof"
import { recordOperation } from "@carlnotes/server/monitoring"
import { z } from "zod"
import { isInspectionTestPath } from "./inspectionFilePriority"
import type { SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { MAX_RECHECK_NEIGHBOR_FILES, MAX_RECHECK_NEIGHBOR_LINES } from "./inspectionRecheckEvidence"
import { hasBlockDelimiters, matchingTests, testContext } from "./proofTestContext"

// Keep proof citations separate from the model's contradiction about production code.
export const assertionOutput = z
	.array(
		z.strictObject({
			caseIndex: z.number().int(),
			asserted: z.boolean(),
			candidateIndex: z.number().int(),
			label: z.string(),
			startLine: z.number().int(),
			endLine: z.number().int(),
			assertionLine: z.number().int(),
		}),
	)
	.nullable()
	.catch(null)
export type ProofCandidate = {
	path: string
	startLine: number
	lines: string[]
	context: (startLine: number, endLine: number) => ReturnType<typeof testContext>
	hasBlockDelimiters: (line: number) => boolean
}
type Behavior = NonNullable<SecurityProof["behavior"]>

export function proofWindow(path: string, source: string, focus: number): ProofCandidate {
	const lines = source.split("\n")
	const start = Math.max(0, Math.min(focus - 25, lines.length - MAX_RECHECK_NEIGHBOR_LINES))
	return {
		path,
		startLine: start + 1,
		context: (startLine, endLine) => testContext(path, lines, startLine - 1, endLine),
		hasBlockDelimiters: (line) => hasBlockDelimiters(lines, line - 1),
		lines: lines.slice(start, start + MAX_RECHECK_NEIGHBOR_LINES).map((line) => line.slice(0, 500)),
	}
}

/** Prefer the exact public sentence to test files directly connected by the map. */
export function proofCandidates(
	evidence: SnapshotEvidence,
	filePath: string,
	sentence: string,
	testProjects?: ReadonlySet<string>,
): ProofCandidate[] {
	const { snapshotFiles, mapFilesByPath } = evidence
	const mapFile = mapFilesByPath.get(filePath)
	const adjacent = new Set([...(mapFile?.callers ?? []), ...(mapFile?.references ?? [])])
	const matches: ProofCandidate[] = []
	const linked: ProofCandidate[] = []
	// Search only tests from this pin. A comment can locate a test but cannot earn credit.
	for (const path of [...snapshotFiles.keys()].sort()) {
		if (!isInspectionTestPath(path) && !testProjects?.has(path)) {
			continue
		}
		const text = snapshotFiles.get(path) ?? ""
		// Match the public label before considering linked tests.
		const start = text.indexOf(sentence)
		if (start >= 0) {
			matches.push(proofWindow(path, text, text.slice(0, start).split("\n").length))
		} else if (adjacent.has(path) && linked.length < MAX_RECHECK_NEIGHBOR_FILES) {
			linked.push(proofWindow(path, text, 1))
		}
		// Stop when the neighbor allowance is full.
		if (matches.length === MAX_RECHECK_NEIGHBOR_FILES) {
			break
		}
	}
	return matches.length ? matches : linked
}

/** Map validated assertions to the original case order. */
export function coverage(expected: ExpectedBehavior, tests: CreditedTest[]): ProofTest | undefined {
	if (tests.some((test) => test.pending)) {
		return
	}
	// Compute missing indexes in the original order.
	const covered = new Set(tests.flatMap((test) => test.caseIndexes))
	const missingCaseIndexes = expected.cases.flatMap((_, index) => (covered.has(index) ? [] : [index]))
	if (!covered.size) {
		return { coverage: "none" }
	}
	return missingCaseIndexes.length ? { coverage: "some", missingCaseIndexes } : { coverage: "all" }
}

/** Discard unsupported credit without changing a valid absence. */
function assessCitations(
	behavior: Behavior,
	candidates: ProofCandidate[],
	rows: z.infer<typeof assertionOutput>,
): Behavior {
	const { expectedBehavior, testForm } = behavior
	const empty = { expectedBehavior, testForm }
	if (!candidates.length) {
		return { ...empty, proofTest: { coverage: "none" } }
	}
	// Distinguish a missing judgment from an empty candidate set.
	if (!rows || rows.length !== expectedBehavior.cases.length) {
		return empty
	}
	// Require one decision for each case and a bounded test range for every assertion.
	const seen = new Set<number>()
	const creditedTests: CreditedTest[] = []
	for (const row of rows) {
		if (!expectedBehavior.cases[row.caseIndex] || seen.has(row.caseIndex)) {
			return empty
		}
		// Ignore negative answers when checking source ranges.
		seen.add(row.caseIndex)
		if (!row.asserted) {
			continue
		}
		// Retain only complete citations.
		const citation = citedLines(candidates, row)
		if (!citation) {
			return empty
		}
		// Withhold disabled citations even when the model credits them.
		const { candidate, lines } = citation
		const context = candidate.context(row.startLine, row.endLine)
		if (context.isSkipped()) {
			continue
		}
		// Combine only enabled assertions.
		creditAssertion(creditedTests, candidate, lines, row, context.digest)
	}
	return { ...empty, proofTest: coverage(expectedBehavior, creditedTests), creditedTests }
}

// Merge assertions from the same test.
function creditAssertion(
	creditedTests: CreditedTest[],
	candidate: ProofCandidate,
	lines: string[],
	row: NonNullable<z.infer<typeof assertionOutput>>[number],
	digest: string,
): void {
	const prior = creditedTests.find(
		(test) => test.path === candidate.path && test.startLine === row.startLine && test.endLine === row.endLine,
	)
	if (prior) {
		prior.caseIndexes.push(row.caseIndex)
	} else {
		// Save the label position to locate a moved test without trying every possible range.
		creditedTests.push({
			path: candidate.path,
			label: row.label,
			labelOffset: lines.findIndex((line) => line.includes(row.label)),
			startLine: row.startLine,
			endLine: row.endLine,
			digest,
			// Record only the cases supported by this test.
			caseIndexes: [row.caseIndex],
		})
	}
}

/** Locate the previously credited lines even after unrelated insertions above them. */
export function locateTest(test: CreditedTest, source: string): "gone" | "same" | ProofCandidate {
	const lines = source.split("\n")
	if (!matchingTests(test, test.path, lines).next().done) {
		return "same"
	}
	// Prefer the closest surviving label for a proof-only decision.
	let nearest: number | undefined
	for (const [index, line] of lines.entries()) {
		if (!line.includes(test.label)) {
			continue
		}
		// Compare positions relative to the saved declaration.
		const distance = (position: number): number => Math.abs(position + 1 - test.labelOffset - test.startLine)
		if (nearest === undefined || distance(index) < distance(nearest)) {
			nearest = index
		}
	}
	return nearest === undefined ? "gone" : proofWindow(test.path, source, nearest + 1)
}

function citedLines(
	candidates: ProofCandidate[],
	row: NonNullable<z.infer<typeof assertionOutput>>[number],
): { candidate: ProofCandidate; lines: string[] } | undefined {
	// Enforce the numbered window even for plausible model citations.
	const candidate = candidates[row.candidateIndex]
	if (!candidate) {
		return
	}
	// Require the assertion inside the same complete test.
	if (
		row.startLine < candidate.startLine ||
		row.endLine >= candidate.startLine + candidate.lines.length ||
		row.assertionLine < row.startLine ||
		row.assertionLine > row.endLine
	) {
		return
	}
	// Verify the cited label and assertion are present in the actual window.
	const lines = candidate.lines.slice(row.startLine - candidate.startLine, row.endLine - candidate.startLine + 1)
	// A comment cannot supply the asserted outcome.
	const assertion = lines[row.assertionLine - row.startLine]?.trim()
	if (!assertion || candidate.hasBlockDelimiters(row.assertionLine) || /^(?:\/\/|#|\/\*|\*)/.test(assertion)) {
		return
	}
	// Check the exact label in the cited range.
	if (!row.label.trim() || row.label.length > 180 || !lines.some((line) => line.includes(row.label))) {
		return
	}

	return lines.some((line) => line.length === 500) ? undefined : { candidate, lines }
}

/** Measure local verification without disclosing the test or its location. */
export function assessProof(
	behavior: Behavior,
	candidates: ProofCandidate[],
	rows: z.infer<typeof assertionOutput>,
): Behavior {
	const started = performance.now()
	const result = assessCitations(behavior, candidates, rows)
	const state = result.proofTest?.coverage ?? "unjudged"
	recordOperation(`security_proof_${state}`, result.proofTest ? "succeeded" : "skipped", performance.now() - started)
	return result
}
