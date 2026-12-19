// inspectable files tests: each rule by path and size, the README at a module's root, and this repository's measure
import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { selectInspectionFiles, toInspectableFiles } from "./inspectableFiles"
import { readInspectionTree } from "./inspectionFileRules"
import type { RepositoryTreeEntry } from "./repositoryReader"

// the repository root, three folders above this file
const REPOSITORY_ROOT = join(import.meta.dir, "..", "..", "..")

// how many files of the largest inspectable size fill the size limit
const FILLING_FILE_COUNT = INSPECTION_SIZE_LIMIT_BYTES / INSPECTABLE_FILE_SIZE_LIMIT_BYTES

// the workspace members of the module path tests
const MEMBER_PATHS = ["packages/api", "packages/api-client", "packages/web"]

// list the inspectable paths of a few entries of one size, for the whole repository or for picked module paths
function toInspectablePaths(paths: string[], modulePaths: string[] | null = null): string[] {
	const treeEntries = paths.map((path) => ({ path, size: 100 }))
	const inspectableFiles =
		modulePaths === null
			? toInspectableFiles({ treeEntries, modulePaths })
			: toInspectableFiles({ treeEntries, modulePaths, memberPaths: MEMBER_PATHS })
	return inspectableFiles.files.map((treeEntry) => treeEntry.path)
}

describe("module paths", () => {
	// a file outside the picked modules is left out
	test("leaves out a file outside the picked modules", () => {
		const paths = ["packages/api/src/orders.ts", "packages/web/src/cart.ts"]
		expect(toInspectablePaths(paths, ["packages/api"])).toEqual(["packages/api/src/orders.ts"])
	})

	// the module "." holds every file outside the members, at the root or in another folder
	test("reads the root module as everything outside the members", () => {
		const paths = ["index.ts", "src/index.ts", "packages/api/index.ts"]
		expect(toInspectablePaths(paths, ["."])).toEqual(["index.ts", "src/index.ts"])
	})

	// a module path matches whole folder names, never a prefix of one
	test("does not read a sibling folder that starts with the module path", () => {
		const paths = ["packages/api/index.ts", "packages/api-client/index.ts"]
		expect(toInspectablePaths(paths, ["packages/api"])).toEqual(["packages/api/index.ts"])
	})

	// each file belongs to one module, so a file beside the members is in "." and a member's file is in the member
	test("reads a file beside the members in the root module alone", () => {
		const paths = ["packages/tsconfig.json", "packages/api/index.ts", "packages/web/cart.ts"]
		expect(toInspectablePaths(paths, ["."])).toEqual(["packages/tsconfig.json"])
		expect(toInspectablePaths(paths, [".", "packages/web"])).toEqual(["packages/tsconfig.json", "packages/web/cart.ts"])
	})
})

describe("size and extension", () => {
	// a source file over 200,000 bytes is left out, and one at the limit is kept
	test("leaves out a large source file", () => {
		const treeEntries = [
			{ path: "src/large.ts", size: 250_000 },
			{ path: "src/atLimit.ts", size: 200_000 },
		]
		const inspectableFiles = toInspectableFiles({ treeEntries, modulePaths: null })
		expect(inspectableFiles.files).toEqual([{ path: "src/atLimit.ts", size: 200_000 }])
	})

	// a file whose extension is not on the list is left out
	test("leaves out an image and a markdown file", () => {
		const paths = ["src/logo.png", "docs/guide.md", "src/server.go", "config/settings.yaml"]
		expect(toInspectablePaths(paths)).toEqual(["src/server.go", "config/settings.yaml"])
	})

	// a README at the root is kept, and a README in a folder that is not a picked module is left out
	test("keeps a README at the root alone for the whole repository", () => {
		const paths = ["README.md", "packages/api/README.md", "packages/api/src/README.md"]
		expect(toInspectablePaths(paths)).toEqual(["README.md"])
	})

	// a README at a picked module's root is kept
	test("keeps a README at a module's root", () => {
		const paths = ["README.md", "packages/api/README.md", "packages/api/src/README", "packages/api/readme.rst"]
		expect(toInspectablePaths(paths, ["packages/api"])).toEqual(["packages/api/README.md", "packages/api/readme.rst"])
	})
})

