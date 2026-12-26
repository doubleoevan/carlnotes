import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"

export const source: PackageReleaseEvidence = {
	latestStablePackageVersion: "1.2.0",
	packageMetadataByVersion: { "1.0.0": {}, "1.2.0": { engines: { node: ">=18" } } },
	publishedAtByPackageVersion: { "1.2.0": new Date().toISOString() },
	changes: [
		{ version: "1.2.0", text: "Add iteration to page", url: "https://github.com/example/pages/releases/tag/v1.2.0" },
	],
	url: "https://www.npmjs.com/package/pages",
	archived: false,
}
export const nextPages = { ...source, url: "https://www.npmjs.com/package/next-pages" }
export const dependency: PackageDependency = {
	packageName: "pages",
	installedPackageVersion: "1.0.0",
	workspace: ".",
	node: "20.0.0",
	workspaceCheckCommands: ["npm run test"],
	packageManager: "npm",
	peers: {},
	hasPublicPackageArchive: true,
	packageCallSites: [{ filePath: "src/export.ts", symbolName: "list", api: "page", line: 2 }],
}
export const files = new Map([
	["package.json", JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "^1.0.0" } })],
	["src/export.ts", 'import {page as list} from "pages"\nlist()\nfunction shadow(list: Function) { list() }'],
])

/**
 * The lock that installs the npm package of `files`, as a row of a read's package metadata.
 */
export const npmLockRow: [string, string] = [
	"package-lock.json",
	JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } }),
]
