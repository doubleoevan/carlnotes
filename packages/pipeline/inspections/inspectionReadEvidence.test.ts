// the read evidence tests. the read plan loads the last read after the source read and keeps hashes without the map
// an incremental read parses every selected file. a publication, a resume and a manual start select no read evidence.
// a baseline that the plan cannot use plans a full read and never throws, and a resumed read plans the same selection.
// a changed guide plans a small Quality read, and a guide that comes, goes or moves plans a full one.
// a baseline with the earlier version of a package rule still plans an incremental read.
// a small read with the notes of every file selects the direct neighbors alone, and a confirmed read keeps its mode.
// a first attempt reads past the files that the reader cannot read, and a missing binary plans a full degraded read
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspectionKinds"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { inspectionColumnsWithoutReadEvidence } from "@carlnotes/db/inspectionMetadata"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as monitoring from "@carlnotes/server/monitoring"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import { planInspectionRead } from "./inspectionReadEvidence"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import {
	LAST_COMMIT_SHA,
	LAST_READ_FILES,
	NEXT_COMMIT_FILES,
	NEXT_COMMIT_SHA,
	planAgainstBaseline,
	REPOSITORY_SELECTION,
	toLastRead,
} from "./inspectionReadPlanTestFixtures"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { inspectionPolicyKey, inspectionSubjectPaths, selectInspectionSnapshotFiles } from "./inspectionScopes"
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
		billedUserId: "owner-1",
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
		charge: { inspectionId: "inspection-2", billedUserId: "owner-1", reservedCents: 0 },
	}
	expect(await findInspectionResumeSource(resumeOptions)).toBeNull()
	const manualStart = startInspection({ topicId: "topic-1", trigger: "manual", startedByUserId: "owner-1" })
	await expect(manualStart).rejects.toThrow("not an inspection Topic")

	// each read of an Inspection selects its other columns, and asks at most whether it has read evidence
	const inspectionReads = sentQueries.filter(({ text }) => text.includes('from "inspections"'))
	expect(inspectionReads.map(({ text }) => text.includes('"report_gaps"'))).toEqual([true, true, true, true, true])
	const selectedTexts = inspectionReads.map(({ text }) => text.replaceAll('"read_evidence" is not null', ""))
	expect(selectedTexts.some((selectedText) => selectedText.includes('"read_evidence"'))).toBe(false)

	// the repository's read asks only whether a read baseline is stored. the resume asks the same table for a takeover
	const [repositoryRead] = sentQueries.filter(
		({ text }) => text.includes('from "topic_repositories"') && !text.includes('from "inspections"'),
	)
	expect(repositoryRead?.text).toContain('"inspected_commit_sha"')
	expect(repositoryRead?.text.match(/"read_baseline"( is not null)?/g)).toEqual(['"read_baseline" is not null'])
})

