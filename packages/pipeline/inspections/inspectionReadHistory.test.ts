// the read history tests: an incremental read's update names the areas whose files differ from the last read's hashes,
// a stored baseline decodes to one state, and a recheck treats an unusable baseline as missing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSelectionRow,
} from "@carlnotes/db/connectionPoolStub"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	decodeReadEvidence,
	type InspectionReadEvidence,
	type InspectionReadPlan,
	inspectionUpdate,
	unchangedInspectionEvidence,
} from "./inspectionReadHistory"
import { INSPECTION_MAP_VERSION } from "./inspectionRepositoryMap"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a read plan of three files. the last read knew two of the files and had another hash for one file
function toReadPlan(readMode: "incremental" | "full"): InspectionReadPlan {
	const readPlan = {
		map: {
			files: [
				{ path: "apps/api/orders.ts", hash: "changed" },
				{ path: "apps/api/users.ts", hash: "same" },
				{ path: "packages/core/money.ts", hash: "new" },
			],
		},
		decision: { mode: readMode, removed: ["scripts/seed.ts"] },
		prior: {
			hashes: new Map([
				["apps/api/orders.ts", "earlier"],
				["apps/api/users.ts", "same"],
			]),
		},
		commitCount: 4,
	}
	return readPlan as unknown as InspectionReadPlan
}

test("an incremental read's update names the areas of the changed, new and removed files", () => {
	expect(inspectionUpdate(toReadPlan("incremental"))).toEqual({
		commitCount: 4,
		areas: ["apps/api", "packages/core", "scripts/seed.ts"],
	})
})

test("a full read has no update", () => {
	expect(inspectionUpdate(toReadPlan("full"))).toBeUndefined()
})

// a read's evidence on a map of one file, at a commit, on a map version
function toReadEvidence(commitSha: string, mapVersion: number = INSPECTION_MAP_VERSION): InspectionReadEvidence {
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

// a stored value that does not decrypt, and the stored value of read evidence
const UNDECODABLE_READ_EVIDENCE = JSON.stringify("not encrypted read evidence")
function toStoredEvidence(readEvidence: unknown): unknown {
	return inspections.readEvidence.mapToDriverValue(readEvidence)
}

test("a stored baseline decodes as usable, missing, outdated or unreadable, and only an unreadable one warns", () => {
	const reportWarningSpy = spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const usableEvidence = toReadEvidence("a".repeat(40))
	const malformedEvidence = { ...usableEvidence, map: { version: INSPECTION_MAP_VERSION, files: [{ path: "a.ts" }] } }

	// each stored value and the state that it decodes to. a version 2 map stored before calls is usable
	const decodedStates = [
		null,
		UNDECODABLE_READ_EVIDENCE,
		toStoredEvidence({ ...usableEvidence, map: { files: [] } }),
		toStoredEvidence(toReadEvidence("a".repeat(40), 1)),
		toStoredEvidence(toReadEvidence("a".repeat(40), INSPECTION_MAP_VERSION + 1)),
		toStoredEvidence(malformedEvidence),
		toStoredEvidence(usableEvidence),
	].map((storedReadEvidence) => decodeReadEvidence(storedReadEvidence, "topic-1").state)
	expect(decodedStates).toEqual(["missing", "unreadable", "missing", "outdated", "missing", "unreadable", "usable"])

	// the warnings name the Topic and the step that failed, and never a path
	expect(reportWarningSpy.mock.calls).toEqual([
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "decode" }],
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "check" }],
	])
	expect(decodeReadEvidence(toStoredEvidence(usableEvidence), "topic-1").evidence).toEqual(usableEvidence)
})

test("a recheck compares a usable baseline and treats an outdated or unreadable one as missing", async () => {
	spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const historySelection = {
		readEvidence: inspections.readEvidence,
		readBaseline: inspectionRepositories.readBaseline,
		inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
	}
	const lastCommitSha = "a".repeat(40)

	// the stubbed history row holds the read's own evidence and the stored baseline
	let storedReadBaseline: unknown
	stubConnectionPool(({ text }: SentQuery) => {
		if (!text.includes('from "inspections" inner join "topic_repositories"')) {
			return []
		}
		const historyRow = toSelectionRow(historySelection, {
			readEvidence: toReadEvidence(TEST_PINNED_READ.commitSha),
			inspectedCommitSha: lastCommitSha,
		})
		return [[historyRow[0], storedReadBaseline, historyRow[2]]]
	})

	// a usable baseline leaves the unchanged file to the recheck without a model
	storedReadBaseline = toStoredEvidence(toReadEvidence(lastCommitSha))
	expect(await unchangedInspectionEvidence(TEST_PINNED_READ)).toEqual(new Set(["src/orders.ts"]))

	// an outdated or unreadable baseline compares nothing
	for (const unusableReadBaseline of [toStoredEvidence(toReadEvidence(lastCommitSha, 1)), UNDECODABLE_READ_EVIDENCE]) {
		storedReadBaseline = unusableReadBaseline
		expect(await unchangedInspectionEvidence(TEST_PINNED_READ)).toBeUndefined()
	}
})
