import { expect, spyOn, test } from "bun:test"
import { dependency, files, source } from "./packageChangeTestFixtures"
import { supportsPackageRelease } from "./packageReleaseSupport"
import { readTestDependencies } from "./sourceReadTestFixtures"

test("npm, pnpm, Yarn and Bun pin the importing workspace without counting shadowed calls", () => {
	const locks = [
		[
			"package-lock.json",
			JSON.stringify({
				packages: {
					"node_modules/pages": { version: "1.0.0", resolved: "https://registry.npmjs.org/pages/-/pages-1.0.0.tgz" },
				},
			}),
		],
		[
			"pnpm-lock.yaml",
			"importers:\n  .:\n    specifiers:\n      pages: 1.1.0\n    dependencies:\n      pages: 1.0.0\n",
		],
		["pnpm-lock.yaml", "importers:\n  .:\n    dependencies:\n      pages:\n        version: 1.0.0\n"],
		["yarn.lock", 'pages@^1.0.0:\n  version "1.0.0"\n'],
		["bun.lock", JSON.stringify({ packages: { pages: ["pages@1.0.0"] } })],
	] as const
	for (const [path, lock] of locks) {
		const [found] = readTestDependencies(new Map(files).set(path, lock)).dependencies
		expect(found?.packageCallSites).toEqual(dependency.packageCallSites)
		expect(found?.installedPackageVersion).toBe("1.0.0")
	}
	expect(readTestDependencies(files).dependencies).toEqual([])
})

test("a public mirror must identify the exact archive across all four workspace locks", () => {
	// A private repository can establish public origin even before any metadata is cached.
	const archive = "https://registry.yarnpkg.com/pages/-/pages-1.0.0.tgz"
	for (const url of [archive, archive.replace("pages-1", "pages-2"), archive.replace("yarnpkg.com", "npmjs.org")]) {
		const locks = [
			[
				"package-lock.json",
				JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0", resolved: url } } }),
			],
			["yarn.lock", 'pages@^1.0.0:\n  version "1.0.0"\n  resolved "'.concat(url, "#", "a".repeat(40), '"\n')],
			[
				"pnpm-lock.yaml",
				JSON.stringify({
					importers: { ".": { dependencies: { pages: { version: "1.0.0" } } } },
					packages: { "pages@1.0.0": { resolution: { tarball: url } } },
				}),
			],
			["bun.lock", JSON.stringify({ packages: { pages: ["pages@1.0.0", url] } })],
		] as const
		for (const [path, contents] of locks) {
			const read = readTestDependencies(new Map(files).set(path, contents))
			expect(read.dependencies[0]?.hasPublicPackageArchive).toBe(url === archive)
		}
	}
})

test("two workspaces resolve their own versions, ignore local links and exclude an unrelated import", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=20" } })],
		["apps/web/package.json", JSON.stringify({ dependencies: { pages: "^1.0.0", local: "workspace:*" } })],
		["apps/web/index.ts", 'import {page as show} from "pages"\nshow()'],
		["apps/worker/package.json", JSON.stringify({ devDependencies: { pages: "^2.0.0" } })],
		["apps/worker/index.ts", 'import {page} from "other"\npage()'],
		[
			"package-lock.json",
			JSON.stringify({
				packages: {
					"node_modules/pages": { version: "1.0.0" },
					"apps/worker/node_modules/pages": { version: "2.1.0" },
				},
			}),
		],
	])
	expect(
		readTestDependencies(project).dependencies.map((item) => [
			item.workspace,
			item.installedPackageVersion,
			item.packageCallSites.length,
		]),
	).toEqual([
		["apps/web", "1.0.0", 1],
		["apps/worker", "2.1.0", 0],
	])
})

test("an unresolved range or conflicting runtime marks a mixed workspace read incomplete", () => {
	// Keep the pinned dependency while flagging its unresolved neighbor.
	const project = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0", other: "^2" } }),
	)
	const read = readTestDependencies(project)
	expect(read.incomplete).toBe(true)
	expect(read.dependencies.map((item) => item.packageName)).toEqual(["pages"])
	// No candidate may depend on an impossible runtime combination.
	project.set("package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }))
	expect(readTestDependencies(project).incomplete).toBe(false)
	project.set(".nvmrc", "18.0.0")
	expect(readTestDependencies(project).incomplete).toBe(true)
})

