// the evidence of a read for the tests, the evidence's stored value, and a comparison with a stored baseline
import { type SentQuery, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { type InspectionReadEvidence, loadInspectionFileChanges } from "./inspectionReadHistory"
import { INSPECTION_MAP_VERSION } from "./inspectionRepositoryMap"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// the commit of the last read, which wrote the stored baseline
export const LAST_COMMIT_SHA = "a".repeat(40)

/**
 * Returns the evidence of a read at a commit, with a repository map of one file in the given map version.
 */
export function toInspectionReadEvidence(
	commitSha: string,
	mapVersion: number = INSPECTION_MAP_VERSION,
): InspectionReadEvidence {
	const mapFile = {
		path: "src/orders.ts",
		hash: "orders-hash",
		bytes: 120,
		lines: 6,
		language: "typescript",
		references: [],
		callers: [],
		unresolved: [],
		symbols: [],
		queries: [],
		routes: [],
		jobs: [],
	}
	return {
		selection: "selection",
		map: { version: mapVersion, files: [mapFile] },
		commitSha,
		alias: "inspection-findings",
		lastFullAt: new Date().toISOString(),
		rules: "rules",
		notes: [],
		architecture: EMPTY_ARCHITECTURE,
		commitCount: null,
	} as unknown as InspectionReadEvidence
}

/**
 * Returns the stored value of read evidence, as the database column encrypts the evidence.
 */
export function toStoredReadEvidence(readEvidence: unknown): unknown {
	return inspections.readEvidence.mapToDriverValue(readEvidence)
}

/**
 * Compares the evidence of a pinned read with a stored baseline at the last commit. Returns the files whose stored
 * issues keep their checks.
 */
export async function compareWithBaseline(
	readEvidence: InspectionReadEvidence,
	storedReadBaseline: unknown,
): Promise<ReadonlySet<string> | undefined> {
	// list the fields of the history row in the order that the recheck selects them
	const historySelection = {
		readEvidence: inspections.readEvidence,
		readBaseline: inspectionRepositories.readBaseline,
		inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
	}

	// stub the history row with the read's own evidence and the stored baseline
	stubConnectionPool(({ text }: SentQuery) => {
		if (!text.includes('from "inspections" inner join "topic_repositories"')) {
			return []
		}
		const historyRow = toSelectionRow(historySelection, { readEvidence, inspectedCommitSha: LAST_COMMIT_SHA })
		return [[historyRow[0], storedReadBaseline, historyRow[2]]]
	})

	// compare the pinned read's evidence with the baseline
	return (await loadInspectionFileChanges(TEST_PINNED_READ))?.unaffectedPaths
}
