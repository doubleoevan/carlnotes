// the Java and Kotlin read baseline tests. the first read after Java and Kotlin support is full with reason baseline at
// the preview and at the read. a partial refresh keeps the earlier baseline, a Topic with no selected Java or Kotlin
// keeps its baseline, a lone Gradle Kotlin build script counts as Kotlin, and a Kotlin file added after a complete read
// is read as a changed file. every read runs on the fixture binary, which maps each file as lines
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { DEFAULT_INSPECTION_MODEL } from "@carlnotes/contracts/enums"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSelectionRow,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { toInspectableFiles } from "./inspectableFiles"
import {
	type InspectionReadEvidence,
	type InspectionReadPlan,
	markPartialRead,
	stageInspectionEvidence,
} from "./inspectionReadHistory"
import {
	EARLIER_POLICY_KEY,
	LAST_COMMIT_SHA,
	NEXT_COMMIT_SHA,
	planAgainstBaseline,
	toBaselineWithoutJvmSyntax,
	toRepositoryRowWithBaseline,
	toStagedEvidence,
} from "./inspectionReadPlanTestFixtures"
import { type InspectionReadQuote, previewInspectionReadHere } from "./inspectionReadPreview"
import { INSPECTION_MAP_VERSION, toStoredInspectionMap } from "./inspectionRepositoryMap"
import * as inspectionSnapshot from "./inspectionSnapshot"
import { publishInspectionStatus } from "./inspectionStages"
import * as installedRepositoryReader from "./installedRepositoryReader"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import type { RepositoryReader } from "./repositoryReader"
import {
	readTestMap,
	restoreReaderTestSettings,
	TEST_PINNED_READ,
	toTestReadEvidence,
	useFixtureBinary,
} from "./sourceReadTestFixtures"

// two TypeScript files. the large file keeps one changed file small beside the snapshot
const USERS_PATH = "src/users.ts"
const TYPESCRIPT_FILES = new Map([
	["src/catalog.ts", `export const catalog = "${"x".repeat(20_000)}"\n`],
	[USERS_PATH, "export function listUsers() {\n\treturn []\n}\n"],
])
const CHANGED_USERS_TEXT = "export function listUsers() {\n\treturn [1]\n}\n"

// the last read's files of a Topic with a Java class and its Kotlin caller of another package
const ORDER_SERVICE_PATH = "src/main/java/com/acme/orders/OrderService.java"
const INVOICE_JOB_PATH = "src/main/kotlin/com/acme/billing/InvoiceJob.kt"
const LAST_READ_FILES = new Map([
	...TYPESCRIPT_FILES,
	[ORDER_SERVICE_PATH, "package com.acme.orders;\n\npublic class OrderService {\n}\n"],
	[INVOICE_JOB_PATH, "package com.acme.billing\n\nimport com.acme.orders.OrderService\n\nclass InvoiceJob\n"],
])
// the next commit adds a method to the Java class
const NEXT_COMMIT_FILES = new Map(LAST_READ_FILES).set(
	ORDER_SERVICE_PATH,
	"package com.acme.orders;\n\npublic class OrderService {\n\tpublic int countOrders() {\n\t\treturn 0;\n\t}\n}\n",
)

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
})

