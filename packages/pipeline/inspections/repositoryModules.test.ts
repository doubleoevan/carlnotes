// repository modules tests: the four workspace manifests, a repository with none, glob members, and one module a file
import { describe, expect, test } from "bun:test"
import { toInspectableFiles } from "./inspectableFiles"
import { detectRepositoryModules } from "./repositoryModules"

// a tree listing of files that are 100 bytes each
function toTreeEntries(paths: string[]): { path: string; size: number }[] {
	return paths.map((path) => ({ path, size: 100 }))
}

describe("package.json", () => {
	// the files of a package.json workspace, a folder outside it, and the root
	const treeEntries = toTreeEntries([
		"package.json",
		"README.md",
		"packages/api/package.json",
		"packages/api/README.md",
		"packages/api/src/orders.ts",
		"packages/web/package.json",
		"packages/web/src/cart.ts",
		"scripts/build.ts",
	])
	const expectedModules = [
		{ path: "packages/api", inspectableBytes: 300 },
		{ path: "packages/web", inspectableBytes: 200 },
		{ path: ".", inspectableBytes: 300 },
	]

	// each folder the workspaces glob matches is a module, and everything outside them, the root files among it, is "."
	test("reads the workspaces list", () => {
		const manifestTexts = new Map([["package.json", JSON.stringify({ workspaces: ["packages/*"] })]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual(expectedModules)
	})

	// the object form holds the list under packages
	test("reads the workspaces object", () => {
		const manifestTexts = new Map([["package.json", JSON.stringify({ workspaces: { packages: ["./packages/*/"] } })]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual(expectedModules)
	})

	// a package.json that does not parse names no members, so its folders group by their top-level folder. the README
	// of packages/api is then below the module's root and left out
	test("reads a package.json that does not parse as one with no workspaces", () => {
		const manifestTexts = new Map([["package.json", "{ not json"]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual([
			{ path: "packages", inspectableBytes: 400 },
			{ path: "scripts", inspectableBytes: 100 },
			{ path: ".", inspectableBytes: 200 },
		])
	})
})

describe("pnpm-workspace.yaml", () => {
	// the files of a pnpm workspace with one package left out
	const treeEntries = toTreeEntries([
		"pnpm-workspace.yaml",
		"apps/web/package.json",
		"apps/web/src/main.tsx",
		"packages/ui/package.json",
		"packages/ui/index.ts",
		"packages/legacy/package.json",
		"packages/legacy/index.ts",
	])
	const expectedModules = [
		{ path: "apps/web", inspectableBytes: 200 },
		{ path: "packages/ui", inspectableBytes: 200 },
		{ path: ".", inspectableBytes: 300 },
	]

	// the packages list in its block forms and its flow form, with comments, quotes, and an exclusion
	test.each([
		[
			"an indented block list",
			"# the workspace\npackages:\n  - 'apps/*' # the apps\n  - \"packages/*\"\n  - '!packages/legacy'\ncatalog:\n  react: ^19\n",
		],
		["a block list at the key's indent", "packages:\n- apps/*\n- packages/*\n- '!packages/legacy'\n"],
		["a flow list", "packages: ['apps/*', \"packages/*\", '!packages/legacy'] # every package\n"],
	])("reads %s", (_listForm, manifestText) => {
		const manifestTexts = new Map([["pnpm-workspace.yaml", manifestText]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual(expectedModules)
	})
})

describe("go.work", () => {
	// the use directives in the single form and the block form, with comments and quotes
	test("reads the use directives", () => {
		const treeEntries = toTreeEntries([
			"go.work",
			"go.mod",
			"main.go",
			"services/orders/go.mod",
			"services/orders/main.go",
			"services/cart/go.mod",
			"services/cart/main.go",
			"tools/go.mod",
			"tools/generate.go",
		])
		const goWorkText =
			'go 1.22\n\n// the services\nuse ./services/orders\nuse (\n\t./services/cart // the cart\n\t"./tools"\n\t.\n)\n'
		const manifestTexts = new Map([["go.work", goWorkText]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual([
			{ path: "services/cart", inspectableBytes: 200 },
			{ path: "services/orders", inspectableBytes: 200 },
			{ path: "tools", inspectableBytes: 200 },
			{ path: ".", inspectableBytes: 200 },
		])
	})
})

describe("Cargo.toml", () => {
	// the members of the [workspace] table, with comments and both quote forms, and no member of a later table
	test("reads the workspace members", () => {
		const treeEntries = toTreeEntries([
			"Cargo.toml",
			"src/main.rs",
			"crates/core/Cargo.toml",
			"crates/core/src/lib.rs",
			"crates/cli/Cargo.toml",
			"crates/cli/src/main.rs",
			"tools/xtask/Cargo.toml",
			"tools/xtask/src/main.rs",
			"examples/demo/Cargo.toml",
			"examples/demo/src/main.rs",
		])
		const cargoText = [
			"[package]",
			'name = "root"',
			"",
			"[workspace]",
			"# the crates",
			"members = [",
			'    "crates/*", # every crate',
			"    'tools/xtask',",
			"]",
			"",
			"[workspace.metadata.docs]",
			'members = ["examples/*"]',
		].join("\n")
		const manifestTexts = new Map([["Cargo.toml", cargoText]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual([
			{ path: "crates/cli", inspectableBytes: 200 },
			{ path: "crates/core", inspectableBytes: 200 },
			{ path: "tools/xtask", inspectableBytes: 200 },
			{ path: ".", inspectableBytes: 400 },
		])
	})
})

describe("no manifest", () => {
	// a repository with none of the four manifests has its top-level folders and its root files as modules
	test("reads the top-level folders and the root files", () => {
		const treeEntries = toTreeEntries(["README.md", "main.py", "src/app.py", "lib/util.py"])
		expect(detectRepositoryModules({ treeEntries, manifestTexts: new Map() })).toEqual([
			{ path: "lib", inspectableBytes: 100 },
			{ path: "src", inspectableBytes: 100 },
			{ path: ".", inspectableBytes: 200 },
		])
	})

	// a module with no inspectable file is left out, because an Inspection of it has nothing to read
	test("leaves out a module with nothing to inspect", () => {
		const treeEntries = toTreeEntries(["main.py", "assets/logo.png", "docs/guide.md"])
		expect(detectRepositoryModules({ treeEntries, manifestTexts: new Map() })).toEqual([
			{ path: ".", inspectableBytes: 100 },
		])
	})
})

describe("glob members", () => {
	// a globstar matches every folder below that holds a package.json, and a folder without one is not a member
	test("matches a globstar against the folders that hold a package.json", () => {
		const treeEntries = toTreeEntries([
			"package.json",
			"libs/ui/package.json",
			"libs/ui/index.ts",
			"libs/ui/docs/intro.ts",
			"libs/ui/button/package.json",
			"libs/ui/button/index.ts",
			"libs/core/package.json",
			"libs/core/index.ts",
		])
		const manifestTexts = new Map([["package.json", JSON.stringify({ workspaces: ["libs/**"] })]])
		expect(detectRepositoryModules({ treeEntries, manifestTexts })).toEqual([
			{ path: "libs/core", inspectableBytes: 200 },
			{ path: "libs/ui", inspectableBytes: 300 },
			{ path: "libs/ui/button", inspectableBytes: 200 },
			{ path: ".", inspectableBytes: 100 },
		])
	})
})

describe("one module a file", () => {
	// a file of a nested member belongs to that member alone, and a file outside every member to "."
	test("counts each inspectable file in exactly one module", () => {
		const treeEntries = [
			{ path: "package.json", size: 10 },
			{ path: "packages/tsconfig.json", size: 20 },
			{ path: "packages/api/package.json", size: 30 },
			{ path: "packages/api/src/orders.ts", size: 40 },
			{ path: "packages/api/plugins/billing/package.json", size: 50 },
			{ path: "packages/api/plugins/billing/index.ts", size: 60 },
			{ path: "scripts/seed.ts", size: 70 },
			{ path: "assets/logo.png", size: 80 },
		]
		const workspaces = ["packages/*", "packages/api/plugins/*"]
		const manifestTexts = new Map([["package.json", JSON.stringify({ workspaces })]])

		// each module holds its own files, and the modules sum to the whole repository's measure
		const repositoryModules = detectRepositoryModules({ treeEntries, manifestTexts })
		expect(repositoryModules).toEqual([
			{ path: "packages/api", inspectableBytes: 70 },
			{ path: "packages/api/plugins/billing", inspectableBytes: 110 },
			{ path: ".", inspectableBytes: 100 },
		])
		const moduleBytes = repositoryModules.reduce(
			(totalBytes, repositoryModule) => totalBytes + repositoryModule.inspectableBytes,
			0,
		)
		expect(moduleBytes).toBe(toInspectableFiles({ treeEntries, modulePaths: null }).inspectableBytes)
	})
})
