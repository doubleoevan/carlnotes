// the syntax baseline tests: a baseline whose syntax languages lack the language of a selected file plans a full read
// with reason baseline, one complete read restores the comparison, and a selection without the language keeps it
import { afterEach, expect, mock, test } from "bun:test"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { toInspectableFiles } from "./inspectableFiles"
import { LAST_READ_FILES, NEXT_COMMIT_FILES, planAgainstBaseline, toLastRead } from "./inspectionReadPlanTestFixtures"
import { restoreReaderTestSettings } from "./sourceReadTestFixtures"

// put the connection pool, the spies and the reader settings back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreReaderTestSettings()
})

test("only selected Python files require a syntax-capable baseline, even with zero calls", async () => {
	// Force a one-time refresh even when the initializer has no body.
	const lastRead = toLastRead()
	const snapshotFiles = new Map([...NEXT_COMMIT_FILES, ["src/__init__.py", ""] as const])
	const legacyPlan = await planAgainstBaseline({ readEvidence: lastRead, snapshotFiles })
	expect(legacyPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
	expect(legacyPlan.prior).toBeUndefined()
	expect(legacyPlan.isBaselineUnusable).toBe(true)
	// Keep the current map version and resume normal comparison after a complete read.
	const pythonSyntaxPlan = await planAgainstBaseline({
		readEvidence: { ...lastRead, hasPythonSyntax: true },
		snapshotFiles,
	})
	expect(pythonSyntaxPlan.map.version).toBe(2)
	expect(pythonSyntaxPlan.isBaselineUnusable).toBe(false)
	expect(pythonSyntaxPlan.decision.mode).toBe("incremental")
})

// a Rust, a PHP and a C# file with no imports or calls, each with paths of its language that no read selects
const LATER_LANGUAGES = [
	{
		languageName: "Rust",
		laterLanguageFile: ["src/lib.rs", "pub fn fetch_parcel() -> u32 {\n\t1\n}\n"] as const,
		unselectedPaths: ["vendor/parcel-kit/src/lib.rs", "target/debug/build/main.rs"],
	},
	{
		languageName: "PHP",
		laterLanguageFile: ["app/Support/Price.php", "<?php\n\nfinal class Price\n{\n}\n"] as const,
		unselectedPaths: ["vendor/acme/kit/src/Kit.php", "bootstrap/cache/services.php"],
	},
	{
		languageName: "C#",
		laterLanguageFile: ["src/Support/Price.cs", "namespace Acme.Support;\n\npublic class Price\n{\n}\n"] as const,
		unselectedPaths: ["src/Forms/Main.Designer.cs", "src/obj/Debug/net10.0/Clinic.AssemblyInfo.cs"],
	},
]

// the languages that a read parsed as syntax before Python, which a read staged under an older policy lists
const BASE_SYNTAX_LANGUAGES = ["typescript", "tsx", "javascript", "go"]

test.each(LATER_LANGUAGES)(
	"a line-based $languageName baseline plans a full read with reason baseline and any other reason, on map version 2",
	async ({ laterLanguageFile }) => {
		// baselines whose reads took the file as lines. they are evidence from before the list, with and without the Python
		// marker, and evidence staged under an older policy
		const lastRead = toLastRead(new Map([...LAST_READ_FILES, laterLanguageFile]))
		const snapshotFiles = new Map([...NEXT_COMMIT_FILES, laterLanguageFile])
		const lineBasedReads = [
			lastRead,
			{ ...lastRead, hasPythonSyntax: true },
			{ ...lastRead, syntaxLanguages: BASE_SYNTAX_LANGUAGES },
		]

		// expect a full read of the selection with the file against each baseline
		for (const lineBasedRead of lineBasedReads) {
			const lineBasedPlan = await planAgainstBaseline({ readEvidence: lineBasedRead, snapshotFiles })
			expect(lineBasedPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
			expect(lineBasedPlan.prior).toBeUndefined()
			expect(lineBasedPlan.isBaselineUnusable).toBe(true)
			expect(lineBasedPlan.map.version).toBe(2)
		}

		// keep the reason of a baseline that another model read beside the baseline reason
		const otherModelPlan = await planAgainstBaseline({
			readEvidence: { ...lastRead, alias: "earlier-model" },
			snapshotFiles,
		})
		expect(otherModelPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline", "model"] })
	},
)

test("a read staged under an older policy makes the next read of a Python, Rust, PHP or C# selection full with reason baseline", async () => {
	// the last read's evidence as a pass that started under an older policy key staged it
	const lastRead = {
		...toLastRead(),
		policyKey: "performance-policy-before-python",
		syntaxLanguages: BASE_SYNTAX_LANGUAGES,
	}

	// expect a full read of a selection with a file of each language
	const laterLanguageFiles = LATER_LANGUAGES.map(({ laterLanguageFile }) => laterLanguageFile)
	for (const laterLanguageFile of [["src/__init__.py", ""] as const, ...laterLanguageFiles]) {
		const snapshotFiles = new Map([...NEXT_COMMIT_FILES, laterLanguageFile])
		const laterLanguagePlan = await planAgainstBaseline({ readEvidence: lastRead, snapshotFiles })
		expect(laterLanguagePlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		expect(laterLanguagePlan.isBaselineUnusable).toBe(true)
	}

	// a selection of the base languages alone still compares with the same baseline
	const baseLanguagePlan = await planAgainstBaseline({ readEvidence: lastRead })
	expect(baseLanguagePlan.decision.mode).toBe("incremental")
	expect(baseLanguagePlan.isBaselineUnusable).toBe(false)
})

test.each(LATER_LANGUAGES)(
	"one full read restores $languageName eligibility, and a line-based baseline still plans a full read",
	async ({ laterLanguageFile }) => {
		// expect a full read against a line-based baseline
		const lineBasedRead = toLastRead(new Map([...LAST_READ_FILES, laterLanguageFile]))
		const snapshotFiles = new Map([...NEXT_COMMIT_FILES, laterLanguageFile])
		const lineBasedPlan = await planAgainstBaseline({ readEvidence: lineBasedRead, snapshotFiles })
		expect(lineBasedPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })

		// expect an incremental read after a full read whose evidence lists the language
		const completeRead = { ...lineBasedRead, syntaxLanguages: [...SYNTAX_LANGUAGES] }
		const planAfterCompleteRead = await planAgainstBaseline({ readEvidence: completeRead, snapshotFiles })
		expect(planAfterCompleteRead.decision.mode).toBe("incremental")
		expect(planAfterCompleteRead.isBaselineUnusable).toBe(false)
		expect(planAfterCompleteRead.map.version).toBe(2)

		// expect the unchanged file with no calls in both maps and outside the selection
		const [laterLanguagePath] = laterLanguageFile
		expect(completeRead.map.files.map((mapFile) => mapFile.path)).toContain(laterLanguagePath)
		expect(planAfterCompleteRead.decision.paths).not.toContain(laterLanguagePath)
	},
)

test.each(LATER_LANGUAGES)(
	"$languageName under excluded paths alone forces no full read of a line-based baseline",
	async ({ unselectedPaths }) => {
		// list the language in the commit's tree only at paths that no read selects
		const treeEntries = [...NEXT_COMMIT_FILES.keys(), ...unselectedPaths].map((filePath) => ({
			path: filePath,
			size: 1,
		}))
		const selectedFiles = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "performance" }).files
		expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual([...NEXT_COMMIT_FILES.keys()])

		// compare on map version 2 with the baseline from before the list, because the selection holds no file of the
		// language
		const inspectionReadPlan = await planAgainstBaseline({ readEvidence: toLastRead() })
		expect(inspectionReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [] })
		expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
		expect(inspectionReadPlan.map.version).toBe(2)
	},
)