test("a shared lock is read once across workspaces and declarations", () => {
	// Repeated selectors share the same Yarn resolution.
	const project = new Map([["yarn.lock", 'pages@^1, pages@^1.0:\n  version "1.2.0"\nother@^2:\n  version "2.1.0"\n']])
	for (const workspace of ["app", "worker"]) {
		project.set(`${workspace}/package.json`, JSON.stringify({ dependencies: { pages: "^1", other: "^2" } }))
	}
	// watch lockfile reads across workspaces
	const get = spyOn(project, "get")
	try {
		const read = readTestDependencies(project)
		// verify the installed versions and a single yarn lockfile read
		expect(read.dependencies.map((item) => item.installedPackageVersion)).toEqual(["1.2.0", "2.1.0", "1.2.0", "2.1.0"])
		expect(get.mock.calls.filter(([path]) => path === "yarn.lock")).toHaveLength(1)
	} finally {
		get.mockRestore()
	}
})

test("a malformed nested manifest never attributes its calls to the parent package", () => {
	// Keep the valid root call and mark only the unread workspace incomplete.
	const project = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }),
	)
	project.set("nested/package.json", "{broken")
	project.set("nested/source.ts", 'import {page} from "pages"\npage()')
	const read = readTestDependencies(project)
	expect(read.incomplete).toBe(true)
	expect(read.dependencies[0]?.packageCallSites).toEqual(dependency.packageCallSites)
})

test("Bun workspace overrides follow the package name and a disjoint Node range cannot prove the minimum", () => {
	// The workspace path and package name intentionally differ.
	const project = new Map([
		[
			"apps/web/package.json",
			JSON.stringify({ name: "storefront", engines: { node: ">=22 || ^16" }, dependencies: { pages: "^1.0.0" } }),
		],
		["bun.lock", JSON.stringify({ packages: { pages: ["pages@1.0.0"], "storefront/pages": ["pages@1.1.0"] } })],
	])
	const read = readTestDependencies(project)
	expect(read.dependencies[0]).toMatchObject({ installedPackageVersion: "1.1.0", node: null })
	expect(read.incomplete).toBe(true)
})

test("a local npm link overrides even an exact declaration and Yarn prereleases stay unresolved", () => {
	// Neither package has the stable registry version the manifest alone would suggest.
	const local = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } }))
	local.set(
		"package-lock.json",
		JSON.stringify({ packages: { "node_modules/pages": { link: true, resolved: "packages/pages" } } }),
	)
	expect(readTestDependencies(local)).toEqual({ dependencies: [], incomplete: false, packageCoverageGaps: [] })
	const yarn = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "^1.2.0-rc.1" } }))
	yarn.set("yarn.lock", 'pages@^1.2.0-rc.1:\n  version "1.2.0-rc.1"\n')
	expect(readTestDependencies(yarn)).toMatchObject({
		dependencies: [],
		incomplete: true,
		packageCoverageGaps: [{ packageName: "pages", filePath: "package.json" }],
	})
})

test("the workspace Bun pin wins over a root Node engine and static imports are hoisted", () => {
	// The alias refers to the import even though the declaration appears later.
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" } })],
		["app/.bun-version", "1.3.0"],
		["app/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["app/index.ts", 'const show = list; import {page as list} from "pages"; show()'],
	])
	const [found] = readTestDependencies(project).dependencies
	expect(found).toMatchObject({ node: null, bun: "1.3.0" })
	expect(found?.packageCallSites[0]).toMatchObject({ symbolName: "show", api: "page" })
})

test("the nearest npm ancestor wins and optional declarations override ordinary npm versions", () => {
	// An intermediate package shadows the root install.
	const project = new Map([
		[
			"apps/web/package.json",
			JSON.stringify({
				engines: { node: ">=22" },
				dependencies: { pages: "^1" },
				optionalDependencies: { pages: "^2" },
			}),
		],
		[
			"package-lock.json",
			JSON.stringify({
				packages: { "apps/node_modules/pages": { version: "2.1.0" }, "node_modules/pages": { version: "1.2.0" } },
			}),
		],
	])
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("2.1.0")
})

