import { expect, spyOn, test } from "bun:test"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { dependency, files, source } from "./packageChangeTestFixtures"
import { readDependencies } from "./packageDependencies"
import { supportsRelease } from "./packageReleaseEvidence"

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
		const [found] = readDependencies(new Map(files).set(path, lock)).dependencies
		expect(found?.packageCallSites).toEqual(dependency.packageCallSites)
		expect(found?.installedPackageVersion).toBe("1.0.0")
	}
	expect(readDependencies(files).dependencies).toEqual([])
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
			const read = readDependencies(new Map(files).set(path, contents))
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
		readDependencies(project).dependencies.map((item) => [
			item.workspace,
			item.installedPackageVersion,
			item.packageCallSites.length,
		]),
	).toEqual([
		["apps/web", "1.0.0", 1],
		["apps/worker", "2.1.0", 0],
	])
})

test("the resolved binding survives aliases and literal CommonJS imports but never follows a local shadow", () => {
	// the same spelling in a block, catch, destructuring or computed member cannot identify the imported API
	const project = new Map(files).set(
		"package-lock.json",
		JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } }),
	)
	project.set(
		"src/export.ts",
		[
			'import {page as list, type Type} from "pages"',
			"const show = list",
			"show()",
			"{ const show = () => 1; show() }",
			"function other({ list }) { list() }",
			"try {} catch (list) { list() }",
			'const {page: view} = require("pages")',
			"view()",
			'const pages = require("pages")',
			"pages.page?.()",
			"pages[page]()",
			'function local(require) { const wrong = require("pages"); wrong.page() }',
			"Type()",
		].join("\n"),
	)
	expect(readDependencies(project).dependencies[0]?.packageCallSites.map((s) => [s.symbolName, s.api, s.line])).toEqual(
		[
			["show", "page", 3],
			["view", "page", 8],
			["pages", "page", 10],
		],
	)
})

test("an unresolved range or conflicting runtime marks a mixed workspace read incomplete", () => {
	// Keep the pinned dependency while flagging its unresolved neighbor.
	const project = new Map(files).set(
		"package.json",
		JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0", other: "^2" } }),
	)
	const read = readDependencies(project)
	expect(read.incomplete).toBe(true)
	expect(read.dependencies.map((item) => item.packageName)).toEqual(["pages"])
	// No candidate may depend on an impossible runtime combination.
	project.set("package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0" } }))
	expect(readDependencies(project).incomplete).toBe(false)
	project.set(".nvmrc", "18.0.0")
	expect(readDependencies(project).incomplete).toBe(true)
})

test("a shared lock is read once across workspaces and declarations", () => {
	// Repeated selectors share the same Yarn resolution.
	const project = new Map([["yarn.lock", 'pages@^1, pages@^1.0:\n  version "1.2.0"\nother@^2:\n  version "2.1.0"\n']])
	for (const workspace of ["app", "worker"]) {
		project.set(`${workspace}/package.json`, JSON.stringify({ dependencies: { pages: "^1", other: "^2" } }))
	}
	const get = spyOn(project, "get")
	try {
		const read = readDependencies(project)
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
	const read = readDependencies(project)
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
	const read = readDependencies(project)
	expect(read.dependencies[0]).toMatchObject({ installedPackageVersion: "1.1.0", node: null })
	expect(read.incomplete).toBe(true)
})

test("one failed parse prevents a workspace-wide replacement without dropping verified calls", () => {
	// The unread file may rely on options a built-in cannot replace.
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
		["first.ts", 'import fetch from "node-fetch"\nfetch(url)'],
		["other.ts", "const x = {"],
	])
	const read = readDependencies(project)
	const found = read.dependencies[0]
	expect(read.incomplete).toBe(true)
	expect(found?.packageCallSites).toHaveLength(1)
	if (!found) {
		throw new Error("Missing dependency")
	}
	expect(packageChangeCandidates(found, source).some((row) => row.packageChangeKinds.includes("Replacements"))).toBe(
		false,
	)
})

test("bare and scoped subpaths resolve the declared package and preserve export evidence", () => {
	// A renamed default import still refers to the package's subpath.
	const read = readDependencies(
		new Map([
			[
				"package.json",
				JSON.stringify({ engines: { node: ">=20" }, dependencies: { lodash: "1.0.0", "@org/lib": "1.0.0" } }),
			],
			["app.ts", 'import wait from "lodash/debounce"\nimport {page as next} from "@org/lib/client"\nwait()\nnext()'],
		]),
	)
	expect(read.dependencies[0]?.packageCallSites[0]).toMatchObject({
		api: "debounce",
		subpath: "debounce",
		symbolName: "wait",
	})
	expect(read.dependencies[1]?.packageCallSites[0]).toMatchObject({
		api: "page",
		subpath: "client",
		symbolName: "next",
	})
})