describe("dependency, build, lock, minified, and generated files", () => {
	// a source file under a dependency or build folder at any depth is left out
	test("leaves out a vendored dependency and a build folder", () => {
		const paths = [
			"vendor/github.com/lib/pq/conn.go",
			"apps/web/node_modules/react/index.js",
			"apps/web/dist/main.js",
			"crates/core/target/debug/build.rs",
			"src/__pycache__/orders.py",
			"src/orders.py",
		]
		expect(toInspectablePaths(paths)).toEqual(["src/orders.py"])
	})

	// a package manager's lockfile is left out, even with a listed extension
	test("leaves out a lockfile", () => {
		const paths = ["package-lock.json", "pnpm-lock.yaml", "Cargo.lock", "go.sum", "package.json"]
		expect(toInspectablePaths(paths)).toEqual(["package.json"])
	})

	// a minified file is left out
	test("leaves out a minified file", () => {
		expect(toInspectablePaths(["public/vendor.min.js", "public/app.js"])).toEqual(["public/app.js"])
	})

	// a test snapshot is left out by its folder and by its extension
	test("leaves out a test snapshot", () => {
		const paths = ["src/__snapshots__/cart.ts.json", "src/cart.ts.snap", "src/cart.ts"]
		expect(toInspectablePaths(paths)).toEqual(["src/cart.ts"])
	})

	// generated code is left out by its name
	test("leaves out generated code by its name", () => {
		const paths = [
			"src/routeTree.gen.ts",
			"src/orders_pb2.py",
			"api/orders.pb.go",
			"src/client.generated.ts",
			"src/router.ts",
		]
		expect(toInspectablePaths(paths)).toEqual(["src/router.ts"])
	})

	// generated code is left out by a generated folder above it
	test("leaves out a generated folder", () => {
		const paths = ["src/__generated__/schema.ts", "src/generated/client.ts", "src/schema.ts"]
		expect(toInspectablePaths(paths)).toEqual(["src/schema.ts"])
	})

	// a migration tool's json snapshot is left out, and the sql migration beside it is kept
	test("leaves out a migration snapshot and keeps the migration", () => {
		const paths = ["packages/db/migrations/meta/0042_snapshot.json", "packages/db/migrations/0042_orders.sql"]
		expect(toInspectablePaths(paths)).toEqual(["packages/db/migrations/0042_orders.sql"])
	})

	// a first line that says generated reads no differently, because no rule reads content
	test("keeps a file whose first line says it is generated", () => {
		expect(toInspectablePaths(["src/schema.ts"])).toEqual(["src/schema.ts"])
	})
})

describe("test files", () => {
	// a test beside its source is left out
	test("leaves out a test beside its source", () => {
		const paths = ["src/cart.test.ts", "src/cart.spec.js", "src/cart.ts"]
		expect(toInspectablePaths(paths)).toEqual(["src/cart.ts"])
	})

	// a source file under a test folder at any depth is left out
	test("leaves out a tests folder", () => {
		const paths = ["tests/cart.py", "src/test/helpers.go", "src/__tests__/cart.ts", "src/cart.py"]
		expect(toInspectablePaths(paths)).toEqual(["src/cart.py"])
	})
})

describe("measured size", () => {
	// the measure sums the inspectable files alone, and the tree sum counts every blob
	test("sums the inspectable files and every blob in the tree", () => {
		const treeEntries = [
			{ path: "src/orders.ts", size: 200_000 },
			{ path: "src/cart.ts", size: 200_000 },
			{ path: "assets/hero.png", size: 300_000_000 },
		]
		const inspectableFiles = toInspectableFiles({ treeEntries, modulePaths: null })
		expect(inspectableFiles.inspectableBytes).toBe(400_000)
		expect(inspectableFiles.treeBytes).toBe(300_400_000)
	})

	// each entry is read for its path and size alone, so the rules take no file content
	test("reads no field of an entry but its path and its size", () => {
		const treeEntries = ["src/orders.ts", "README.md", "logo.png"].map(toPathAndSizeOnlyTreeEntry)
		expect(toInspectableFiles({ treeEntries, modulePaths: null }).inspectableBytes).toBe(200)
	})

	test("measures 12 to 25 MB for a full Performance selection at HEAD and excludes evals", () => {
		// list every blob at HEAD with its size
		const listTreeResult = Bun.spawnSync(["git", "ls-tree", "-r", "-l", "-z", "HEAD"], { cwd: REPOSITORY_ROOT })
		const treeRecords = listTreeResult.stdout.toString().split("\0").filter(Boolean)
		const treeEntries = treeRecords.flatMap(toBlobTreeEntry)

		// measure the whole Performance selection before any partial read limit applies
		const performanceSelection = toInspectableFiles({
			treeEntries,
			modulePaths: null,
			inspectionKind: "performance",
			measureOnly: true,
		})
		expect(performanceSelection.inspectableBytes).toBeGreaterThanOrEqual(12_000_000)
		expect(performanceSelection.inspectableBytes).toBeLessThanOrEqual(25_000_000)

		// verify the committed evals exist in the tree and stay outside the Performance selection
		expect(treeEntries.some((treeEntry) => treeEntry.path.startsWith("evals/"))).toBe(true)
		expect(performanceSelection.files.some((treeEntry) => treeEntry.path.startsWith("evals/"))).toBe(false)
	})
})