test("a pnpm workspace link cannot fall back to the exact manifest version", () => {
	// The importer's local link overrides the apparent registry pin.
	const project = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } }))
	project.set("pnpm-lock.yaml", "importers:\n  .:\n    dependencies:\n      pages:\n        version: link:../pages\n")
	expect(readTestDependencies(project)).toEqual({ dependencies: [], incomplete: false, packageCoverageGaps: [] })
})

test("a pnpm project can follow another YAML document", () => {
	// The first document holds lock settings, while the project pins the declaration.
	const project = new Map(files).set(
		"pnpm-lock.yaml",
		"lockfileVersion: 9\n---\nimporters:\n  .:\n    dependencies:\n      pages:\n        version: 1.1.0\n",
	)
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.1.0")
})

test("registry tags require a lock pin and a Node prerelease cannot establish stable support", () => {
	// A tag itself carries no compatibility evidence.
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "latest" }, engines: { node: ">=22" } })],
	])
	expect(readTestDependencies(project).incomplete).toBe(true)
	project.set("package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.2.0" } } }))
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.set(".nvmrc", "v22.0.0-rc.1")
	expect(readTestDependencies(project).dependencies[0]?.node).toBeNull()
})

test("a Bun workspace link overrides an exact registry declaration", () => {
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["bun.lock", JSON.stringify({ packages: { pages: ["pages@workspace:packages/pages"] } })],
	])
	expect(readTestDependencies(project).dependencies).toEqual([])
})

test("a workspace lock overrides the shared version and shrinkwrap takes precedence within the workspace", () => {
	// The child lock is rooted at the child, even with another version in the repository root.
	const npmLock = (packageVersion: string): string =>
		JSON.stringify({ packages: { "node_modules/pages": { version: packageVersion } } })
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" } })],
		["package-lock.json", npmLock("1.0.0")],
		["web/package.json", JSON.stringify({ dependencies: { pages: "^1" } })],
		["web/package-lock.json", npmLock("1.1.0")],
	])
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.1.0")
	project.set("web/npm-shrinkwrap.json", npmLock("1.2.0"))
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.delete("web/package-lock.json")
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")

	// A v-prefixed exact declaration still has to agree with the lock.
	project.set("web/package.json", JSON.stringify({ dependencies: { pages: "v1.0.0" } }))
	expect(readTestDependencies(project)).toMatchObject({
		dependencies: [],
		incomplete: true,
		packageCoverageGaps: [{ packageName: "pages", filePath: "web/package.json" }],
	})
	project.delete("web/npm-shrinkwrap.json")
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.0.0")
})

test("Yarn workspace links never become registry pins", () => {
	for (const packageVersion of ["1.0.0", "0.0.0-use.local"]) {
		const project = new Map([
			["package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
			[
				"yarn.lock",
				`"pages@npm:1.0.0":\n  version: ${packageVersion}\n  resolution: "pages@workspace:packages/pages"\n`,
			],
		])
		expect(readTestDependencies(project).dependencies).toEqual([])
	}
})

test("an optional peer installed above a workspace must support the proposed release", () => {
	const project = new Map([
		["package.json", JSON.stringify({ workspaces: ["apps/*"], engines: { node: ">=20" } })],
		["apps/web/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["apps/web/src/export.ts", 'import {page} from "pages"; page()'],
		[
			"package-lock.json",
			JSON.stringify({
				packages: { "node_modules/react": { version: "18.0.0" }, "node_modules/pages": { version: "1.0.0" } },
			}),
		],
	])
	const [found] = readTestDependencies(project).dependencies
	if (!found) {
		throw new Error("Expected a workspace dependency")
	}
	expect(
		supportsPackageRelease(
			found,
			{
				...source,
				packageMetadataByVersion: {
					"1.2.0": { peerDependencies: { react: "^19" }, peerDependenciesMeta: { react: { optional: true } } },
				},
			},
			"1.2.0",
		),
	).toBe(false)
})

test("npm v1 pins and computed calls retain only verified sites and block a blanket replacement", () => {
	const project = new Map(files)
	project.set(
		"package-lock.json",
		JSON.stringify({ lockfileVersion: 1, dependencies: { pages: { version: "1.1.0" } } }),
	)
	project.set("src/export.ts", 'import * as pages from "pages"; pages.page(); pages[method]()')
	const [found] = readTestDependencies(project).dependencies
	expect(found?.installedPackageVersion).toBe("1.1.0")
	expect(found?.packageCallSites.map((site) => site.api)).toEqual(["page"])
	expect(found?.isPackageCallCoverageIncomplete).toBe(true)
	// An exact declaration remains readable even when the lock does not.
	project.set("package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.1.0" } }))
	project.set("package-lock.json", "{")
	expect(readTestDependencies(project).incomplete).toBe(true)
})

