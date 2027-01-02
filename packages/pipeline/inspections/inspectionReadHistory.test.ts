// the read history tests: an incremental read's update names the areas whose files differ from the last read's hashes,
// a stored baseline decodes to one state. a recheck treats an unusable baseline as missing. a partial refresh stores no
// read evidence unless it missed only follow-up checks
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, stubConnectionPool, toTableUpdates } from "@carlnotes/db/connectionPoolStub"
import { inspections } from "@carlnotes/db/schema/inspections"
import * as monitoring from "@carlnotes/server/monitoring"
import { decodeReadEvidence, type InspectionReadPlan, inspectionUpdate, markPartialRead } from "./inspectionReadHistory"
import { INSPECTION_MAP_VERSION } from "./inspectionRepositoryMap"
import {
	compareWithBaseline,
	LAST_COMMIT_SHA,
	toInspectionReadEvidence,
	toStoredReadEvidence,
} from "./readEvidenceTestFixtures"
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

// a stored value that does not decrypt
const UNDECODABLE_READ_EVIDENCE = JSON.stringify("not encrypted read evidence")

test("a stored baseline decodes as usable, missing, outdated or unreadable, and only an unreadable one warns", () => {
	const reportWarningSpy = spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const usableEvidence = toInspectionReadEvidence("a".repeat(40))
	const malformedEvidence = { ...usableEvidence, map: { version: INSPECTION_MAP_VERSION, files: [{ path: "a.ts" }] } }
	const evidenceWithoutFileLists = { ...usableEvidence, leadDecisions: {}, leadDecisionFiles: { files: [] } }

	// each stored value and the state that it decodes to. a version 2 map stored before calls is usable
	const decodedStates = [
		null,
		UNDECODABLE_READ_EVIDENCE,
		toStoredReadEvidence({ ...usableEvidence, map: { files: [] } }),
		toStoredReadEvidence(toInspectionReadEvidence("a".repeat(40), 1)),
		toStoredReadEvidence(toInspectionReadEvidence("a".repeat(40), INSPECTION_MAP_VERSION + 1)),
		toStoredReadEvidence(malformedEvidence),
		toStoredReadEvidence(evidenceWithoutFileLists),
		toStoredReadEvidence(usableEvidence),
	].map((storedReadEvidence) => decodeReadEvidence(storedReadEvidence, "topic-1").state)
	expect(decodedStates).toEqual([
		"missing",
		"unreadable",
		"missing",
		"outdated",
		"missing",
		"unreadable",
		"unreadable",
		"usable",
	])

	// the warnings name the Topic and the step that failed, and never a path
	expect(reportWarningSpy.mock.calls).toEqual([
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "decode" }],
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "check" }],
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "decode" }],
	])
	expect(decodeReadEvidence(toStoredReadEvidence(usableEvidence), "topic-1").evidence).toEqual(usableEvidence)
})

test("a recheck compares a usable baseline and treats an outdated or unreadable one as missing", async () => {
	spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const readEvidence = toInspectionReadEvidence(TEST_PINNED_READ.commitSha)

	// a usable baseline leaves the unchanged file to the recheck without a model, whichever model read the file last
	for (const aiModelAlias of [readEvidence.alias, "earlier-model"]) {
		const usableReadBaseline = toStoredReadEvidence({
			...toInspectionReadEvidence(LAST_COMMIT_SHA),
			alias: aiModelAlias,
		})
		expect(await compareWithBaseline(readEvidence, usableReadBaseline)).toEqual(new Set(["src/orders.ts"]))
	}

	// an outdated or unreadable baseline compares nothing
	for (const unusableReadBaseline of [
		toStoredReadEvidence(toInspectionReadEvidence(LAST_COMMIT_SHA, 1)),
		UNDECODABLE_READ_EVIDENCE,
	]) {
		expect(await compareWithBaseline(readEvidence, unusableReadBaseline)).toBeUndefined()
	}
})

test("a partial refresh stores no read evidence and adds the incomplete reason", async () => {
	// mute the warning of an unreadable value, and mark the pinned read as partial
	spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const sentQueries = stubConnectionPool()
	await markPartialRead(TEST_PINNED_READ)

	// the update sets the read evidence to null, and none of its values decodes as evidence
	const [partialUpdate] = toTableUpdates(sentQueries, "inspections")
	expect(partialUpdate?.text).toContain('"read_evidence" = $')
	expect(partialUpdate?.values).toContain(null)
	expect(JSON.stringify(partialUpdate?.values)).toContain("incomplete")
	const decodedStates = partialUpdate?.values.map((sentValue) => decodeReadEvidence(sentValue, "topic-1").state)
	// Keep an incomplete pass out of the usable baseline.
	expect(decodedStates).not.toContain("usable")
})

test("a read that missed only follow-up checks is marked partial and keeps its evidence", async () => {
	// mark one read whose second checks and earlier issues are open, and one whose architecture is incomplete too
	const sentQueries = stubConnectionPool()
	const missedCheckGaps: InspectionGap[] = [{ reason: "recheck" }, { reason: "earlierRecheck" }]
	await markPartialRead(TEST_PINNED_READ, missedCheckGaps)
	await markPartialRead(TEST_PINNED_READ, [...missedCheckGaps, { reason: "architecture" }])

	// both updates write the mark
	const [keptUpdate, droppedUpdate] = toTableUpdates(sentQueries, "inspections")
	expect(JSON.stringify(keptUpdate?.values)).toContain("incomplete")
	expect(JSON.stringify(droppedUpdate?.values)).toContain("incomplete")

	// only the second one touches the evidence
	expect(keptUpdate?.text).not.toContain('"read_evidence"')
	expect(droppedUpdate?.text).toContain('"read_evidence" = $')
	expect(droppedUpdate?.values).toContain(null)
})

test("a baseline that an earlier release cleared for a new model reads as missing", () => {
	// pack the marker that a saved model left in place of the baseline
	const clearedReadEvidence = inspections.readEvidence.mapToDriverValue({ modelChanged: true } as never)
	expect(decodeReadEvidence(clearedReadEvidence, "topic-1")).toEqual({ state: "missing" })

	// expect a baseline that kept its map beside the marker to stay usable
	const keptReadEvidence = toStoredReadEvidence({
		...toInspectionReadEvidence(LAST_COMMIT_SHA),
		modelChanged: true,
		activeInspectionId: "prior",
	})
	expect(decodeReadEvidence(keptReadEvidence, "topic-1").state).toBe("usable")
})