test("a baseline that the plan cannot use plans a full read with reason baseline, and only an unreadable one warns", async () => {
	const reportWarningSpy = spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const lastRead = toLastRead()

	// Preserve ordinary reads until this model qualifies for both roles.
	const legacy = await planAgainstBaseline({
		readEvidence: { ...lastRead, fileNoteVersion: undefined, leadDecisions: undefined },
	})
	expect(legacy.isBaselineUnusable).toBe(false)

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

test("a small read with the notes of every file selects the direct neighbors, and a confirmed one keeps its notes", async () => {
	// the last read wrote notes, and the model proxy names both deployments
	const readEvidence = { ...toLastRead(), fileNoteVersion: 1 as const, leadDecisions: {} }
	const findDeployments = spyOn(aliases, "hasSharedReadDeployments").mockResolvedValue(true)
	const estimatedPlan = await planAgainstBaseline({ readEvidence })
	expect(estimatedPlan).toMatchObject({
		canUseFileNotes: true,
		decision: { mode: "incremental", paths: ["src/db/orders.ts", "src/api/orders.ts", "src/db/index.ts"] },
	})

	// lose the proxy. the confirmed read keeps its notes and its paths, and a new estimate plans an ordinary read
	findDeployments.mockResolvedValue(false)
	const confirmedPlan = await planAgainstBaseline({ readEvidence, readMode: "incremental", readReasons: [] })
	expect(confirmedPlan).toMatchObject({ canUseFileNotes: true, decision: estimatedPlan.decision })
	const ordinaryPlan = await planAgainstBaseline({ readEvidence })
	expect(ordinaryPlan.canUseFileNotes).toBe(false)
	expect(ordinaryPlan.decision.paths).toContain("src/api/routes.ts")
})

test("a read that was confirmed as full because its neighbors did not fit stays full", async () => {
	// the same change gives a small read by itself
	const readEvidence = { ...toLastRead(), fileNoteVersion: 1 as const, leadDecisions: {} }
	spyOn(aliases, "hasSharedReadDeployments").mockResolvedValue(true)
	const confirmedPlan = await planAgainstBaseline({ readEvidence, readMode: "full", readReasons: ["coverage"] })
	expect(confirmedPlan.decision).toMatchObject({ mode: "full", reasons: ["coverage"] })
	const ownerPlan = await planAgainstBaseline({ readEvidence, readMode: "full", readReasons: ["owner"] })
	expect(ownerPlan.decision.mode).toBe("incremental")
})

test("a changed guide plans a small Quality read, and an added, a removed or a moved guide plans a full one", async () => {
	// the last Quality read held two guides, and a document that the first one links
	const inspectionKind = "quality"
	const lastFiles = new Map([
		...LAST_READ_FILES,
		["AGENTS.md", "Name the noun. Read the [rules](docs/rules.md).\n"],
		["docs/rules.md", "Write short names.\n"],
		["src/db/AGENTS.md", "Limit each query.\n"],
	])

	// store the rules and the selection that a Quality read plans
	const readEvidence = { ...toLastRead(lastFiles), policyKey: inspectionPolicyKey(inspectionKind) }
	const { rules, selection } = await planAgainstBaseline({ readEvidence, snapshotFiles: lastFiles, inspectionKind })
	Object.assign(readEvidence, { rules, selection })

	// another text in a guide
	const filesWithChangedGuide = new Map(lastFiles).set("docs/rules.md", "Write full names.\n")
	const changedGuidePlan = await planAgainstBaseline({
		readEvidence,
		snapshotFiles: filesWithChangedGuide,
		inspectionKind,
	})
	expect(changedGuidePlan.decision).toMatchObject({
		mode: "incremental",
		paths: ["AGENTS.md", "docs/rules.md", "src/db/AGENTS.md"],
	})

	// one guide more, and one guide less
	const filesWithAddedGuide = new Map(lastFiles).set("src/api/AGENTS.md", "Name the route.\n")
	const filesWithRemovedGuide = new Map(lastFiles)
	filesWithRemovedGuide.delete("src/db/AGENTS.md")

	// the same guides, but the document is linked from another folder
	const filesWithMovedGuide = new Map(lastFiles)
		.set("AGENTS.md", "Name the noun.\n")
		.set("src/db/AGENTS.md", "Limit each query. Read the [rules](../../docs/rules.md).\n")
	for (const snapshotFiles of [filesWithAddedGuide, filesWithRemovedGuide, filesWithMovedGuide]) {
		const readPlan = await planAgainstBaseline({ readEvidence, snapshotFiles, inspectionKind })
		expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["rules"] })
	}
})

test("a baseline from before the packages of a parent workspace still plans an incremental read", async () => {
	// the policy keys of the earlier release. one version in each key is lower than the current version
	for (const [inspectionKind, policyKey] of [
		["upgrades", "1.16.9"],
		["quality", "1.13.9.10.12.8"],
	] as const) {
		expect(policyKey).not.toBe(inspectionPolicyKey(inspectionKind))

		// store the rules and the selection that a read of this kind plans
		const readEvidence = { ...toLastRead(), policyKey }
		const { rules, selection } = await planAgainstBaseline({
			readEvidence,
			snapshotFiles: LAST_READ_FILES,
			inspectionKind,
		})
		Object.assign(readEvidence, { rules, selection })

		// plan the read of the next commit, which changes one file
		const { decision } = await planAgainstBaseline({ readEvidence, inspectionKind })
		expect(decision).toMatchObject({ mode: "incremental", reasons: [] })
		expect(decision.paths).toContain("src/db/orders.ts")
		expect(decision.paths).not.toContain("src/users.ts")
	}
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

test("a baseline that an earlier release cleared for a new model plans a full read with reason baseline", async () => {
	const plan = await planAgainstBaseline({ readEvidence: { modelChanged: true } })
	expect(plan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(plan.isBaselineUnusable).toBe(true)
})
