// the read evidence tests. the read plan loads the last read after the source read and keeps hashes without the map
// an incremental read parses every selected file. a publication, a resume and a manual start select no read evidence.
// a baseline that the plan cannot use plans a full read and never throws, and a resumed read plans the same selection.
// a first attempt reads past the files that the reader cannot read, and a missing binary plans a full degraded read
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionColumnsWithoutReadEvidence } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as monitoring from "@carlnotes/server/monitoring"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import { planInspectionRead } from "./inspectionReadEvidence"
import type { InspectionReadEvidence, InspectionReadPlan } from "./inspectionReadHistory"
import { toStoredInspectionMap } from "./inspectionRepositoryMap"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
import { readSnapshotSource } from "./readAvailableSource"
import type { RepositoryReader } from "./repositoryReader"
import {
	readTestMap,
	restoreReaderTestSettings,
	toTestReadEvidence,
	useFixtureBinary,
	useMissingReaderBinary,
} from "./sourceReadTestFixtures"
import { startInspection } from "./startInspection"

// the commit of the last read and the next commit of the default branch
const LAST_COMMIT_SHA = "a".repeat(40)
const NEXT_COMMIT_SHA = "b".repeat(40)

// the fields of the repository's row that the read plan selects, in their order
const REPOSITORY_SELECTION = {
	ownerId: inspectionRepositories.ownerId,
	readBaseline: inspectionRepositories.readBaseline,
	inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
	inspectionModel: inspectionRepositories.inspectionModel,
}

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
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
	const lastRead = toTestReadEvidence(readTestMap(lastFiles), LAST_COMMIT_SHA)

	// the counts of the read and the count of parsed files at each load of the last read
	const readerMetrics: Record<string, number> = {}
	const filesParsedAtLoad: (number | undefined)[] = []

	// the connection pool returns the repository's row as the database stores it
	stubConnectionPool(({ text }) => {
		if (!text.includes('from "topic_repositories"')) {
			return []
		}
		filesParsedAtLoad.push(readerMetrics.filesParsed)
		return [
			toSelectionRow(REPOSITORY_SELECTION, {
				ownerId: "owner-1",
				readBaseline: lastRead,
				inspectedCommitSha: LAST_COMMIT_SHA,
			}),
		]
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

// the last read's files: a helper behind a re-export file, its caller, the caller's route, an unrelated file, a large
// file that keeps the change small beside the snapshot, and a file that the next commit deletes
const LAST_READ_FILES = new Map([
	[
		"src/db/orders.ts",
		"export function findOrders() {\n\treturn []\n}\nexport function countOrders() {\n\treturn 0\n}\n",
	],
	["src/db/index.ts", 'export * from "./orders"\n'],
	[
		"src/api/orders.ts",
		'import { findOrders } from "../db"\nexport function listOrders() {\n\treturn findOrders()\n}\n',
	],
	["src/api/routes.ts", 'import { listOrders } from "./orders"\nexport const routes = [listOrders]\n'],
	["src/users.ts", "export function listUsers() {\n\treturn []\n}\n"],
	["src/catalog.ts", `export const catalog = "${"x".repeat(20_000)}"\n`],
	["src/legacy.ts", "export const legacy = 1\n"],
])
// the next commit renames the helper's second function and deletes the legacy file
const NEXT_COMMIT_FILES = new Map(LAST_READ_FILES).set(
	"src/db/orders.ts",
	"export function findOrders() {\n\treturn []\n}\nexport function totalOrders() {\n\treturn 0\n}\n",
)
NEXT_COMMIT_FILES.delete("src/legacy.ts")

// the last read as the plan stores it, on the last read's files
function toLastRead(): InspectionReadEvidence {
	return toTestReadEvidence(toStoredInspectionMap(readTestMap(LAST_READ_FILES)), LAST_COMMIT_SHA)
}

/**
 * Plans a Performance read of the next commit against a read baseline. Read evidence is packed as the column stores it,
 * and a stored value is returned as the driver reads it.
 */
async function planAgainstBaseline(readBaseline: {
	readEvidence?: unknown
	storedReadEvidence?: unknown
	snapshotFiles?: Map<string, string>
}): Promise<InspectionReadPlan> {
	// the connection pool returns the repository's row with the stored baseline
	stubConnectionPool(({ text }) => {
		if (!text.includes('from "topic_repositories"')) {
			return []
		}
		const repositoryRow = toSelectionRow(REPOSITORY_SELECTION, {
			ownerId: "owner-1",
			readBaseline: readBaseline.readEvidence,
			inspectedCommitSha: LAST_COMMIT_SHA,
		})
		return [
			readBaseline.readEvidence === undefined ? repositoryRow.with(1, readBaseline.storedReadEvidence) : repositoryRow,
		]
	})

	// the model's identity and a next commit that follows the last commit
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
	const repositoryReader = {
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...NEXT_COMMIT_FILES.keys()].map((filePath) => ({ path: filePath, size: 1 })),
	}
	return planInspectionRead({
		topicId: "topic-1",
		inspectionKind: "performance",
		commitSha: NEXT_COMMIT_SHA,
		modulePaths: null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: repositoryReader as unknown as RepositoryReader,
		snapshotFiles: readBaseline.snapshotFiles ?? NEXT_COMMIT_FILES,
		ownerFull: false,
		inspectionPayer: "platform",
	})
}

test("a baseline that the plan cannot use plans a full read with reason baseline, and only an unreadable one warns", async () => {
	const reportWarningSpy = spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const lastRead = toLastRead()

	// a baseline on the earlier map version, as the first read after the source reader ships finds it
	const outdatedPlan = await planAgainstBaseline({
		readEvidence: { ...lastRead, map: { ...lastRead.map, version: 1 } },
	})
	expect(outdatedPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(outdatedPlan.isBaselineUnusable).toBe(true)
	expect(reportWarningSpy).not.toHaveBeenCalled()

	// stored text that fails to decrypt, and a version 2 map whose files have no hash
	const malformedMap = { ...lastRead.map, files: lastRead.map.files.map(({ hash: _, ...mapFile }) => mapFile) }
	const unreadableBaselines = [
		{ storedReadEvidence: JSON.stringify("not encrypted") },
		{ readEvidence: { ...lastRead, map: malformedMap } },
	]
	for (const unreadableBaseline of unreadableBaselines) {
		const unreadablePlan = await planAgainstBaseline(unreadableBaseline)
		expect(unreadablePlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		expect(unreadablePlan.isBaselineUnusable).toBe(true)
		expect(unreadablePlan.prior).toBeUndefined()
	}
	expect(reportWarningSpy.mock.calls).toEqual([
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "decode" }],
		["Inspection read evidence unreadable", { topicId: "topic-1", failedStep: "check" }],
	])

	// a version 2 baseline stored before calls were kept plans an incremental read
	const mapWithoutCalls = { ...lastRead.map, files: lastRead.map.files.map(({ calls: _, ...mapFile }) => mapFile) }
	const planWithoutCalls = await planAgainstBaseline({ readEvidence: { ...lastRead, map: mapWithoutCalls } })
	expect(planWithoutCalls.decision.mode).toBe("incremental")
	expect(planWithoutCalls.isBaselineUnusable).toBe(false)
})

test("only selected Python files require a syntax-capable baseline, even with zero calls", async () => {
	// Force a one-time refresh even when the initializer has no body.
	const lastRead = toLastRead()
	const snapshotFiles = new Map([...NEXT_COMMIT_FILES, ["src/__init__.py", ""] as const])
	const legacy = await planAgainstBaseline({ readEvidence: lastRead, snapshotFiles })
	expect(legacy.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(legacy.prior).toBeUndefined()
	expect(legacy.isBaselineUnusable).toBe(true)
	// Keep the current map version and resume normal comparison after a complete read.
	const capable = await planAgainstBaseline({ readEvidence: { ...lastRead, hasPythonSyntax: true }, snapshotFiles })
	expect(capable.map.version).toBe(2)
	expect(capable.isBaselineUnusable).toBe(false)
	expect(capable.decision.mode).toBe("incremental")
})

test("a resumed read plans the same selection, in the same order and with the same subject scopes", async () => {
	// two attempts plan against the same snapshot and the same packed baseline
	const lastRead = toLastRead()
	const firstPlan = await planAgainstBaseline({ readEvidence: lastRead })
	const resumedPlan = await planAgainstBaseline({ readEvidence: lastRead })

	// the changed helper, then by path its caller through the re-export file, the caller's importer and the re-export
	// file. the deleted file is removed
	expect(firstPlan.decision).toMatchObject({
		mode: "incremental",
		paths: ["src/db/orders.ts", "src/api/orders.ts", "src/api/routes.ts", "src/db/index.ts"],
		removed: ["src/legacy.ts"],
	})
	expect(resumedPlan.decision).toEqual(firstPlan.decision)
	expect(resumedPlan.selection).toBe(firstPlan.selection)

	// each Performance subject's scope over the selected files is the same in the same order
	const toSubjectScopes = ({ decision: readDecision, map: repositoryMap }: InspectionReadPlan): string[][] => {
		const selectedFiles = selectInspectionSnapshotFiles(
			NEXT_COMMIT_FILES,
			readDecision.paths,
			"performance",
			readDecision.excerpts,
		)
		return INSPECTION_KINDS.performance.subjects.map((inspectionSubject) => [
			...inspectionSubjectPaths({
				subject: inspectionSubject,
				files: selectedFiles,
				map: repositoryMap,
				candidates: [],
			}),
		])
	}
	expect(toSubjectScopes(resumedPlan)).toEqual(toSubjectScopes(firstPlan))
})

// plan a first read of the files and collect the unread paths, as every worker attempt does
async function planFirstRead(
	snapshotFiles: Map<string, string>,
	reportedUnreadPaths: string[] = [],
): Promise<InspectionReadPlan> {
	// a repository that has never been inspected
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_repositories"')
			? [toSelectionRow(REPOSITORY_SELECTION, { ownerId: "owner-1", readBaseline: null, inspectedCommitSha: null })]
			: [],
	)
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
	return planInspectionRead({
		topicId: "topic-1",
		inspectionKind: "performance",
		commitSha: NEXT_COMMIT_SHA,
		modulePaths: null,
		repository: { githubOwner: "acme", githubName: "shop" },
		reader: {} as RepositoryReader,
		snapshotFiles,
		ownerFull: false,
		inspectionPayer: "platform",
		onUnread: (paths) => reportedUnreadPaths.push(...paths),
	})
}

test("a first attempt reads past a file that crashes the reader and a file past the memory limit", async () => {
	useFixtureBinary()
	const snapshotFiles = new Map([
		["a.ts", "a"],
		["crash.ts", ""],
		["b.ts", "b"],
		["memory.ts", ""],
	])

	// every other file is mapped, and the plan and the worker get the two files as unread
	const reportedUnreadPaths: string[] = []
	const inspectionReadPlan = await planFirstRead(snapshotFiles, reportedUnreadPaths)
	expect(inspectionReadPlan.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts", "b.ts"])
	expect(inspectionReadPlan.unreadPaths).toEqual(["crash.ts", "memory.ts"])
	expect(reportedUnreadPaths.toSorted()).toEqual(["crash.ts", "memory.ts"])
	expect(inspectionReadPlan.readerFailure).toBeUndefined()
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "full", reasons: ["first"] })
})

test("a first attempt with a missing binary plans the same full read of a degraded map", async () => {
	useMissingReaderBinary()
	const snapshotFiles = new Map([
		["src/a.ts", "export const a = 1\n"],
		["src/b.ts", "export const b = 2\n"],
	])

	// the plan keeps every file and reads all of them in full
	const inspectionReadPlan = await planFirstRead(snapshotFiles)
	expect(inspectionReadPlan.readerFailure?.message).toContain("cannot run")
	expect(inspectionReadPlan.unreadPaths).toEqual(["src/a.ts", "src/b.ts"])
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "full", paths: ["src/a.ts", "src/b.ts"] })
	expect([...snapshotFiles.keys()]).toEqual(["src/a.ts", "src/b.ts"])
})