test("a selection whose only PHP is a Blade template keeps its line-based baseline", async () => {
	const templateFile = ["resources/views/orders/index.blade.php", "<ul>{{ $orders }}</ul>\n"] as const
	const inspectionReadPlan = await planAgainstBaseline({
		readEvidence: toLastRead(new Map([...LAST_READ_FILES, templateFile])),
		snapshotFiles: new Map([...NEXT_COMMIT_FILES, templateFile]),
	})
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [] })
	expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
	expect(inspectionReadPlan.map.version).toBe(2)
})

test("a selection whose only .NET source is a page keeps its line-based baseline", async () => {
	const pageFile = ["src/Pages/Index.cshtml", "@page\n<h1>Visits</h1>\n"] as const
	const inspectionReadPlan = await planAgainstBaseline({
		readEvidence: toLastRead(new Map([...LAST_READ_FILES, pageFile])),
		snapshotFiles: new Map([...NEXT_COMMIT_FILES, pageFile]),
	})
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [] })
	expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
	expect(inspectionReadPlan.map.version).toBe(2)
})

test.each(LATER_LANGUAGES)(
	"a $languageName file added to a repository later is a changed file of an incremental read",
	async ({ laterLanguageFile }) => {
		// end the last read under the current policy with no file of the language
		const lastRead = { ...toLastRead(), syntaxLanguages: [...SYNTAX_LANGUAGES] }
		const inspectionReadPlan = await planAgainstBaseline({
			readEvidence: lastRead,
			snapshotFiles: new Map([...NEXT_COMMIT_FILES, laterLanguageFile]),
		})
		expect(inspectionReadPlan.decision.mode).toBe("incremental")
		expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
		expect(inspectionReadPlan.decision.paths).toContain(laterLanguageFile[0])
	},
)
