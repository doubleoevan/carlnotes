import { expect, test } from "bun:test"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectableFiles } from "./inspectableFiles"
import { findPythonManifestPaths, findRootManifestPaths, pythonManifestPathsByProject } from "./packageManifestPaths"
import { selectPackageMetadata } from "./pinnedPackageChangeRead"

const tests = ["tests/api.py", "test_orders.py", "orders_test.py", "conftest.py"]
const folders = [
	".venv",
	"venv",
	"env",
	"site-packages",
	"__pycache__",
	".tox",
	".nox",
	".mypy_cache",
	".pytest_cache",
	".ruff_cache",
	"build",
	"dist",
	"stock.egg-info",
]
const ignored = folders.flatMap((folder) => [`${folder}/a.py`, `src/${folder}/a.py`])
const entries = (paths: string[]): { path: string; size: number }[] => paths.map((path) => ({ path, size: 10 }))

for (const inspectionKind of ["upgrades", "quality", "security", "performance"] as const) {
	test(`${inspectionKind} applies the shared Python rules to the selected tree`, () => {
		// Preserve genuine source and reject generated and attribute-excluded paths.
		const source = ["environment/contest.py", "src/builder.py", "distances/orders.py"]
		const treeEntries = [
			...entries([...ignored, ...tests, ...source]),
			{ path: "hidden.py", size: 5, linguistExcluded: true },
		]
		const { files } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind })
		const expected = inspectionKind === "security" || inspectionKind === "quality" ? [...source, ...tests] : source
		expect(files.map((file) => file.path).sort()).toEqual(expected.sort())
		// Check the same exclusions on stored package evidence.
		for (const path of ignored) {
			expect(inspectionPathExclusion(path)).toBe("generated")
		}
	})
}

test("nested Python projects keep their own declarations and lock metadata", () => {
	// Resolve multiple root declarations without escaping a nested boundary.
	const roots = ["requirements/base.in", "requirements-dev.txt", "pyproject.toml", "Pipfile"]
	const paths = [...roots, "other/pyproject.toml", "other/lib.py", "src/jobs.py", "tests/requirements.txt", "uv.lock"]
	const treeEntries = entries(paths)
	expect(findRootManifestPaths(["src/jobs.py"], treeEntries)).toEqual(roots)
	expect(findPythonManifestPaths("other/lib.py", pythonManifestPathsByProject(paths))).toEqual(["other/pyproject.toml"])
	expect(
		findRootManifestPaths(["other/lib.py"], [...treeEntries, { path: "other/pyproject.toml", size: 300000 }]),
	).toEqual([])
	// Keep selected requirements even under tests without admitting test code.
	const { files } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind: "upgrades" })
	expect(files.map((file) => file.path).sort()).toEqual(paths.sort())
	const snapshot = new Map(files.map((file) => [file.path, ""]))
	const supplemental = [
		{ path: "other/poetry.lock", size: 500000 },
		{ path: "Pipfile.lock", size: 2000000 },
		{ path: "other/uv.lock", size: 300000, linguistExcluded: true },
	]
	const metadata = selectPackageMetadata([...treeEntries, ...supplemental], snapshot, [])
	expect(metadata.paths).toEqual(["other/poetry.lock"])
	expect(metadata.packageMetadataGaps).toMatchObject([{ filePath: "Pipfile.lock" }])
})

test("supplemental metadata honors unread attributes without inheriting through a hidden project", () => {
	// Restrict inherited declarations and lockfiles to paths allowed by Git attributes.
	const tree = [
		...entries(["requirements.txt", "src/lib.py", "other/main.py"]),
		{ path: "pyproject.toml", size: 100, linguistExcluded: true },
		{ path: "other/pyproject.toml", size: 100, linguistExcluded: true },
		{ path: "Pipfile", size: 100, isAttributeScopeMissing: true },
		{ path: "uv.lock", size: 410000, isAttributeScopeMissing: true },
	]
	expect(findRootManifestPaths(["src/lib.py"], tree)).toEqual(["requirements.txt"])
	expect(findRootManifestPaths(["other/main.py"], tree)).toEqual([])
	const selected = selectPackageMetadata(tree, new Map([["src/lib.py", ""]]), ["requirements.txt"])
	expect(selected.paths).toEqual(["requirements.txt"])
})

test("a picked Python member inherits the root requirements and constraints but no sibling or test-only source", () => {
	const treeEntries = entries([
		"requirements.txt",
		"constraints.txt",
		"app/main.py",
		"other/pyproject.toml",
		"other/cli.py",
		"suite/test_client.py",
	])
	const files = (folder: string): string[] =>
		toInspectableFiles({
			inspectionKind: "upgrades",
			modulePaths: [folder],
			memberPaths: ["app", "suite", "other"],
			treeEntries,
		})
			.files.map((row) => row.path)
			.sort()
	expect(files("app")).toEqual(["app/main.py", "constraints.txt", "requirements.txt"])
	expect(files("other")).toEqual(["other/cli.py", "other/pyproject.toml"])
	expect(files("suite")).toEqual([])
})

test("the remaining allowance also bounds a Python declaration inherited during pinning", () => {
	const tree = [{ path: "src/large.py", size: 345_000_000 }, ...entries(["requirements.txt", "uv.lock"])]
	const selection = selectPackageMetadata(tree, new Map([["src/large.py", ""]]), ["requirements.txt"])
	expect(selection.paths).toEqual([])
	expect(selection.packageMetadataGaps).toMatchObject([{ filePath: "requirements.txt" }])
})
