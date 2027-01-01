// the read history tests: an incremental read's update names the areas whose files differ from the last read's hashes,
// a stored baseline decodes to one state, a recheck treats an unusable baseline as missing, a staged read lists the
// languages that its reader parsed as syntax, which a later read and a recheck compare with their selected files, and
// a partial refresh stores no read evidence unless it missed only follow-up checks
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSelectionRow,
	toTableUpdates,
} from "@carlnotes/db/connectionPoolStub"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	decodeReadEvidence,
	type InspectionReadEvidence,
	type InspectionReadPlan,
	inspectionUpdate,
	loadInspectionFileChanges,
	markPartialRead,
	needsSyntaxBaseline,
	stageInspectionEvidence,
} from "./inspectionReadHistory"
import { toStagedEvidence } from "./inspectionReadPlanTestFixtures"
import { INSPECTION_MAP_VERSION } from "./inspectionRepositoryMap"
import { inspectionPolicyKey } from "./inspectionScopes"
import type { PinnedInspectionRow } from "./pinnedInspection"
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
	const evidenceWithoutFileLists = { ...usableEvidence, leadDecisions: {}, leadDecisionFiles: { files: [] } }

	// each stored value and the state that it decodes to. a version 2 map stored before calls is usable
	const decodedStates = [
		null,
		UNDECODABLE_READ_EVIDENCE,
		toStoredEvidence({ ...usableEvidence, map: { files: [] } }),
		toStoredEvidence(toReadEvidence("a".repeat(40), 1)),
		toStoredEvidence(toReadEvidence("a".repeat(40), INSPECTION_MAP_VERSION + 1)),
		toStoredEvidence(malformedEvidence),
		toStoredEvidence(evidenceWithoutFileLists),
		toStoredEvidence(usableEvidence),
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
	expect(decodeReadEvidence(toStoredEvidence(usableEvidence), "topic-1").evidence).toEqual(usableEvidence)
})

// the commit of the last read, which the stored baseline was read at
const LAST_COMMIT_SHA = "a".repeat(40)