// return a tree entry that throws an error if any field but its path and its size is read
function toPathAndSizeOnlyTreeEntry(path: string): RepositoryTreeEntry {
	const treeEntry = { path, size: 100 }
	return new Proxy(treeEntry, {
		get(target, property) {
			// throw an error on a read of any other field
			if (property !== "path" && property !== "size") {
				throw new Error(`read ${String(property)}`)
			}
			return Reflect.get(target, property)
		},
	})
}

// read one `git ls-tree -l` record as a tree entry, or as nothing if it is not a blob
function toBlobTreeEntry(treeRecord: string): RepositoryTreeEntry[] {
	const [objectFields = "", path = ""] = treeRecord.split("\t")
	const [, objectType, , sizeText] = objectFields.split(/ +/)
	return objectType === "blob" ? [{ path, size: Number(sizeText) }] : []
}

test("Tech Stack excludes evals and test calls while retaining the production manifest", () => {
	const paths = [
		"evals/inspection-findings/repositories/quality-store/tree/package.json",
		"evals/example/fixtures/store/index.ts",
		"apps/store/src/index.test.ts",
		"evals/inspection-findings/inspectionFixtures.ts",
		"apps/store/package.json",
		"tests/Cargo.toml",
		"tests/pyproject.toml",
	]
	const result = toInspectableFiles({
		treeEntries: paths.map((path) => ({ path, size: 10 })),
		modulePaths: null,
		inspectionKind: "upgrades",
	})
	expect(result.files.map((row) => row.path)).toEqual(paths.slice(4))
	expect(result.inspectableBytes).toBe(30)
})

test("a partial selection prioritizes production and continues after a file that cannot fit", () => {
	// reverse a mixed tree to test independence from archive order
	const paths = [
		"README",
		"a.test.ts",
		"fixtures/a.ts",
		"examples/b.ts",
		"docs/x.ts",
		"generated/first.ts",
		"z.ts",
		"package.json",
		"large.ts",
	]
	const tree = paths.map((path) => ({ path, size: path === "large.ts" ? 9 : 2 }))
	const selection = selectInspectionFiles(tree, 7)
	expect(selection.files.map((file) => file.path)).toEqual(["package.json", "z.ts", "a.test.ts"])
	expect(selection.inspectableBytes).toBe(6)
	expect(selection.omittedPaths).toEqual([
		"large.ts",
		"fixtures/a.ts",
		"examples/b.ts",
		"README",
		"docs/x.ts",
		"generated/first.ts",
	])
	expect(selectInspectionFiles(tree.reverse(), 7)).toEqual(selection)
})

for (const inspectionKind of inspectionKinds) {
	test(`${inspectionKind} selects the same production files in either tree order up to the exact byte limit`, () => {
		// include supporting code in earlier paths and let the kind-specific eligibility rules apply.
		const source = Array.from(
			{ length: FILLING_FILE_COUNT + 1 },
			(_, index) => `src/${String(index).padStart(5, "0")}.ts`,
		)
		const treeEntries = [
			"package.json",
			"AGENTS.md",
			"a.test.ts",
			"docs/a.ts",
			"examples/a.ts",
			"fixtures/a.ts",
			"generated/a.ts",
			...source,
		].map((path) => ({ path, size: INSPECTABLE_FILE_SIZE_LIMIT_BYTES }))
		const options = { inspectionKind, treeEntries, modulePaths: null }
		const chosen = toInspectableFiles(options)
		const paths = chosen.files.map((file) => file.path)
		expect(chosen.inspectableBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES)
		expect(chosen.files.reduce((sum, file) => sum + file.size, 0)).toBe(chosen.inspectableBytes)
		expect(toInspectableFiles({ ...options, treeEntries: [...treeEntries].reverse() })).toEqual(chosen)

		// keep eligible manifests and guides ahead of all source, and production ahead of support.
		if (inspectionKind === "quality") {
			expect(paths[0]).toBe("AGENTS.md")
		}
		expect(paths).toContain("src/00000.ts")
		expect(paths.filter((path) => path.startsWith("src/"))).toEqual(
			source.slice(0, paths.filter((path) => path.startsWith("src/")).length),
		)
		expect(chosen.omittedPaths).toContain(source.at(-1) ?? "")
		expect(paths).not.toContain("fixtures/a.ts")
		expect(paths).not.toContain("a.test.ts")
	})
}