// preview the next read of a Topic whose repository holds the snapshot at the next commit
async function previewNextRead(
	readBaseline: InspectionReadEvidence,
	snapshotFiles: Map<string, string>,
): Promise<InspectionReadQuote | undefined> {
	// the repository's row as the preview authorizes it, and its row with the read baseline for the plan
	const authorizedRepository = {
		topicId: "topic-1",
		ownerId: "owner-1",
		inspectionKind: "performance",
		inspectionModel: DEFAULT_INSPECTION_MODEL,
		githubRepositoryId: 42,
		githubOwner: "acme",
		githubName: "shop",
		defaultBranch: "main",
		repositoryVisibility: "public",
		inspectedCommitSha: LAST_COMMIT_SHA,
		hasReadBaseline: true,
		inspectableBytes: 20_000,
	}
	stubConnectionPool(({ text }) => {
		if (!text.includes('from "topic_repositories"')) {
			return []
		}
		// the authorization asks only whether a baseline is stored. the estimate of past reads selects no baseline
		if (text.includes('"read_baseline" is not null')) {
			return [toSelectionRow(authorizedRepositoryColumns, authorizedRepository)]
		}
		return text.includes('"read_baseline"') ? [toRepositoryRowWithBaseline({ readEvidence: readBaseline })] : []
	})

	// GitHub's repository with its default branch at the next commit, and the stored snapshot
	const repositoryMetadata = { githubOwner: "acme", githubName: "shop", githubRepositoryId: 42, defaultBranch: "main" }
	const repositoryReader = {
		readRepositoryById: async () => ({ ...repositoryMetadata, visibility: "public", isArchived: false }),
		readDefaultBranchCommit: async () => NEXT_COMMIT_SHA,
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 1 })),
	}
	spyOn(installedRepositoryReader, "inspectionRepositoryReader").mockResolvedValue(
		repositoryReader as unknown as RepositoryReader,
	)
	spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(snapshotFiles)
	const readPreviewInput = { topicId: "topic-1", userId: "owner-1", ownerFull: false, includeFullInspection: false }
	return (await previewInspectionReadHere(readPreviewInput))?.quote
}

test("the first read after Java and Kotlin support is full with reason baseline at the preview and at the read", async () => {
	useFixtureBinary()
	const earlierBaseline = toBaselineWithoutJvmSyntax(LAST_READ_FILES)

	// the read plans every file and compares nothing with the earlier baseline
	const readPlan = await planAgainstBaseline({ readEvidence: earlierBaseline, snapshotFiles: NEXT_COMMIT_FILES })
	expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(readPlan.decision.paths).toEqual([...NEXT_COMMIT_FILES.keys()].sort())
	expect(readPlan.isBaselineUnusable).toBe(true)
	expect(readPlan.prior).toBeUndefined()
	expect(readPlan.map.version).toBe(INSPECTION_MAP_VERSION)

	// the preview quotes the same full read of the same commit
	const readQuote = await previewNextRead(earlierBaseline, NEXT_COMMIT_FILES)
	expect(readQuote).toMatchObject({
		mode: "full",
		reasons: ["baseline"],
		commitSha: NEXT_COMMIT_SHA,
		baseline: LAST_COMMIT_SHA,
		alias: readPlan.aiModelAlias,
		selection: readPlan.selection,
		totalBytes: readPlan.decision.totalBytes,
	})

	// another reason for a full read stays beside the baseline
	const planOnAnotherModel = await planAgainstBaseline({
		readEvidence: earlierBaseline,
		snapshotFiles: NEXT_COMMIT_FILES,
		aiModelIdentity: "another model",
	})
	expect(planOnAnotherModel.decision).toMatchObject({ mode: "full", reasons: ["baseline", "model"] })
})

test("one unchanged Java or Kotlin file with no imports or calls is enough for the full read", async () => {
	useFixtureBinary()
	for (const emptyFilePath of [
		"src/main/java/com/acme/Marker.java",
		"src/main/kotlin/com/acme/Marker.kt",
		"scripts/seed.main.kts",
	]) {
		// the last read held the empty file too, and the next commit changes a TypeScript file alone
		const lastReadFiles = new Map([...TYPESCRIPT_FILES, [emptyFilePath, ""]])
		const snapshotFiles = new Map(lastReadFiles).set(USERS_PATH, CHANGED_USERS_TEXT)
		const earlierBaseline = toBaselineWithoutJvmSyntax(lastReadFiles)

		// a baseline whose list lacks both languages, and one from before the list with and without the Python marker
		for (const syntaxFields of [
			{},
			{ syntaxLanguages: undefined, hasPythonSyntax: true },
			{ syntaxLanguages: undefined },
		]) {
			const readEvidence = { ...earlierBaseline, ...syntaxFields }
			const readPlan = await planAgainstBaseline({ readEvidence, snapshotFiles })
			expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
			expect(readPlan.isBaselineUnusable).toBe(true)
		}
	}
})