// the files whose stored issues keep their checks, from a comparison of the pinned read's own evidence with a stored
// baseline at the last commit
async function compareWithBaseline(
	readEvidence: InspectionReadEvidence,
	storedReadBaseline: unknown,
): Promise<ReadonlySet<string> | undefined> {
	// the fields of the history row that the recheck selects, in their order
	const historySelection = {
		readEvidence: inspections.readEvidence,
		readBaseline: inspectionRepositories.readBaseline,
		inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
	}

	// the stubbed history row holds the read's own evidence and the stored baseline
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

test("a recheck compares a usable baseline and treats an outdated or unreadable one as missing", async () => {
	spyOn(monitoring, "reportWarning").mockImplementation(() => {})
	const readEvidence = toReadEvidence(TEST_PINNED_READ.commitSha)

	// a usable baseline leaves the unchanged file to the recheck without a model
	const usableReadBaseline = toStoredEvidence(toReadEvidence(LAST_COMMIT_SHA))
	expect(await compareWithBaseline(readEvidence, usableReadBaseline)).toEqual(new Set(["src/orders.ts"]))

	// an outdated or unreadable baseline compares nothing
	for (const unusableReadBaseline of [
		toStoredEvidence(toReadEvidence(LAST_COMMIT_SHA, 1)),
		UNDECODABLE_READ_EVIDENCE,
	]) {
		expect(await compareWithBaseline(readEvidence, unusableReadBaseline)).toBeUndefined()
	}
})

// the languages that a read under the current policy lists, and the languages that a read parsed before Python
const CURRENT_SYNTAX_LANGUAGES = [
	...["typescript", "tsx", "javascript", "go", "python", "rust", "java", "kotlin"],
	...["php", "csharp", "vue", "svelte", "ruby", "swift"],
]
const BASE_SYNTAX_LANGUAGES = ["typescript", "tsx", "javascript", "go"]

// a path of each language that joined after the base languages. a Gradle Kotlin build script is Kotlin too
const LATER_LANGUAGE_PATHS = [
	"app/main.py",
	"src/lib.rs",
	"src/Orders.java",
	"src/Report.kt",
	"build.gradle.kts",
	"app/Order.php",
	"modules/shop/shop.module",
	"src/VisitService.cs",
	"app/models/order.rb",
	"Rakefile",
]

// the languages of the current list that joined before a language
function listSyntaxLanguagesBefore(syntaxLanguage: string): string[] {
	return CURRENT_SYNTAX_LANGUAGES.slice(0, CURRENT_SYNTAX_LANGUAGES.indexOf(syntaxLanguage))
}

// the fields of a read's evidence that say which languages its reader parsed as syntax
type SyntaxFields = Pick<InspectionReadEvidence, "syntaxLanguages" | "hasPythonSyntax">

// stage a full read's evidence under the policy key that its pass started with, and return the evidence that the
// update stores
async function stageReadEvidence(policyKey?: string): Promise<InspectionReadEvidence> {
	const sentQueries = stubConnectionPool()

	// a pinned Performance read and its plan of a full read of one file
	const pinnedInspection: PinnedInspectionRow = {
		...TEST_PINNED_READ,
		inspectionKind: "performance",
		startedAt: new Date(),
	}
	const { map: storedMap, selection } = toReadEvidence(TEST_PINNED_READ.commitSha)
	const readPlan = {
		map: { ...storedMap, files: storedMap.files.map((mapFile) => ({ ...mapFile, calls: [] })) },
		selection,
		aiModelAlias: "inspection-findings",
		decision: { mode: "full", reasons: ["first"], paths: [] },
		commitCount: null,
	}
	await stageInspectionEvidence(pinnedInspection, readPlan as unknown as InspectionReadPlan, {
		architecture: EMPTY_ARCHITECTURE,
		usage: { policyKey },
	})
	return toStagedEvidence(sentQueries)
}

test("a read under the current policy lists every language that the reader parses as syntax, with no Python marker", async () => {
	// a pass with no policy key of its own, and a pass that started under the current policy key
	for (const policyKey of [undefined, inspectionPolicyKey("performance")]) {
		const stagedEvidence = await stageReadEvidence(policyKey)
		expect(stagedEvidence.policyKey).toBe(inspectionPolicyKey("performance"))
		expect(stagedEvidence.syntaxLanguages).toEqual(CURRENT_SYNTAX_LANGUAGES)
		expect(stagedEvidence).not.toHaveProperty("hasPythonSyntax")

		// the list holds each later language though the read's snapshot held no file of one
		expect(needsSyntaxBaseline(stagedEvidence, LATER_LANGUAGE_PATHS)).toBe(false)
	}
})

test("a read staged under an older policy lists the base languages alone, so a selection of a later language needs a baseline", async () => {
	// a pass that started under an older policy key keeps its key and lists the base languages
	const stagedEvidence = await stageReadEvidence("performance-policy-before-python")
	expect(stagedEvidence.policyKey).toBe("performance-policy-before-python")
	expect(stagedEvidence.syntaxLanguages).toEqual(BASE_SYNTAX_LANGUAGES)
	expect(stagedEvidence).not.toHaveProperty("hasPythonSyntax")

	// a selection with a file of a later language needs a baseline, and a selection of the base languages does not
	for (const laterLanguagePath of LATER_LANGUAGE_PATHS) {
		expect(needsSyntaxBaseline(stagedEvidence, ["src/orders.ts", laterLanguagePath])).toBe(true)
	}
	expect(needsSyntaxBaseline(stagedEvidence, ["src/orders.ts", "web/App.tsx", "web/app.js", "cmd/main.go"])).toBe(false)
})

test("evidence from before the list reads as the base languages, and as Python too if it has the Python marker", () => {
	// evidence stored before the list, without and with the Python marker
	const evidenceWithoutPythonMarker = toReadEvidence(LAST_COMMIT_SHA)
	const evidenceWithPythonMarker = { ...evidenceWithoutPythonMarker, hasPythonSyntax: true }

	// evidence with the marker lacks Rust alone. evidence with neither lacks Python and Rust
	expect(needsSyntaxBaseline(evidenceWithPythonMarker, ["app/main.py"])).toBe(false)
	expect(needsSyntaxBaseline(evidenceWithPythonMarker, ["src/lib.rs"])).toBe(true)
	expect(needsSyntaxBaseline(evidenceWithoutPythonMarker, ["app/main.py"])).toBe(true)
	expect(needsSyntaxBaseline(evidenceWithoutPythonMarker, ["src/lib.rs"])).toBe(true)

	// both hold the base languages. a path counts by its extension alone, in any letter case
	const baseLanguagePaths = [
		"src/orders.ts",
		"web/App.tsx",
		"web/app.js",
		"cmd/main.go",
		"docs/lib.rs.md",
		"rs/notes.txt",
	]
	expect(needsSyntaxBaseline(evidenceWithPythonMarker, baseLanguagePaths)).toBe(false)
	expect(needsSyntaxBaseline(evidenceWithoutPythonMarker, baseLanguagePaths)).toBe(false)
	expect(needsSyntaxBaseline(evidenceWithPythonMarker, ["SRC/LIB.RS"])).toBe(true)
})

test("a Java or Kotlin path needs a baseline unless the evidence lists its language", () => {
	// evidence from before the list, and evidence whose list ends at Rust, at Java and at Kotlin
	const readEvidence = toReadEvidence(LAST_COMMIT_SHA)
	const evidenceByName: Record<string, InspectionReadEvidence> = {
		pythonMarker: { ...readEvidence, hasPythonSyntax: true },
		rustList: { ...readEvidence, syntaxLanguages: listSyntaxLanguagesBefore("java") },
		javaList: { ...readEvidence, syntaxLanguages: listSyntaxLanguagesBefore("kotlin") },
		currentList: { ...readEvidence, syntaxLanguages: CURRENT_SYNTAX_LANGUAGES },
	}
	// the names of the evidence whose baseline counts as missing for the paths
	const toEvidenceNamesWithoutBaseline = (filePaths: string[]): string[] =>
		Object.entries(evidenceByName)
			.filter(([, namedEvidence]) => needsSyntaxBaseline(namedEvidence, filePaths))
			.map(([evidenceName]) => evidenceName)

	// a Kotlin source file and a Gradle Kotlin build script are both Kotlin, in any letter case
	expect(toEvidenceNamesWithoutBaseline(["src/main/java/com/acme/Orders.java"])).toEqual(["pythonMarker", "rustList"])
	for (const kotlinPath of ["src/main/kotlin/com/acme/Report.kt", "settings.gradle.KTS", "LEGACY.KT"]) {
		expect(toEvidenceNamesWithoutBaseline([kotlinPath])).toEqual(["pythonMarker", "rustList", "javaList"])
	}

	// a folder or a longer extension that only starts with the name of a language needs no baseline
	const pathsOfOtherLanguages = ["docs/kotlin.md", "src/java/readme.txt", "Main.javax", "cache.pyc", "Makefile"]
	expect(toEvidenceNamesWithoutBaseline(pathsOfOtherLanguages)).toEqual([])
})

test.each([
	{
		languageName: "Swift",
		syntaxLanguage: "swift",
		syntaxPaths: ["Sources/App/Order.swift", "Package.swift", "LEGACY.SWIFT"],
		textPaths: ["App.xcodeproj/project.xcproj", "App.swift.txt", "Package.resolved", "Views.storyboard"],
	},
	{
		languageName: "PHP",
		syntaxLanguage: "php",
		// each ending that the source reader parses as PHP, in any letter case
		syntaxPaths: ["app/Order.php", "views/order.phtml", "modules/shop/shop.module", "LEGACY.PHP", "lib/db.inc"],
		// a Blade or Twig template and a file with a longer ending are read as lines before and after PHP support
		textPaths: ["resources/views/orders/index.blade.php", "templates/order.html.twig", "app/Order.php.txt"],
	},
	{
		languageName: "C#",
		syntaxLanguage: "csharp",
		// a C# file, the code behind a page and an ending in capital letters
		syntaxPaths: ["src/VisitService.cs", "Pages/Index.cshtml.cs", "LEGACY.CS"],
		// a page, a window and a project file are read as text before and after C# support
		textPaths: ["Pages/Index.cshtml", "Shared/Visits.razor", "MainWindow.xaml", "src/Clinic.csproj", "app.css"],
	},
	{
		languageName: "Ruby",
		syntaxLanguage: "ruby",
		// a class, a task, a manifest, the templates that are Ruby code and a page of Arbre
		syntaxPaths: [
			"app/models/order.rb",
			"lib/tasks/orders.rake",
			"Rakefile",
			"Gemfile",
			"fleet.gemspec",
			"config.ru",
			"app/views/orders/index.json.jbuilder",
			"app/views/feed.xml.builder",
			"app/views/admin/_order.arb",
		],
		// a template with its code in marks is read as lines, and other tools use three of Ruby's endings
		textPaths: [
			"app/views/orders/index.html.erb",
			"app/views/show.html.haml",
			"views/index.slim",
			"Gemfile.lock",
			"lib/l10n/app_en.arb",
			"public/index.html.ru",
			"Dockerfile.builder",
		],
	},
])(
	"a $languageName path needs a baseline unless the evidence lists $languageName, and a path of another type never does",
	({ syntaxLanguage, syntaxPaths, textPaths }) => {
		// evidence from before the list, evidence whose list ends before the language and evidence with the current list
		const readEvidence = toReadEvidence(LAST_COMMIT_SHA)
		const earlierEvidence = [
			readEvidence,
			{ ...readEvidence, syntaxLanguages: listSyntaxLanguagesBefore(syntaxLanguage) },
		]
		const currentEvidence = { ...readEvidence, syntaxLanguages: CURRENT_SYNTAX_LANGUAGES }
		for (const syntaxPath of syntaxPaths) {
			expect(earlierEvidence.map((evidence) => needsSyntaxBaseline(evidence, [syntaxPath]))).toEqual([true, true])
			expect(needsSyntaxBaseline(currentEvidence, [syntaxPath])).toBe(false)
		}

		// the files of another type need no new read
		for (const evidence of earlierEvidence) {
			expect(needsSyntaxBaseline(evidence, textPaths)).toBe(false)
		}
	},
)

// a read's evidence whose map also holds a file of a later language, with the syntax fields of the read
function toLaterLanguageEvidence(
	commitSha: string,
	laterLanguageFile: { path: string; language: string },
	syntaxFields: SyntaxFields,
): InspectionReadEvidence {
	const readEvidence = toReadEvidence(commitSha)
	const mapFiles = readEvidence.map.files.flatMap((mapFile) => [
		{ ...mapFile, ...laterLanguageFile, hash: "later-hash" },
		mapFile,
	])
	return { ...readEvidence, ...syntaxFields, map: { ...readEvidence.map, files: mapFiles } }
}

test.each([
	{ path: "src/lib.rs", language: "rust" },
	{ path: "src/main/kotlin/com/acme/Report.kt", language: "kotlin" },
	{ path: "app/Models/Order.php", language: "php" },
	{ path: "src/VisitService.cs", language: "csharp" },
	{ path: "src/Order.vue", language: "vue" },
	{ path: "routes/+page.svelte", language: "svelte" },
	{ path: "app/models/order.rb", language: "ruby" },
	{ path: "Sources/Orders/Order.swift", language: "swift" },
])(
	"a line-based $language baseline supplies no shortcut for rechecks, and a baseline that lists $language compares again",
	async (laterLanguageFile) => {
		const currentSyntaxFields = { syntaxLanguages: CURRENT_SYNTAX_LANGUAGES }
		const readEvidence = toLaterLanguageEvidence(TEST_PINNED_READ.commitSha, laterLanguageFile, currentSyntaxFields)

		// the syntax fields of baselines whose reads took the file as lines. they are evidence from before the list, with and
		// without the Python marker, evidence staged under an older policy, and a list that lacks this language alone
		const lineBasedSyntaxFields: SyntaxFields[] = [
			{},
			{ hasPythonSyntax: true },
			{ syntaxLanguages: BASE_SYNTAX_LANGUAGES },
			{
				syntaxLanguages: CURRENT_SYNTAX_LANGUAGES.filter(
					(syntaxLanguage) => syntaxLanguage !== laterLanguageFile.language,
				),
			},
		]

		// a recheck compares nothing with each of these baselines
		for (const syntaxFields of lineBasedSyntaxFields) {
			const lineBasedBaseline = toStoredEvidence(
				toLaterLanguageEvidence(LAST_COMMIT_SHA, laterLanguageFile, syntaxFields),
			)
			expect(await compareWithBaseline(readEvidence, lineBasedBaseline)).toBeUndefined()
		}

		// a baseline whose read parsed the language as syntax leaves both unchanged files to the recheck without a model
		const syntaxBaseline = toStoredEvidence(
			toLaterLanguageEvidence(LAST_COMMIT_SHA, laterLanguageFile, currentSyntaxFields),
		)
		expect(await compareWithBaseline(readEvidence, syntaxBaseline)).toEqual(
			new Set([laterLanguageFile.path, "src/orders.ts"]),
		)
	},
)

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

test("only selected components need the first syntax read", () => {
	const earlier = { ...toReadEvidence(LAST_COMMIT_SHA), syntaxLanguages: listSyntaxLanguagesBefore("vue") }
	expect(needsSyntaxBaseline(earlier, ["Cart.VUE"])).toBe(true)
	expect(needsSyntaxBaseline(earlier, ["Cart.Svelte"])).toBe(true)
	expect(needsSyntaxBaseline(earlier, ["Cart.svelte.ts", "cart.vue.d.ts", "cart.php"])).toBe(false)
})

test("a model edit keeps only the active run's comparison until the next full read", () => {
	// Pack the same marker as the owner's edit and read it through each path.
	const stored = toStoredEvidence({
		...toReadEvidence(LAST_COMMIT_SHA),
		modelChanged: true,
		activeInspectionId: "prior",
	})
	expect(decodeReadEvidence(stored, "topic-1", "prior").state).toBe("usable")
	expect(decodeReadEvidence(stored, "topic-1", "next").state).toBe("modelChanged")
	expect(decodeReadEvidence(stored, "topic-1").state).toBe("modelChanged")
})
