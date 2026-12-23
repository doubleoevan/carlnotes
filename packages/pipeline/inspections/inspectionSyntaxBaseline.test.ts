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

// a Rust file with no imports or calls, and the last read's and the next commit's files with it
const RUST_FILE_PATH = "src/lib.rs"
const RUST_FILE = [RUST_FILE_PATH, "pub fn fetch_parcel() -> u32 {\n\t1\n}\n"] as const
const LAST_READ_FILES_WITH_RUST = new Map([...LAST_READ_FILES, RUST_FILE])
const NEXT_COMMIT_FILES_WITH_RUST = new Map([...NEXT_COMMIT_FILES, RUST_FILE])

// the languages that a read parsed as syntax before Python, which a read staged under an older policy lists
const BASE_SYNTAX_LANGUAGES = ["typescript", "tsx", "javascript", "go"]

test("a line-based Rust baseline plans a full read with reason baseline and any other reason, on map version 2", async () => {
	// baselines whose reads took the Rust file as lines. they are evidence from before the list, with and without the
	// Python marker, and evidence staged under an older policy
	const lastRead = toLastRead(LAST_READ_FILES_WITH_RUST)
	const lineBasedReads = [
		lastRead,
		{ ...lastRead, hasPythonSyntax: true },
		{ ...lastRead, syntaxLanguages: BASE_SYNTAX_LANGUAGES },
	]

	// each baseline plans a full read of the selection with the Rust file
	for (const lineBasedRead of lineBasedReads) {
		const lineBasedPlan = await planAgainstBaseline({
			readEvidence: lineBasedRead,
			snapshotFiles: NEXT_COMMIT_FILES_WITH_RUST,
		})
		expect(lineBasedPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })
		expect(lineBasedPlan.prior).toBeUndefined()
		expect(lineBasedPlan.isBaselineUnusable).toBe(true)
		expect(lineBasedPlan.map.version).toBe(2)
	}

	// a baseline that another model read keeps its own reason beside the baseline reason
	const otherModelPlan = await planAgainstBaseline({
		readEvidence: { ...lastRead, alias: "earlier-model" },
		snapshotFiles: NEXT_COMMIT_FILES_WITH_RUST,
	})
	expect(otherModelPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline", "model"] })
})

test("a read staged under an older policy makes the next read of a Python or Rust selection full with reason baseline", async () => {
	// the last read's evidence as a pass that started under an older policy key staged it
	const lastRead = {
		...toLastRead(),
		policyKey: "performance-policy-before-python",
		syntaxLanguages: BASE_SYNTAX_LANGUAGES,
	}

	// a selection with a Python file and a selection with a Rust file each plan a full read
	for (const laterLanguageFile of [["src/__init__.py", ""], RUST_FILE] as const) {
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

test("one full read restores Rust eligibility, and a line-based baseline still plans a full read", async () => {
	// a line-based baseline plans a full read
	const lineBasedRead = toLastRead(LAST_READ_FILES_WITH_RUST)
	const snapshotFiles = NEXT_COMMIT_FILES_WITH_RUST
	const lineBasedRustPlan = await planAgainstBaseline({ readEvidence: lineBasedRead, snapshotFiles })
	expect(lineBasedRustPlan.decision).toMatchObject({ mode: "full", reasons: ["baseline"] })

	// the evidence of a completed full read lists Rust, so the next read compares with it
	const completeRead = { ...lineBasedRead, syntaxLanguages: [...SYNTAX_LANGUAGES] }
	const planAfterCompleteRead = await planAgainstBaseline({ readEvidence: completeRead, snapshotFiles })
	expect(planAfterCompleteRead.decision.mode).toBe("incremental")
	expect(planAfterCompleteRead.isBaselineUnusable).toBe(false)
	expect(planAfterCompleteRead.map.version).toBe(2)

	// the unchanged Rust file with no calls is in both maps and outside the selection
	expect(completeRead.map.files.map((mapFile) => mapFile.path)).toContain(RUST_FILE_PATH)
	expect(planAfterCompleteRead.decision.paths).not.toContain(RUST_FILE_PATH)
})

test("no selected Rust: Rust under excluded paths alone forces no full read of a line-based baseline", async () => {
	// the commit's tree holds Rust only under a dependency folder and a build output folder
	const excludedRustPaths = ["vendor/parcel-kit/src/lib.rs", "target/debug/build/main.rs"]
	const treeEntries = [...NEXT_COMMIT_FILES.keys(), ...excludedRustPaths].map((filePath) => ({
		path: filePath,
		size: 1,
	}))
	const selectedFiles = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "performance" }).files
	expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual([...NEXT_COMMIT_FILES.keys()])

	// the selection holds no Rust file, so the baseline from before the list still compares on map version 2
	const inspectionReadPlan = await planAgainstBaseline({ readEvidence: toLastRead() })
	expect(inspectionReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [] })
	expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
	expect(inspectionReadPlan.map.version).toBe(2)
})

test("a Rust file added to a repository later is a changed file of an incremental read", async () => {
	// the last read completed under the current policy and held no Rust file
	const lastRead = { ...toLastRead(), syntaxLanguages: [...SYNTAX_LANGUAGES] }
	const inspectionReadPlan = await planAgainstBaseline({
		readEvidence: lastRead,
		snapshotFiles: NEXT_COMMIT_FILES_WITH_RUST,
	})
	expect(inspectionReadPlan.decision.mode).toBe("incremental")
	expect(inspectionReadPlan.isBaselineUnusable).toBe(false)
	expect(inspectionReadPlan.decision.paths).toContain(RUST_FILE_PATH)
})
