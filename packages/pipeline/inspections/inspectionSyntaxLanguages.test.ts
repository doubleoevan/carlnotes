// the syntax language tests. a staged read lists the languages that its reader parsed as syntax. a later read and a
// recheck compare this list with the selected files
import { afterEach, expect, mock, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { type InspectionReadEvidence, type InspectionReadPlan, stageInspectionEvidence } from "./inspectionReadHistory"
import { toStagedEvidence } from "./inspectionReadPlanTestFixtures"
import { inspectionPolicyKey } from "./inspectionScopes"
import { needsSyntaxBaseline } from "./inspectionSyntaxLanguages"
import type { PinnedInspectionRow } from "./pinnedInspection"
import {
	compareWithBaseline,
	LAST_COMMIT_SHA,
	toInspectionReadEvidence,
	toStoredReadEvidence,
} from "./readEvidenceTestFixtures"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the languages that a read under the current policy lists, and the languages that a read parsed before Python
const CURRENT_SYNTAX_LANGUAGES = [
	...["typescript", "tsx", "javascript", "go", "python", "rust", "java", "kotlin"],
	...["php", "csharp", "vue", "svelte", "ruby", "swift"],
]
const BASE_SYNTAX_LANGUAGES = ["typescript", "tsx", "javascript", "go"]

// paths of languages that joined after the base languages. a Gradle Kotlin build script is Kotlin too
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
	const { map: storedMap, selection } = toInspectionReadEvidence(TEST_PINNED_READ.commitSha)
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

		// expect every later language in the list, even though the read's snapshot has no file of these languages
		expect(needsSyntaxBaseline(stagedEvidence, LATER_LANGUAGE_PATHS)).toBe(false)
	}
})

test("a read that started before a change of the file rules still counts as the baseline of every language", async () => {
	// take the policy key of an earlier release. the release had the same source reader and earlier file rules
	const [scopeVersion, fileRulesVersion, ...otherPolicyVersions] = inspectionPolicyKey("performance").split(".")
	const earlierPolicyKey = [scopeVersion, Number(fileRulesVersion) - 1, ...otherPolicyVersions].join(".")
	const stagedEvidence = await stageReadEvidence(earlierPolicyKey)
	expect(stagedEvidence.policyKey).toBe(earlierPolicyKey)
	expect(stagedEvidence.syntaxLanguages).toEqual(CURRENT_SYNTAX_LANGUAGES)
	expect(needsSyntaxBaseline(stagedEvidence, LATER_LANGUAGE_PATHS)).toBe(false)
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
	const evidenceWithoutPythonMarker = toInspectionReadEvidence(LAST_COMMIT_SHA)
	const evidenceWithPythonMarker = { ...evidenceWithoutPythonMarker, hasPythonSyntax: true }

	// evidence with the marker lists Python but not Rust. evidence without the marker lists neither language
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
	const readEvidence = toInspectionReadEvidence(LAST_COMMIT_SHA)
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
		const readEvidence = toInspectionReadEvidence(LAST_COMMIT_SHA)
		const evidenceOfEarlierReads = [
			readEvidence,
			{ ...readEvidence, syntaxLanguages: listSyntaxLanguagesBefore(syntaxLanguage) },
		]
		const currentReadEvidence = { ...readEvidence, syntaxLanguages: CURRENT_SYNTAX_LANGUAGES }
		for (const syntaxPath of syntaxPaths) {
			expect(
				evidenceOfEarlierReads.map((earlierReadEvidence) => needsSyntaxBaseline(earlierReadEvidence, [syntaxPath])),
			).toEqual([true, true])
			expect(needsSyntaxBaseline(currentReadEvidence, [syntaxPath])).toBe(false)
		}

		// the files of another type need no new read
		for (const earlierReadEvidence of evidenceOfEarlierReads) {
			expect(needsSyntaxBaseline(earlierReadEvidence, textPaths)).toBe(false)
		}
	},
)

// a read's evidence whose map also holds a file of a later language, with the syntax fields of the read
function toLaterLanguageEvidence(
	commitSha: string,
	laterLanguageFile: { path: string; language: string },
	syntaxFields: SyntaxFields,
): InspectionReadEvidence {
	const readEvidence = toInspectionReadEvidence(commitSha)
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

		// the syntax fields of baselines whose reads took the file as lines. they are evidence from before the list, with
		// and without the Python marker, evidence staged under an older policy, and a list that lacks this language alone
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
			const lineBasedBaseline = toStoredReadEvidence(
				toLaterLanguageEvidence(LAST_COMMIT_SHA, laterLanguageFile, syntaxFields),
			)
			expect(await compareWithBaseline(readEvidence, lineBasedBaseline)).toBeUndefined()
		}

		// a baseline whose read parsed the language as syntax leaves both unchanged files to the recheck without a model
		const syntaxBaseline = toStoredReadEvidence(
			toLaterLanguageEvidence(LAST_COMMIT_SHA, laterLanguageFile, currentSyntaxFields),
		)
		expect(await compareWithBaseline(readEvidence, syntaxBaseline)).toEqual(
			new Set([laterLanguageFile.path, "src/orders.ts"]),
		)
	},
)

test("only selected components need the first syntax read", () => {
	const readEvidenceBeforeVue = {
		...toInspectionReadEvidence(LAST_COMMIT_SHA),
		syntaxLanguages: listSyntaxLanguagesBefore("vue"),
	}
	expect(needsSyntaxBaseline(readEvidenceBeforeVue, ["Cart.VUE"])).toBe(true)
	expect(needsSyntaxBaseline(readEvidenceBeforeVue, ["Cart.Svelte"])).toBe(true)
	expect(needsSyntaxBaseline(readEvidenceBeforeVue, ["Cart.svelte.ts", "cart.vue.d.ts", "cart.php"])).toBe(false)
})
