// the read that refreshes a baseline from before a language's support. the first read after the support of Java and
// Kotlin, PHP, C# or Ruby is full with reason baseline at the preview and at the read, and a partial refresh keeps the
// earlier baseline. a Topic with no selected Java or Kotlin keeps its baseline, a lone Gradle Kotlin build script counts
// as Kotlin, and a Kotlin file added after a complete read is read as a changed file. every read runs on the fixture
// binary, which maps each file as lines
import { afterEach, expect, mock, test } from "bun:test"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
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
	stubPreviewedRepository,
	toBaselineWithoutSyntax,
	toStagedEvidence,
} from "./inspectionReadPlanTestFixtures"
import { type InspectionReadQuote, previewInspectionReadHere } from "./inspectionReadPreview"
import { INSPECTION_MAP_VERSION, toStoredInspectionMap } from "./inspectionRepositoryMap"
import { publishInspectionStatus } from "./inspectionStages"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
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

// the repository of each language: a class that the next commit changes, its unchanged caller and a baseline whose read
// took the language as lines
const LATER_LANGUAGES = [
	{
		languageName: "Java and Kotlin",
		changedFile: [
			"src/main/java/com/acme/orders/OrderService.java",
			"package com.acme.orders;\n\npublic class OrderService {\n}\n",
		] as const,
		unchangedFile: [
			"src/main/kotlin/com/acme/billing/InvoiceJob.kt",
			"package com.acme.billing\n\nimport com.acme.orders.OrderService\n\nclass InvoiceJob\n",
		] as const,
		lineBasedLanguages: ["java", "kotlin"],
	},
	{
		languageName: "PHP",
		changedFile: [
			"app/Services/OrderService.php",
			"<?php\n\nnamespace App\\Services;\n\nfinal class OrderService\n{\n}\n",
		] as const,
		unchangedFile: [
			"app/Jobs/InvoiceJob.php",
			"<?php\n\nnamespace App\\Jobs;\n\nuse App\\Services\\OrderService;\n\nfinal class InvoiceJob\n{\n}\n",
		] as const,
		lineBasedLanguages: ["php"],
	},
	{
		languageName: "C#",
		changedFile: ["src/Orders/OrderService.cs", "namespace Acme.Orders;\n\npublic class OrderService\n{\n}\n"] as const,
		unchangedFile: [
			"src/Billing/InvoiceJob.cs",
			"using Acme.Orders;\n\nnamespace Acme.Billing;\n\npublic class InvoiceJob\n{\n}\n",
		] as const,
		lineBasedLanguages: ["csharp"],
	},
	{
		languageName: "Ruby",
		changedFile: ["app/services/order_service.rb", "class OrderService\nend\n"] as const,
		unchangedFile: ["app/jobs/invoice_job.rb", "class InvoiceJob\n  SERVICE = OrderService\nend\n"] as const,
		lineBasedLanguages: ["ruby"],
	},
]
type LaterLanguage = (typeof LATER_LANGUAGES)[number]

// the files of the last read, and those of the next commit, which adds an empty line after the class
function toCommitFiles({ changedFile, unchangedFile }: LaterLanguage): {
	lastReadFiles: Map<string, string>
	nextCommitFiles: Map<string, string>
} {
	const lastReadFiles = new Map([...TYPESCRIPT_FILES, changedFile, unchangedFile])
	const [changedPath, changedText] = changedFile
	const nextCommitFiles = new Map(lastReadFiles).set(changedPath, `${changedText}\n`)
	return { lastReadFiles, nextCommitFiles }
}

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
	stubPreviewedRepository(readBaseline, snapshotFiles)
	const readPreviewInput = { topicId: "topic-1", userId: null, ownerFull: false, includeFullInspection: false }
	return (await previewInspectionReadHere(readPreviewInput))?.quote
}

test.each(LATER_LANGUAGES)(
	"the first read after the support of $languageName is full with reason baseline at the preview and at the read",
	async (laterLanguage) => {
		useFixtureBinary()
		const { lastReadFiles, nextCommitFiles } = toCommitFiles(laterLanguage)
		const earlierBaseline = toBaselineWithoutSyntax(lastReadFiles, laterLanguage.lineBasedLanguages)

		// the read plans every file and compares nothing with the earlier baseline
		const readPlan = await planAgainstBaseline({ readEvidence: earlierBaseline, snapshotFiles: nextCommitFiles })
		expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		expect(readPlan.decision.paths).toEqual([...nextCommitFiles.keys()].sort())
		expect(readPlan.isBaselineUnusable).toBe(true)
		expect(readPlan.prior).toBeUndefined()
		expect(readPlan.map.version).toBe(INSPECTION_MAP_VERSION)

		// the preview quotes the same full read of the same commit
		const readQuote = await previewNextRead(earlierBaseline, nextCommitFiles)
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
			snapshotFiles: nextCommitFiles,
			aiModelIdentity: "another model",
		})
		expect(planOnAnotherModel.decision).toMatchObject({ mode: "full", reasons: ["baseline", "model"] })
	},
)