test("a local npm link overrides even an exact declaration and Yarn prereleases stay unresolved", () => {
	// Neither package has the stable registry version the manifest alone would suggest.
	const local = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } }))
	local.set(
		"package-lock.json",
		JSON.stringify({ packages: { "node_modules/pages": { link: true, resolved: "packages/pages" } } }),
	)
	expect(readDependencies(local)).toEqual({ dependencies: [], incomplete: false })
	const yarn = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "^1.2.0-rc.1" } }))
	yarn.set("yarn.lock", 'pages@^1.2.0-rc.1:\n  version "1.2.0-rc.1"\n')
	expect(readDependencies(yarn)).toEqual({ dependencies: [], incomplete: true })
})

test("the workspace Bun pin wins over a root Node engine and static imports are hoisted", () => {
	// The alias refers to the import even though the declaration appears later.
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" } })],
		["app/.bun-version", "1.3.0"],
		["app/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["app/index.ts", 'const show = list; import {page as list} from "pages"; show()'],
	])
	const [found] = readDependencies(project).dependencies
	expect(found).toMatchObject({ node: null, bun: "1.3.0" })
	expect(found?.packageCallSites[0]).toMatchObject({ symbolName: "show", api: "page" })
})

test("a fetch response must stay within the standard API", () => {
	// Returning the raw response could expose library extensions to the caller.
	for (const [expression, expected] of [
		["response.text()", true],
		["response.buffer()", false],
		["response", false],
	] as const) {
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
			[
				"read.ts",
				'import get from "node-fetch"\nasync function read(url:string){const response = await get(url); return ' +
					expression +
					"}",
			],
		])
		const [found] = readDependencies(project).dependencies
		expect(found?.packageCallSites).toHaveLength(1)
		expect(!!found?.packageCallSites[0]?.simpleFetch).toBe(expected)
	}
})

test("an untracked library load or escaping reference prevents a built-in replacement across source files", () => {
	// The known call stays available for other release evidence.
	for (const use of [
		'require("node-fetch")(url, {agent})',
		'import request from "node-fetch"\npassToClient(request)',
		'const library = await import("node-fetch")',
		"const library = await import(`node-fetch`)",
		"const library = require(`node-fetch`)",
	]) {
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
			["read.ts", 'import get from "node-fetch"\nget(url)'],
			["other.ts", use],
		])
		const [found] = readDependencies(project).dependencies
		expect(found?.packageCallSites).toHaveLength(1)
		expect(found?.isPackageCallCoverageIncomplete).toBe(true)
		if (found) {
			expect(packageChangeCandidates(found, source)).toEqual([])
		}
	}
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
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("2.1.0")
})

test("a pnpm workspace link cannot fall back to the exact manifest version", () => {
	// The importer's local link overrides the apparent registry pin.
	const project = new Map(files).set("package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } }))
	project.set("pnpm-lock.yaml", "importers:\n  .:\n    dependencies:\n      pages:\n        version: link:../pages\n")
	expect(readDependencies(project)).toEqual({ dependencies: [], incomplete: false })
})

test("a pnpm project can follow another YAML document", () => {
	// The first document holds lock settings, while the project pins the declaration.
	const project = new Map(files).set(
		"pnpm-lock.yaml",
		"lockfileVersion: 9\n---\nimporters:\n  .:\n    dependencies:\n      pages:\n        version: 1.1.0\n",
	)
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.1.0")
})

test("registry tags require a lock pin and a Node prerelease cannot establish stable support", () => {
	// A tag itself carries no compatibility evidence.
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "latest" }, engines: { node: ">=22" } })],
	])
	expect(readDependencies(project).incomplete).toBe(true)
	project.set("package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.2.0" } } }))
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.set(".nvmrc", "v22.0.0-rc.1")
	expect(readDependencies(project).dependencies[0]?.node).toBeNull()
})

test("a Bun workspace link overrides an exact registry declaration", () => {
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["bun.lock", JSON.stringify({ packages: { pages: ["pages@workspace:packages/pages"] } })],
	])
	expect(readDependencies(project).dependencies).toEqual([])
})

test("a JavaScript view can use JSX and a dependency call in one expression", () => {
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "1.0.0" }, engines: { node: ">=22" } })],
		["src/view.js", 'import {page} from "pages"\nexport const View = () => <div>{page()}</div>'],
	])
	const result = readDependencies(project)
	expect(result.incomplete).toBe(false)
	expect(result.dependencies[0]?.packageCallSites[0]?.api).toBe("page")
})

test("a child import or a re-export prevents an unverified built-in fetch replacement", () => {
	for (const text of [
		'import request = require("node-fetch"); request(url, {agent})',
		'import request from "node-fetch"; request(',
		'export * from "node-fetch"',
		'export {default as request} from "node-fetch"',
		'const get = require("node-fetch"); get(url, {agent})',
	]) {
		// Keep the root call separate from the unknown child usage.
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
			["read.ts", 'import get from "node-fetch"\nget(url)'],
			["child/package.json", "{}"],
			["child/api.ts", text],
		])
		const root = readDependencies(project).dependencies[0]
		expect(root?.packageCallSites).toHaveLength(1)
		expect(root?.isPackageCallCoverageIncomplete).toBe(true)
	}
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
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.1.0")
	project.set("web/npm-shrinkwrap.json", npmLock("1.2.0"))
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.delete("web/package-lock.json")
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")

	// A v-prefixed exact declaration still has to agree with the lock.
	project.set("web/package.json", JSON.stringify({ dependencies: { pages: "v1.0.0" } }))
	expect(readDependencies(project)).toEqual({ dependencies: [], incomplete: true })
	project.delete("web/npm-shrinkwrap.json")
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.0.0")
})

