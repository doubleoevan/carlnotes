import { expect, test } from "bun:test"
import { findPackageManifestPath, findRootManifestPaths } from "./packageManifestPaths"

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
	expect(findRootManifestPaths(["web/src/app.tsx"], treeEntries)).toEqual(["package.json"])
	expect(findRootManifestPaths(["cmd/main.go"], [{ path: "go.mod", size: 10_000_000 }])).toEqual([])
})