test("Yarn resolves an inherited peer by its root selector and distinguishes missing pins from absent peers", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { react: "^18" } })],
		["web/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["yarn.lock", 'react@^18:\n  version "18.2.0"\n'],
	])
	const readPeer = (): import("./packageDependencies").PackageDependency["readInstalledPeer"] =>
		readTestDependencies(project).dependencies.find((item) => item.workspace === "web")?.readInstalledPeer
	expect(readPeer()?.("react")).toBe("18.2.0")
	expect(readPeer()?.("absent")).toBeUndefined()
	project.set("yarn.lock", 'react@^19:\n  version "19.0.0"\n')
	expect(readPeer()?.("react")).toBeNull()
})

test("a dedicated pnpm lock reads root pins and local links", () => {
	const project = new Map(files)
	project.set("pnpm-lock.yaml", "lockfileVersion: '6.0'\ndependencies:\n  pages:\n    version: 1.2.0")
	expect(readTestDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.set("package.json", JSON.stringify({ dependencies: { pages: "1.2.0" } }))
	project.set("pnpm-lock.yaml", "dependencies:\n  pages: link:../pages")
	expect(readTestDependencies(project)).toEqual({ dependencies: [], incomplete: false, packageCoverageGaps: [] })
})

test("pnpm checks a root peer when the child importer has no pin of its own", () => {
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { react: "^18" } })],
		["web/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		[
			"pnpm-lock.yaml",
			"importers:\n  .:\n    dependencies:\n      react: 18.2.0\n  web:\n    dependencies:\n      pages: 1.0.0",
		],
	])
	// resolve an installed peer
	const readPeer = (): string | null | undefined =>
		readTestDependencies(project)
			.dependencies.find((item) => item.workspace === "web")
			?.readInstalledPeer?.("react")
	// compare the result across lockfile updates
	expect(readPeer()).toBe("18.2.0")
	project.set("pnpm-lock.yaml", "importers:\n  web:\n    dependencies:\n      pages: 1.0.0")
	expect(readPeer()).toBeNull()
	project.set("pnpm-lock.yaml", `${project.get("pnpm-lock.yaml")}\n      react: 19.0.0`)
	expect(readPeer()).toBe("19.0.0")
})

test("a Bun pin must satisfy root and workspace engines", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { bun: ">=1.3.0" } })],
		["web/package.json", JSON.stringify({ engines: { bun: ">=1.4.0" }, dependencies: { pages: "1.0.0" } })],
		[".bun-version", "1.3.0"],
	])
	expect(readTestDependencies(project).incomplete).toBe(true)
	expect(readTestDependencies(project).dependencies[0]?.bun).toBeUndefined()
	project.set(".bun-version", "1.4.0")
	expect(readTestDependencies(project).dependencies[0]?.bun).toBe("1.4.0")
})

test("a malformed shrinkwrap does not make the unused npm lockfile unreadable", () => {
	// npm gives shrinkwrap priority even when a second lockfile is present.
	const files = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "^1" } })],
		["npm-shrinkwrap.json", "{"],
		["package-lock.json", JSON.stringify({ packages: {} })],
	])
	const { packageCoverageGaps } = readTestDependencies(files)
	expect(
		packageCoverageGaps
			.filter((gap) => gap.packageCoverageReason === "Couldn’t parse the lockfile.")
			.map((gap) => gap.filePath),
	).toEqual(["npm-shrinkwrap.json"])
})
