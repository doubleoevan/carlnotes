// Rust selection tests: test code by name and by folder, Cargo's build output, the toolchain file and other languages
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { toInspectableFiles } from "./inspectableFiles"
import { isInspectionSupportPath } from "./inspectionFilePriority"

// list the paths that one kind selects from a few entries of one size, or that a selection with no kind selects
function toKindPaths(treePaths: string[], inspectionKind?: (typeof inspectionKinds)[number]): string[] {
	const treeEntries = treePaths.map((path) => ({ path, size: 100 }))
	return toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files.map(({ path }) => path)
}

describe("Rust files", () => {
	// a Cargo package's production code, and its test code by name and by folder
	const productionPaths = ["Cargo.toml", "src/main.rs", "src/commands/test.rs", "src/contests.rs"]
	const testPaths = ["src/store_test.rs", "src/store_tests.rs", "src/store/tests.rs", "tests/api.rs", "benches/load.rs"]

	// a file named test.rs is a module like any other, and a benches folder holds test code only in its Rust files
	test("leaves out Rust test code for the kinds that skip tests", () => {
		const treePaths = [...productionPaths, ...testPaths, "benches/load.ts"]
		for (const inspectionKind of ["performance", "upgrades"] as const) {
			expect(toKindPaths(treePaths, inspectionKind)).toEqual([...productionPaths, "benches/load.ts"])
		}
		expect(toKindPaths(treePaths)).toEqual([...productionPaths, "benches/load.ts"])
	})

	// Security and Quality read test code
	test("keeps Rust test code for the kinds that read tests", () => {
		const treePaths = [...productionPaths, ...testPaths]
		for (const inspectionKind of ["security", "quality"] as const) {
			expect(toKindPaths(treePaths, inspectionKind)).toEqual(treePaths)
		}

		// Security reads a support path for Secrets in code alone, so each Rust test path counts as a support path
		expect(testPaths.every(isInspectionSupportPath)).toBe(true)
		expect(productionPaths.some(isInspectionSupportPath)).toBe(false)
	})

	// build output is left out under target, under a target folder of another name and by the name of generated code
	test("leaves out Cargo's build output, vendored crates, generated code and the lock for every kind", () => {
		const excludedPaths = [
			"Cargo.lock",
			"target/debug/build/api-1a2b/out/bindings.rs",
			"artifacts/release/build/api-1a2b/out/bindings.rs",
			"vendor/kettle/Cargo.toml",
			"vendor/kettle/src/lib.rs",
			"src/proto/orders.pb.rs",
		]
		const keptPaths = ["Cargo.toml", "src/lib.rs", "build.rs"]
		for (const inspectionKind of inspectionKinds) {
			const selectedPaths = toKindPaths([...excludedPaths, ...keptPaths], inspectionKind)
			expect(selectedPaths).toEqual(keptPaths)
		}
	})

	// the toolchain file is ordinary text to the three reading kinds, and Tech Stack reads it as metadata instead
	test("selects a toolchain file as text but not as Tech Stack source", () => {
		const treePaths = ["Cargo.toml", "rust-toolchain.toml", "rust-toolchain"]
		expect(toKindPaths(treePaths, "performance")).toEqual(["Cargo.toml", "rust-toolchain.toml"])
		expect(toKindPaths(treePaths, "upgrades")).toEqual(["Cargo.toml"])
	})

	// the Rust test rule reads .rs paths alone, so a tree with no Rust file keeps the selection of each kind
	test("a tree with no Rust file selects what it selected before the Rust rules", () => {
		const treePaths = [
			"package.json",
			"src/cart.ts",
			"src/cart.test.ts",
			"src/tests.ts",
			"src/store_test.ts",
			"benches/load.ts",
			"benches/run.py",
			"benches/main.go",
			"tests/cart.py",
			"go.mod",
			"cmd/main.go",
			"cmd/main_test.go",
			"pyproject.toml",
			"app/orders.py",
			"app/test_orders.py",
			"AGENTS.md",
			"README.md",
			"docs/guide.md",
		]
		const benchPaths = ["benches/load.ts", "benches/run.py", "benches/main.go"]
		const productionSourcePaths = ["src/cart.ts", "src/tests.ts", ...benchPaths, "go.mod", "cmd/main.go"]
		const pythonSourcePaths = ["pyproject.toml", "app/orders.py"]
		expect(toKindPaths(treePaths, "performance")).toEqual([
			"package.json",
			...productionSourcePaths,
			...pythonSourcePaths,
			"README.md",
		])
		expect(toKindPaths(treePaths, "upgrades")).toEqual(["package.json", ...productionSourcePaths, ...pythonSourcePaths])

		// the kinds that read tests keep every test file, under a benches folder or anywhere else
		const sourceAndTestPaths = [
			"package.json",
			"src/cart.ts",
			"src/cart.test.ts",
			"src/tests.ts",
			"src/store_test.ts",
			...benchPaths,
			"tests/cart.py",
			"go.mod",
			"cmd/main.go",
			"cmd/main_test.go",
			"pyproject.toml",
			"app/orders.py",
			"app/test_orders.py",
		]
		expect(toKindPaths(treePaths, "security")).toEqual(sourceAndTestPaths)
		expect(toKindPaths(treePaths, "quality")).toEqual([...sourceAndTestPaths, "AGENTS.md", "README.md"])
	})
})