// the value that an update sets a column to, or undefined if the update leaves the column alone
function toUpdatedValue(tableUpdate: SentQuery | undefined, columnName: string): unknown {
	const parameterNumber = tableUpdate?.text.match(new RegExp(`"${columnName}" = \\$(\\d+)`))?.[1]
	return parameterNumber === undefined ? undefined : tableUpdate?.values[Number(parameterNumber) - 1]
}

test("a partial refresh keeps the earlier baseline, and a complete refresh lets unchanged Java and Kotlin files support an incremental read", async () => {
	useFixtureBinary()
	const earlierBaseline = toBaselineWithoutJvmSyntax(LAST_READ_FILES)

	// the refresh of the last commit's files is a full read
	const refreshPlan = await planAgainstBaseline({ readEvidence: earlierBaseline, snapshotFiles: LAST_READ_FILES })
	expect(refreshPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	const pinnedRefresh = {
		...TEST_PINNED_READ,
		commitSha: LAST_COMMIT_SHA,
		inspectionKind: "performance",
		readMode: "full",
		readReasons: refreshPlan.decision.reasons,
		startedAt: new Date(),
	} as PinnedInspectionRow

	// a partial refresh stores no evidence and marks the read incomplete
	const partialReadQueries = stubConnectionPool()
	await markPartialRead(pinnedRefresh)
	const [partialReadUpdate] = toTableUpdates(partialReadQueries, "inspections")
	expect(toUpdatedValue(partialReadUpdate, "read_evidence")).toBeNull()
	expect(String(toUpdatedValue(partialReadUpdate, "read_reasons"))).toContain("incomplete")

	// the publication of an incomplete read leaves the repository's row and its baseline alone
	const incompleteInspectionRow = ["anthropicPremium", null, ["baseline", "incomplete"], null, null]
	const publicationQueries = stubConnectionPool(({ text }) =>
		text.startsWith('update "inspections"') ? [incompleteInspectionRow] : [],
	)
	await db.transaction((transaction) => publishInspectionStatus(transaction, pinnedRefresh))
	expect(toTableUpdates(publicationQueries, "inspections")).toHaveLength(1)
	expect(toTableUpdates(publicationQueries, "topic_repositories")).toEqual([])

	// the next commit's read against the earlier baseline is full again
	const planAfterPartialRefresh = await planAgainstBaseline({
		readEvidence: earlierBaseline,
		snapshotFiles: NEXT_COMMIT_FILES,
	})
	expect(planAfterPartialRefresh.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })

	// a complete refresh stores the languages that the current reader parses as syntax
	const completeReadQueries = stubConnectionPool()
	await stageInspectionEvidence(pinnedRefresh, refreshPlan, { architecture: EMPTY_ARCHITECTURE })
	const completeBaseline = toStagedEvidence(completeReadQueries)
	expect(completeBaseline).toMatchObject({ commitSha: LAST_COMMIT_SHA, syntaxLanguages: [...SYNTAX_LANGUAGES] })

	// the next commit's read is then incremental. the unchanged Kotlin file with no calls is compared and left out
	const planAfterCompleteRefresh = await planAgainstBaseline({
		readEvidence: completeBaseline,
		snapshotFiles: NEXT_COMMIT_FILES,
	})
	expect(planAfterCompleteRefresh.decision).toMatchObject({ mode: "incremental", reasons: [] })
	expect(planAfterCompleteRefresh.decision.paths).toEqual([ORDER_SERVICE_PATH])
	expect(planAfterCompleteRefresh.isBaselineUnusable).toBe(false)
	expect(planAfterCompleteRefresh.prior?.hashes.has(INVOICE_JOB_PATH)).toBe(true)
})

// plan and preview the next commit, which changes one TypeScript file, against the earlier baseline of the files
async function planAndPreviewTypeScriptChange(
	lastReadFiles: Map<string, string>,
): Promise<{ readPlan: InspectionReadPlan; readQuote: InspectionReadQuote | undefined }> {
	const snapshotFiles = new Map(lastReadFiles).set(USERS_PATH, CHANGED_USERS_TEXT)
	const earlierBaseline = toBaselineWithoutJvmSyntax(lastReadFiles)
	const readPlan = await planAgainstBaseline({ readEvidence: earlierBaseline, snapshotFiles })
	return { readPlan, readQuote: await previewNextRead(earlierBaseline, snapshotFiles) }
}