test("one unchanged Java, Kotlin, C# or Ruby file with no imports or calls is enough for the full read", async () => {
	useFixtureBinary()
	for (const { emptyFilePath, lineBasedLanguages } of [
		{ emptyFilePath: "src/main/java/com/acme/Marker.java", lineBasedLanguages: ["java", "kotlin"] },
		{ emptyFilePath: "src/main/kotlin/com/acme/Marker.kt", lineBasedLanguages: ["java", "kotlin"] },
		{ emptyFilePath: "scripts/seed.main.kts", lineBasedLanguages: ["java", "kotlin"] },
		{ emptyFilePath: "src/Marker.cs", lineBasedLanguages: ["csharp"] },
		{ emptyFilePath: "lib/marker.rb", lineBasedLanguages: ["ruby"] },
		{ emptyFilePath: "Rakefile", lineBasedLanguages: ["ruby"] },
		{ emptyFilePath: "app/views/orders/index.json.jbuilder", lineBasedLanguages: ["ruby"] },
	]) {
		// the last read held the empty file too, and the next commit changes a TypeScript file alone
		const lastReadFiles = new Map([...TYPESCRIPT_FILES, [emptyFilePath, ""]])
		const snapshotFiles = new Map(lastReadFiles).set(USERS_PATH, CHANGED_USERS_TEXT)
		const earlierBaseline = toBaselineWithoutSyntax(lastReadFiles, lineBasedLanguages)

		// a baseline whose list lacks the language, and one from before the list with and without the Python marker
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

test.each(LATER_LANGUAGES)(
	"$languageName: a partial refresh keeps the earlier baseline, and a complete refresh lets an unchanged file support an incremental read",
	async (laterLanguage) => {
		useFixtureBinary()
		const { lastReadFiles, nextCommitFiles } = toCommitFiles(laterLanguage)
		const earlierBaseline = toBaselineWithoutSyntax(lastReadFiles, laterLanguage.lineBasedLanguages)

		// the refresh of the last commit's files is a full read
		const refreshPlan = await planAgainstBaseline({ readEvidence: earlierBaseline, snapshotFiles: lastReadFiles })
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
		const publicationQueries = stubConnectionPool((poolQuery) =>
			poolQuery.text.startsWith('update "inspections"') ? [incompleteInspectionRow] : [],
		)
		await db.transaction((transaction) => publishInspectionStatus(transaction, pinnedRefresh))
		expect(toTableUpdates(publicationQueries, "inspections")).toHaveLength(1)
		expect(toTableUpdates(publicationQueries, "topic_repositories")).toEqual([])

		// the next commit's read against the earlier baseline is full again
		const planAfterPartialRefresh = await planAgainstBaseline({
			readEvidence: earlierBaseline,
			snapshotFiles: nextCommitFiles,
		})
		expect(planAfterPartialRefresh.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })

		// a complete refresh stores the languages that the current reader parses as syntax
		const completeReadQueries = stubConnectionPool()
		await stageInspectionEvidence(pinnedRefresh, refreshPlan, { architecture: EMPTY_ARCHITECTURE })
		const completeBaseline = toStagedEvidence(completeReadQueries)
		expect(completeBaseline).toMatchObject({ commitSha: LAST_COMMIT_SHA, syntaxLanguages: [...SYNTAX_LANGUAGES] })

		// the next commit's read is then incremental. the unchanged file with no calls is compared and left out
		const planAfterCompleteRefresh = await planAgainstBaseline({
			readEvidence: completeBaseline,
			snapshotFiles: nextCommitFiles,
		})
		expect(planAfterCompleteRefresh.decision).toMatchObject({ mode: "incremental", reasons: [] })
		expect(planAfterCompleteRefresh.decision.paths).toEqual([laterLanguage.changedFile[0]])
		expect(planAfterCompleteRefresh.isBaselineUnusable).toBe(false)
		expect(planAfterCompleteRefresh.prior?.hashes.has(laterLanguage.unchangedFile[0])).toBe(true)
	},
)

// plan and preview the next commit, which changes one TypeScript file, against the earlier baseline of the files
async function planAndPreviewTypeScriptChange(
	lastReadFiles: Map<string, string>,
): Promise<{ readPlan: InspectionReadPlan; readQuote: InspectionReadQuote | undefined }> {
	const snapshotFiles = new Map(lastReadFiles).set(USERS_PATH, CHANGED_USERS_TEXT)
	const earlierBaseline = toBaselineWithoutSyntax(lastReadFiles, ["java", "kotlin"])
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
	const treeEntries = [...TYPESCRIPT_FILES.keys(), ...excludedPaths].map((filePath) => ({ path: filePath, size: 10 }))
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
	const treeEntries = [...lastReadFiles.keys()].map((filePath) => ({ path: filePath, size: 10 }))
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
