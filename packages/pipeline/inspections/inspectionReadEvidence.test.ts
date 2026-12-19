// the read evidence tests. the read plan loads the last read after the source read and keeps hashes without the map
// an incremental read parses every selected file. a publication, a resume and a manual start select no read evidence
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionColumnsWithoutReadEvidence } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import { planInspectionRead } from "./inspectionReadEvidence"
import { INSPECTION_READ_RULES, type InspectionReadEvidence } from "./inspectionReadHistory"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import { readSnapshotSource } from "./readAvailableSource"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import type { RepositoryReader } from "./repositoryReader"
import { readTestMap } from "./sourceReadTestFixtures"
import { startInspection } from "./startInspection"

// the commit of the last read and the next commit of the default branch
const LAST_COMMIT_SHA = "a".repeat(40)
const NEXT_COMMIT_SHA = "b".repeat(40)

// the fields of the repository's row that the read plan selects, in their order
const REPOSITORY_SELECTION = {
	ownerId: inspectionRepositories.ownerId,
	baseline: inspectionRepositories.readBaseline,
	last: inspectionRepositories.inspectedCommitSha,
	inspectionModel: inspectionRepositories.inspectionModel,
}

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("an incremental read parses every selected file, and its plan keeps the last read's hashes without its map", async () => {
	// the last read held three files. the next commit changed one of the files
	const lastFiles = new Map([
		["src/orders.ts", 'import { toTotal } from "./totals"\nexport function listOrders() {\n\treturn toTotal(1)\n}\n'],
		["src/totals.ts", "export function toTotal(count: number) {\n\treturn count\n}\n"],
		["src/users.ts", "export function listUsers() {\n\treturn []\n}\n"],
	])
	const changedText = "export function listUsers() {\n\treturn [1]\n}\n"
	const snapshotFiles = new Map([...lastFiles, ["src/users.ts", changedText]])
	const lastRead: InspectionReadEvidence = {
		selection: toModulePathsHash(null, "performance"),
		map: readTestMap(lastFiles),
		commitSha: LAST_COMMIT_SHA,
		alias: "fixture",
		lastFullAt: new Date().toISOString(),
		policyKey: inspectionPolicyKey("performance"),
		rules: `${INSPECTION_READ_RULES}:performance-v2`,
		notes: [],
		architecture: EMPTY_ARCHITECTURE,
		commitCount: null,
	}

	// the counts of the read and the count of parsed files at each load of the last read
	const readerMetrics: Record<string, number> = {}
	const filesParsedAtLoad: (number | undefined)[] = []

	// the connection pool returns the repository's row as the database stores it
	stubConnectionPool(({ text }) => {
		if (!text.includes('from "topic_repositories"')) {
			return []
		}
		filesParsedAtLoad.push(readerMetrics.filesParsed)
		return [toSelectionRow(REPOSITORY_SELECTION, { ownerId: "owner-1", baseline: lastRead, last: LAST_COMMIT_SHA })]
	})

	// the model's identity and a next commit that follows the last commit
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
	const repositoryReader = { compareCommits: async () => ({ isAncestor: true, commitCount: 1 }) }
	const inspectionReadPlan = await planInspectionRead({
		topicId: "topic-1",
		inspectionKind: "performance",
		commitSha: NEXT_COMMIT_SHA,
		modulePaths: null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: repositoryReader as unknown as RepositoryReader,
		snapshotFiles,
		ownerFull: false,
		inspectionPayer: "platform",
		metrics: readerMetrics,
	})

	// the source was read and counted before the last read was loaded
	expect(filesParsedAtLoad).toEqual([3])
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "incremental", paths: ["src/users.ts"] })

	// every selected file was parsed and no file was reused. symbols and references were counted over all three files
	expect(readerMetrics).toMatchObject({
		filesParsed: 3,
		filesReused: 0,
		filesFailedToParse: 0,
		symbolsMapped: 3,
		importsResolved: 1,
	})

	// the plan keeps each file's hash from the last read and drops the map of the last read
	const lastHashes = new Map(lastRead.map.files.map((mapFile) => [mapFile.path, mapFile.hash]))
	expect(inspectionReadPlan.prior?.hashes).toEqual(lastHashes)
	expect(inspectionReadPlan.prior).not.toHaveProperty("map")

	// a snapshot read with no read plan leaves the counts of the planned read unchanged
	const primaryCounts = { ...readerMetrics }
	await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })
	expect(readerMetrics).toEqual(primaryCounts)
})

test("a publication, a resume and a manual start leave the read evidence in the database", async () => {
	// a running manual Full Inspection. the resume reads this Inspection before looking for an earlier Inspection
	const runningInspection = {
		id: "inspection-2",
		topicId: "topic-1",
		ownerId: "owner-1",
		commitSha: NEXT_COMMIT_SHA,
		inspectionKind: "performance",
		trigger: "manual",
		readMode: "full",
		status: "running",
		startedAt: new Date(),
	}
	const sentQueries = stubConnectionPool(({ text, values }) =>
		text.includes('from "inspections"') && values.includes("inspection-2") && !text.includes(" order by ")
			? [toSelectionRow(inspectionColumnsWithoutReadEvidence, runningInspection)]
			: [],
	)

	// a publication and an ending notice of an Inspection that the table does not hold
	expect(await publishRecoveredInspection({ inspectionId: "inspection-1" })).toBe("empty")
	await notifyInspectionEnding("inspection-1")

	// a resume with no earlier Inspection and a manual start of a Topic with no repository
	const resumeOptions = {
		topicId: "topic-1",
		commitSha: NEXT_COMMIT_SHA,
		inspectionKind: "performance" as const,
		modulePaths: null,
		charge: { inspectionId: "inspection-2", ownerId: "owner-1", reservedCents: 0 },
	}
	expect(await findInspectionResumeSource(resumeOptions)).toBeNull()
	const manualStart = startInspection({ topicId: "topic-1", trigger: "manual", startedByUserId: "owner-1" })
	await expect(manualStart).rejects.toThrow("not an inspection Topic")

	// each read of an Inspection selects its other columns and no read evidence
	const inspectionReads = sentQueries.filter(({ text }) => text.includes('from "inspections"'))
	expect(inspectionReads.map(({ text }) => text.includes('"report_gaps"'))).toEqual([true, true, true, true])
	expect(inspectionReads.some(({ text }) => text.includes('"read_evidence"'))).toBe(false)

	// the repository's read asks only whether a read baseline is stored
	const [repositoryRead] = sentQueries.filter(({ text }) => text.includes('from "topic_repositories"'))
	expect(repositoryRead?.text).toContain('"inspected_commit_sha"')
	expect(repositoryRead?.text.match(/"read_baseline"( is not null)?/g)).toEqual(['"read_baseline" is not null'])
})