test("a selected Tech Stack source folder budgets its root manifest once before filling the remaining space", () => {
	// the manifest takes the place of one source file
	const size = INSPECTABLE_FILE_SIZE_LIMIT_BYTES
	const source = Array.from({ length: FILLING_FILE_COUNT }, (_, i) => ({ path: `src/${i}.ts`, size }))
	const treeEntries = [...source, { path: "package.json", size }, { path: "other/app.ts", size: 1 }]
	const selected = toInspectableFiles({
		inspectionKind: "upgrades",
		modulePaths: ["src"],
		memberPaths: [],
		treeEntries,
	})
	expect(selected.inspectableBytes).toBe(INSPECTION_SIZE_LIMIT_BYTES)
	expect(selected.files[0]?.path).toBe("package.json")
	expect(selected.files.filter(({ path }) => path.startsWith("src/"))).toHaveLength(FILLING_FILE_COUNT - 1)
	expect(selected.omittedPaths).toHaveLength(1)
})

test("apply shared skips and nested Linguist resets before measuring any kind", async () => {
	// Keep quoted production sources after applying both attribute files.
	const rules = new Map([
		[".gitattributes", "*.ts linguist-generated\nexternal.js linguist-vendored\nguide.js linguist-documentation"],
		[
			"src/.gitattributes",
			'app.ts -linguist-generated\n"production code.ts" -linguist-generated\n"caf\\303\\251.ts" -linguist-generated\n"a\\pp.ts" linguist-generated',
		],
	])
	const paths = [
		...rules.keys(),
		"src/app.ts",
		"src/production code.ts",
		"src/café.ts",
		"src/other.ts",
		"lib/external.js",
		"guide.js",
		"openspec/app.js",
		"benchmarks/app.js",
		"demos/main.js",
		".codex/tree/app.js",
		"docs/intro.md",
		"vendor/main.js",
		"data.tsv",
	]
	const treeEntries = await readInspectionTree(
		{
			listTree: async () => paths.map((path) => ({ path, size: 75 })),
			readFiles: async (_, __, requested) => {
				expect(requested).toEqual([...rules.keys()])
				return rules
			},
		},
		{ githubOwner: "test", githubName: "fixture" },
		"sha",
	)
	// Count the admitted files and each exclusion once.
	for (const inspectionKind of inspectionKinds) {
		const selected = toInspectableFiles({ inspectionKind, treeEntries, modulePaths: null })
		expect(selected.files.map((file) => file.path)).toEqual(["src/app.ts", "src/production code.ts", "src/café.ts"])
		expect(selected.inspectableBytes).toBe(225)
		expect(selected.skipCounts).toEqual({
			attributes: 3,
			specs: 1,
			evals: 1,
			examples: 1,
			editor: 1,
			docs: 1,
			generated: 1,
			data: 1,
		})
	}
})
test("report excessive attribute scopes and keep unaffected files", async () => {
	let requests = 0
	const reader = {
		listTree: async () => [
			...Array.from({ length: 65 }, (_, index) => ({ path: `workspace${index}/.gitattributes`, size: 10 })),
			{ path: "workspace0/generated.ts", size: 45 },
			{ path: "src/index.ts", size: 100 },
		],
		readFiles: async () => {
			requests++
			return new Map<string, string>()
		},
	}
	// Keep unexplored paths out of the inspected byte total.
	const treeEntries = await readInspectionTree(reader, { githubOwner: "fixture", githubName: "attributes" }, "abc")
	const selection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(selection.inspectableBytes).toBe(100)
	expect(selection.omittedPaths).toContain("workspace0/generated.ts")
	expect(requests).toBe(0)
})

test("keep verified sibling folders when another folder's Git attributes are missing", async () => {
	const reader = {
		listTree: async () =>
			["a/.gitattributes", "b/.gitattributes", "a/main.ts", "a/min.ts", "b/main.ts"].map((path) => ({
				path,
				size: 10,
			})),
		readFiles: async () => new Map([["a/.gitattributes", "min.ts linguist-generated"]]),
	}
	const treeEntries = await readInspectionTree(reader, { githubOwner: "fixture", githubName: "attributes" }, "abc")
	const selection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(selection.files.map((file) => file.path)).toEqual(["a/main.ts"])
	expect(selection.omittedPaths).toContain("b/main.ts")
})
