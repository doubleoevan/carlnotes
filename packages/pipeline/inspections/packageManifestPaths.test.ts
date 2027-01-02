import { expect, test } from "bun:test"
import { findPackageManifestPath, findRootManifestPaths, isBuildWrapper } from "./packageManifestPaths"

const treeEntries = ["package.json", "go.mod", "web/package.json", "gateway/go.mod"].map((path) => ({ path, size: 10 }))

test("a source file belongs to the nearest manifest of its own language", () => {
	const manifestPaths = new Set(treeEntries.map(({ path }) => path))
	const owners = [
		"web/src/app.tsx",
		"gateway/api/main.go",
		"web/assets/embed.go",
		"gateway/ui/app.js",
		"main.go",
		"a.py",
	]
	expect(owners.map((filePath) => findPackageManifestPath(filePath, manifestPaths))).toEqual([
		"web/package.json",
		"gateway/go.mod",
		"go.mod",
		"package.json",
		"go.mod",
		undefined,
	])
	expect(findPackageManifestPath("main.go", new Set(["package.json"]))).toBeUndefined()
})

test("a Go module with its own go.mod never inherits the root module", () => {
	expect(findRootManifestPaths(["gateway/api/main.go"], treeEntries)).toEqual([])
	expect(findRootManifestPaths(["cmd/main.go", "scripts/build.py"], treeEntries)).toEqual(["go.mod"])

	// an npm workspace reads the shared settings of the root package.json
	expect(findRootManifestPaths(["web/src/app.tsx"], treeEntries)).toEqual(["package.json", "web/package.json"])
	expect(findRootManifestPaths(["cmd/main.go"], [{ path: "go.mod", size: 10_000_000 }])).toEqual([])
})

test("listing the package.json files above 40,000 deeply nested scripts takes less than two seconds", () => {
	const deepFolder = Array.from({ length: 60 }, (_, folderDepth) => `folder-${folderDepth}`).join("/")
	const scriptPaths = Array.from({ length: 40_000 }, (_, fileIndex) => `${deepFolder}/${fileIndex}/index.ts`)
	const startedAt = performance.now()
	expect(findRootManifestPaths(scriptPaths, treeEntries)).toEqual(["package.json"])
	expect(performance.now() - startedAt).toBeLessThan(2_000)
})

test("a Rust file belongs to the nearest Cargo.toml and reads the manifest of each folder above it", () => {
	// a Cargo workspace in a folder, beside an npm app and a lone crate
	const cargoEntries = [
		"package.json",
		"services/Cargo.toml",
		"services/api/Cargo.toml",
		"services/api/vendor/kettle/Cargo.toml",
		"tools/lint/Cargo.toml",
	].map((path) => ({ path, size: 10 }))
	const manifestPaths = new Set(cargoEntries.map(({ path }) => path))
	const owners = ["services/api/src/main.rs", "services/build.rs", "tools/lint/src/lib.rs", "scripts/run.rs"]
	expect(owners.map((filePath) => findPackageManifestPath(filePath, manifestPaths))).toEqual([
		"services/api/Cargo.toml",
		"services/Cargo.toml",
		"tools/lint/Cargo.toml",
		undefined,
	])

	// a member's file reads its own manifest and the manifest above it, which is its workspace root
	expect(findRootManifestPaths(["services/api/src/main.rs"], cargoEntries)).toEqual([
		"services/api/Cargo.toml",
		"services/Cargo.toml",
	])
	expect(findRootManifestPaths(["tools/lint/src/lib.rs"], cargoEntries)).toEqual(["tools/lint/Cargo.toml"])

	// a Rust file reads no package.json, a script reads no Cargo.toml and a manifest under another folder is never read
	expect(findRootManifestPaths(["scripts/run.rs"], cargoEntries)).toEqual([])
	expect(findRootManifestPaths(["services/web/app.ts"], cargoEntries)).toEqual(["package.json"])

	// a root manifest over the file size limit is left out
	const largeRootEntries = [{ path: "Cargo.toml", size: 10_000_000 }, ...cargoEntries]
	expect(findRootManifestPaths(["services/api/src/main.rs"], largeRootEntries)).toEqual([
		"services/api/Cargo.toml",
		"services/Cargo.toml",
	])
})

test("a build wrapper is the script of either build tool in any folder", () => {
	const filePaths = ["mvnw", "services/orders/gradlew", "mvnw.cmd", "docs/gradlew.md", "scripts/run-gradlew"]
	expect(filePaths.filter(isBuildWrapper)).toEqual(["mvnw", "services/orders/gradlew"])
})