test("a Topic with no selected Java or Kotlin keeps its baseline", async () => {
	useFixtureBinary()
	// a repository whose Java and Kotlin files are build output, the Gradle cache, a generated folder and a vendored copy
	const excludedPaths = [
		"target/classes/com/acme/Order.java",
		"build/generated/source/kapt/main/com/acme/OrderMapperImpl.java",
		"out/production/classes/com/acme/Order.kt",
		".gradle/8.5/kotlin-dsl/accessors/Accessors.kt",
		"service/generated-sources/com/acme/OrderMapperImpl.java",
		"vendor/acme/Orders.kt",
	]
	const treeEntries = [...TYPESCRIPT_FILES.keys(), ...excludedPaths].map((path) => ({ path, size: 10 }))
	const { files: selectedFiles } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "performance" })
	expect(selectedFiles.map((selectedFile) => selectedFile.path).sort()).toEqual([...TYPESCRIPT_FILES.keys()])

	// the read after the release compares the selected files with the earlier baseline on the same map version
	const { readPlan, readQuote } = await planAndPreviewTypeScriptChange(TYPESCRIPT_FILES)
	expect(readPlan.decision).toMatchObject({ mode: "incremental", reasons: [], paths: [USERS_PATH] })
	expect(readPlan.isBaselineUnusable).toBe(false)
	expect(readPlan.prior?.hashes.size).toBe(TYPESCRIPT_FILES.size)
	expect(readPlan.map.version).toBe(INSPECTION_MAP_VERSION)
	expect(readQuote).toMatchObject({ mode: "incremental", reasons: [] })
})

test("a lone Gradle Kotlin build script takes the one full read", async () => {
	useFixtureBinary()
	// the build script is the Topic's only Java or Kotlin file, and Performance selects it
	const buildScriptPath = "build.gradle.kts"
	const lastReadFiles = new Map([
		...TYPESCRIPT_FILES,
		[buildScriptPath, 'plugins {\n\tkotlin("jvm") version "2.0.0"\n}\n'],
	])
	const treeEntries = [...lastReadFiles.keys()].map((path) => ({ path, size: 10 }))
	const { files: selectedFiles } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "performance" })
	expect(selectedFiles.map((selectedFile) => selectedFile.path)).toContain(buildScriptPath)

	// the unchanged script counts as Kotlin, at the read and at the preview
	const { readPlan, readQuote } = await planAndPreviewTypeScriptChange(lastReadFiles)
	expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(readPlan.isBaselineUnusable).toBe(true)
	expect(readQuote).toMatchObject({ mode: "full", reasons: ["baseline"] })
})

test("a Kotlin file added after a complete read is read as a changed file", async () => {
	useFixtureBinary()
	// a TypeScript Topic whose last read completed under the current policy and held no Kotlin file
	const lastRead = toTestReadEvidence(toStoredInspectionMap(readTestMap(TYPESCRIPT_FILES)), LAST_COMMIT_SHA)
	const reportPath = "src/main/kotlin/com/acme/Report.kt"
	const snapshotFiles = new Map([...TYPESCRIPT_FILES, [reportPath, "package com.acme\n\nclass Report\n"]])

	// the list holds Kotlin although the read held no Kotlin file, so the read stays incremental
	const completeRead = { ...lastRead, syntaxLanguages: [...SYNTAX_LANGUAGES] }
	const readPlan = await planAgainstBaseline({ readEvidence: completeRead, snapshotFiles })
	expect(readPlan.decision).toMatchObject({ mode: "incremental", reasons: [], paths: [reportPath] })
	expect(readPlan.isBaselineUnusable).toBe(false)

	// the same read staged under an earlier policy key lists no Kotlin, so the added file takes a full read
	const baseSyntaxLanguages = ["typescript", "tsx", "javascript", "go"]
	const planAfterEarlierPolicy = await planAgainstBaseline({
		readEvidence: { ...lastRead, syntaxLanguages: baseSyntaxLanguages, policyKey: EARLIER_POLICY_KEY },
		snapshotFiles,
	})
	expect(planAfterEarlierPolicy.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
})