test("a library Request object cannot establish native fetch compatibility", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
		["usage.js", 'import get,{Request} from "node-fetch"\nget(new Request(url,{agent}))'],
	])
	const [found] = readDependencies(project).dependencies
	expect(found?.packageCallSites.map((site) => site.api)).toEqual(["get", "Request"])
	expect(found?.packageCallSites.some((site) => site.simpleFetch)).toBe(false)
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
		expect(readDependencies(project).dependencies).toEqual([])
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
	const [found] = readDependencies(project).dependencies
	if (!found) {
		throw new Error("Expected a workspace dependency")
	}
	expect(
		supportsRelease(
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
	const [found] = readDependencies(project).dependencies
	expect(found?.installedPackageVersion).toBe("1.1.0")
	expect(found?.packageCallSites.map((site) => site.api)).toEqual(["page"])
	expect(found?.isPackageCallCoverageIncomplete).toBe(true)
	// An exact declaration remains readable even when the lock does not.
	project.set("package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.1.0" } }))
	project.set("package-lock.json", "{")
	expect(readDependencies(project).incomplete).toBe(true)
})

test("Yarn resolves an inherited peer by its root selector and distinguishes missing pins from absent peers", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { react: "^18" } })],
		["web/package.json", JSON.stringify({ dependencies: { pages: "1.0.0" } })],
		["yarn.lock", 'react@^18:\n  version "18.2.0"\n'],
	])
	const readPeer = () =>
		readDependencies(project).dependencies.find((item) => item.workspace === "web")?.readInstalledPeer
	expect(readPeer()?.("react")).toBe("18.2.0")
	expect(readPeer()?.("absent")).toBeUndefined()
	project.set("yarn.lock", 'react@^19:\n  version "19.0.0"\n')
	expect(readPeer()?.("react")).toBeNull()
})

test("aliases inside functions can refer to a later require declaration", () => {
	const project = new Map(files)
	project.set("package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } }))
	project.set("src/export.ts", 'function run() { const local = pages; local.page() }\nconst pages = require("pages")')
	expect(readDependencies(project).dependencies[0]?.packageCallSites[0]?.api).toBe("page")
})

test("a retry in a library-specific catch block needs a manual compatibility check", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
		[
			"read.ts",
			'import get from "node-fetch"\ntry { await get(url) } catch (e) { if (e.code === "ENOTFOUND") await get(url) }',
		],
	])
	const [found] = readDependencies(project).dependencies
	expect(found?.packageCallSites).toHaveLength(2)
	expect(found?.packageCallSites.some((site) => site.simpleFetch)).toBe(false)
})

test("a write through a namespace alias hides only the replaced method", () => {
	const project = new Map(files)
	project.set("yarn.lock", 'pages@^1.0.0:\n  version "1.0.0"\n')
	project.set(
		"src/export.ts",
		'const pages = require("pages"); const alias = pages; alias.page = local; pages.page(); pages.read()',
	)
	expect(readDependencies(project).dependencies[0]?.packageCallSites.map((site) => site.api)).toEqual(["read"])
})

test("a dedicated pnpm lock reads root pins and local links", () => {
	const project = new Map(files)
	project.set("pnpm-lock.yaml", "lockfileVersion: '6.0'\ndependencies:\n  pages:\n    version: 1.2.0")
	expect(readDependencies(project).dependencies[0]?.installedPackageVersion).toBe("1.2.0")
	project.set("package.json", JSON.stringify({ dependencies: { pages: "1.2.0" } }))
	project.set("pnpm-lock.yaml", "dependencies:\n  pages: link:../pages")
	expect(readDependencies(project)).toEqual({ dependencies: [], incomplete: false })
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
	const readPeer = () =>
		readDependencies(project)
			.dependencies.find((item) => item.workspace === "web")
			?.readInstalledPeer?.("react")
	expect(readPeer()).toBe("18.2.0")
	project.set("pnpm-lock.yaml", "importers:\n  web:\n    dependencies:\n      pages: 1.0.0")
	expect(readPeer()).toBeNull()
	project.set("pnpm-lock.yaml", project.get("pnpm-lock.yaml") + "\n      react: 19.0.0")
	expect(readPeer()).toBe("19.0.0")
})

test("a Bun pin must satisfy root and workspace engines", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { bun: ">=1.3.0" } })],
		["web/package.json", JSON.stringify({ engines: { bun: ">=1.4.0" }, dependencies: { pages: "1.0.0" } })],
		[".bun-version", "1.3.0"],
	])
	expect(readDependencies(project).incomplete).toBe(true)
	expect(readDependencies(project).dependencies[0]?.bun).toBeUndefined()
	project.set(".bun-version", "1.4.0")
	expect(readDependencies(project).dependencies[0]?.bun).toBe("1.4.0")
})
