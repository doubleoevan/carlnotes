// the scaled snapshot tests: Python projects and Cargo workspaces scale by whole modules, each copy of a workspace
// resolves its own calls, and a tree of neither scales file by file
import { expect, test } from "bun:test"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { measureSnapshotSize, scaleSnapshot } from "./inspectionReaderBenchmark"

// a Python project with an initializer and a module that calls another
const apiSource = "from .db import load\n\ndef index():\n    return load()\n"
const pythonProject = new Map([
	["pyproject.toml", "[project]\nname='items'\n"],
	["items/__init__.py", ""],
	["items/db.py", "def load(): pass\n"],
	["items/api.py", apiSource],
])

test("scale Python projects with complete modules under the archive entry ceiling", () => {
	const scaledSnapshot = scaleSnapshot(pythonProject, 10_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// Require the full byte count and preserve whole Python modules.
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(10_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200000)
	expect(scaledSnapshot.get("copy-0/items/api.py")).toBe(apiSource.repeat(16))
	expect(scaledSnapshot.get("copy-1/items/__init__.py")).toBe("")
	expect(scaledSnapshot.get("copy-1/pyproject.toml")).toBe(pythonProject.get("pyproject.toml"))
})

// the manifests of a crate and of the crate that it depends on by path
const apiManifest = '[package]\nname = "api"\n\n[dependencies]\nstore = { path = "../store" }\n'
const storeManifest = '[package]\nname = "store"\n'

// a Cargo workspace with a path dependency, a facade, a mod.rs, a build script and a second binary
const handlersSource = "pub fn list() -> Vec<String> {\n    store::load()\n}\n"
const parcelsSource = "pub fn load() -> Vec<String> {\n    Vec::new()\n}\n"
const cargoWorkspace = new Map([
	["Cargo.toml", '[workspace]\nmembers = ["crates/*"]\n'],
	["crates/api/Cargo.toml", apiManifest],
	["crates/api/build.rs", "fn main() {}\n"],
	["crates/api/src/bin/sweep.rs", "fn main() {\n    store::load();\n}\n"],
	["crates/api/src/handlers.rs", handlersSource],
	["crates/api/src/main.rs", "mod handlers;\n\nfn main() {\n    handlers::list();\n}\n"],
	["crates/store/Cargo.toml", storeManifest],
	["crates/store/src/lib.rs", "mod queries;\n\npub use queries::load;\n"],
	["crates/store/src/queries/mod.rs", "mod parcels;\n\npub use parcels::load;\n"],
	["crates/store/src/queries/parcels.rs", parcelsSource],
])

test("scale Rust crates with complete modules under the archive entry ceiling", () => {
	const scaledSnapshot = scaleSnapshot(cargoWorkspace, 12_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// Require the full byte count and repeat the body of each module that declares no other module.
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(12_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200000)
	expect(scaledSnapshot.get("copy-0/crates/api/src/handlers.rs")).toBe(handlersSource.repeat(16))
	expect(scaledSnapshot.get("copy-1/crates/store/src/queries/parcels.rs")).toBe(parcelsSource.repeat(16))
	// Keep each manifest, crate root, binary, build script and mod.rs as written.
	const keptPaths = [...cargoWorkspace.keys()].filter((path) => !/(?:handlers|parcels)\.rs$/.test(path))
	expect(keptPaths).toHaveLength(8)
	for (const keptPath of keptPaths) {
		expect(scaledSnapshot.get(`copy-1/${keptPath}`)).toBe(cargoWorkspace.get(keptPath))
	}
	// Keep a file that declares a module in another file as written too, and repeat the module that the file declares.
	const routesSource = "pub(crate) mod parcels;\n\npub fn load() -> Vec<String> {\n    parcels::load()\n}\n"
	const scaledRoutes = scaleSnapshot(
		new Map([
			...cargoWorkspace,
			["crates/store/src/routes.rs", routesSource],
			["crates/store/src/routes/parcels.rs", parcelsSource],
		]),
		12_000_000,
	)
	expect(scaledRoutes.get("copy-0/crates/store/src/routes.rs")).toBe(routesSource)
	expect(scaledRoutes.get("copy-0/crates/store/src/routes/parcels.rs")).toBe(parcelsSource.repeat(16))
})

// list the two paths that may hold each module that a file declares: the module's file and its folder's mod.rs
function toDeclaredModulePaths(files: Map<string, string>, declaringPath: string): string[][] {
	const moduleFolder = declaringPath.slice(0, declaringPath.lastIndexOf("/"))
	const moduleDeclarations = [...(files.get(declaringPath) ?? "").matchAll(/^mod (\w+);$/gm)]
	return moduleDeclarations.map(([, moduleName]) => [
		`${moduleFolder}/${moduleName}.rs`,
		`${moduleFolder}/${moduleName}/mod.rs`,
	])
}

test("each copied crate keeps its manifest and its module tree", () => {
	const scaledSnapshot = scaleSnapshot(cargoWorkspace, 12_000_000)
	const copyCount = scaledSnapshot.size / cargoWorkspace.size
	const declaringPaths = ["crates/api/src/main.rs", "crates/store/src/lib.rs", "crates/store/src/queries/mod.rs"]
	// End the last copy at the end of its workspace even if the target falls inside a crate.
	expect(Number.isInteger(copyCount)).toBeTrue()
	expect(copyCount).toBeGreaterThan(2)
	for (const copyIndex of [0, 1, copyCount - 1]) {
		const copyFolder = `copy-${copyIndex}`
		// Resolve the path dependency and each crate's manifest inside the same copy.
		expect(scaledSnapshot.get(`${copyFolder}/crates/api/Cargo.toml`)).toContain('path = "../store"')
		expect(scaledSnapshot.has(`${copyFolder}/crates/store/Cargo.toml`)).toBeTrue()
		expect(scaledSnapshot.has(`${copyFolder}/Cargo.toml`)).toBeTrue()
		// Find the module that each crate root and mod.rs declares in the same copy, at exactly one of its two paths.
		const declaredModulePaths = declaringPaths.flatMap((declaringPath) =>
			toDeclaredModulePaths(scaledSnapshot, `${copyFolder}/${declaringPath}`),
		)
		expect(declaredModulePaths).toHaveLength(3)
		for (const modulePaths of declaredModulePaths) {
			expect(modulePaths.filter((modulePath) => scaledSnapshot.has(modulePath))).toHaveLength(1)
		}
	}

	// Finish a workspace that a tiny target would cut after its first file.
	expect([...scaleSnapshot(cargoWorkspace, 1).keys()]).toEqual(
		[...cargoWorkspace.keys()].map((path) => `copy-0/${path}`),
	)
	// Finish only the files of a crate if the tree has no workspace above it.
	const mixedTree = new Map([
		["README.md", "tools\n"],
		["tool/Cargo.toml", '[package]\nname = "tool"\n'],
		["web/index.ts", "export const page = 1\n"],
		["tool/src/main.rs", "fn main() {}\n"],
	])
	expect([...scaleSnapshot(mixedTree, 10).keys()]).toEqual([
		"copy-0/README.md",
		"copy-0/tool/Cargo.toml",
		"copy-0/tool/src/main.rs",
	])
	// Leave a last copy that holds no file of a crate as the target cut it.
	expect([...scaleSnapshot(mixedTree, 1).keys()]).toEqual(["copy-0/README.md"])
	// Finish the crate that a path dependency names too, with no workspace manifest above the two crates.
	const siblingCrates = new Map([
		["api/Cargo.toml", apiManifest],
		["api/src/main.rs", "fn main() {\n    store::load();\n}\n"],
		["docs/notes.md", "notes\n"],
		["store/Cargo.toml", storeManifest],
		["store/src/lib.rs", "pub fn load() {}\n"],
	])
	expect([...scaleSnapshot(siblingCrates, 1).keys()]).toEqual([
		"copy-0/api/Cargo.toml",
		"copy-0/api/src/main.rs",
		"copy-0/store/Cargo.toml",
		"copy-0/store/src/lib.rs",
	])
})

// list the calls that the source reader resolved in one file, each as its name and the file that the call resolves to
function toResolvedCalls(
	sourceFiles: { path: string; calls: { name: string; path: string }[] }[],
	filePath: string,
): string[] {
	const sourceFile = sourceFiles.find((file) => file.path === filePath)
	return (sourceFile?.calls ?? []).map((call) => `${call.name} in ${call.path}`)
}

test("each scaled copy resolves its own calls through its facade and its path dependency", async () => {
	// Repeat each module body 16 times. The target ends in the third copy, which is then finished whole.
	const repeatedWorkspace = new Map([
		...cargoWorkspace,
		["crates/api/src/handlers.rs", handlersSource.repeat(16)],
		["crates/store/src/queries/parcels.rs", parcelsSource.repeat(16)],
	])
	const scaledSnapshot = scaleSnapshot(
		repeatedWorkspace,
		measureSnapshotSize(repeatedWorkspace).inspectableBytes * 2 + 1,
	)
	expect(scaledSnapshot.size).toBe(30)
	// Read all three copies in one source reader run.
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()
	const sourceFiles = sourceRead.map.files
	for (const copyFolder of ["copy-0", "copy-1", "copy-2"]) {
		// Resolve each repeated handler's call and the second binary's call to the store crate's facade in the same copy.
		const facadeCall = `load in ${copyFolder}/crates/store/src/lib.rs`
		const handlerCalls = toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/handlers.rs`)
		expect(handlerCalls).toEqual(Array.from({ length: 16 }, () => facadeCall))
		expect(toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/bin/sweep.rs`)).toEqual([facadeCall])
		// Resolve the crate root's call to the module that the crate root declares in the same copy.
		expect(toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/main.rs`)).toEqual([
			`list in ${copyFolder}/crates/api/src/handlers.rs`,
		])
	}
	// Leave no name unresolved in any copy.
	expect(sourceFiles.flatMap((file) => file.unresolved)).toEqual([])
})

test("a scaled read without Rust prepares the same files as before", () => {
	// Digest each path and text in order. Each expected digest was recorded before the benchmark scaled Rust.
	const digestFiles = (files: Map<string, string>): string => {
		const hasher = new Bun.CryptoHasher("sha256")
		for (const [path, text] of files) {
			hasher.update(`${path}\0${text}\0`)
		}
		return hasher.digest("hex")
	}
	// Repeat Python module bodies past the entry ceiling exactly as before.
	const scaledPython = scaleSnapshot(pythonProject, 10_000_000)
	expect(scaledPython.size).toBe(34996)
	expect(digestFiles(scaledPython)).toBe("46271b023a6666c18db9e2e88f63ac5924b2e19ad3abe60dede119b4775493ae")
	// Copy a script tree file by file and stop inside its last copy exactly as before.
	const scriptTree = new Map([
		["package.json", '{"name":"items"}\n'],
		["src/index.ts", 'import { load } from "./db"\n\nexport const items = load()\n'],
		["src/db.ts", "export function load(): string[] {\n\treturn []\n}\n"],
	])
	const scaledScript = scaleSnapshot(scriptTree, 1_000)
	expect(scaledScript.size).toBe(26)
	expect(digestFiles(scaledScript)).toBe("c3d37e8fa7ffe82ccef3f60a1a04aaea27548a828b7cf10781d03cba1275bdc3")
	// Leave a Cargo.toml with no Rust source to the same file by file copies.
	expect([...scaleSnapshot(new Map([...scriptTree, ["Cargo.toml", "[workspace]\n"]]), 1).keys()]).toEqual([
		"copy-0/package.json",
	])
})
