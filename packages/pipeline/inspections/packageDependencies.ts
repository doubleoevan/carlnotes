import { posix } from "node:path"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { bindCalls } from "./packageCallSites"
import { packageLockfileNames, parseExactVersion, readPackageLockfiles } from "./packageLockfiles"
import { type PackageReplacementReview, packageReplacementReviews } from "./packageReplacementReviews"

const manifest = z.object({
	name: z.string().optional(),
	carlnotes: z.unknown().optional(),
	dependencies: z.record(z.string(), z.string()).optional(),
	devDependencies: z.record(z.string(), z.string()).optional(),
	peerDependencies: z.record(z.string(), z.string()).optional(),
	optionalDependencies: z.record(z.string(), z.string()).optional(),
	scripts: z.record(z.string(), z.string()).optional(),
	engines: z.record(z.string(), z.string()).optional(),
	packageManager: z.string().optional(),
})
type Manifest = z.infer<typeof manifest>
export type PackageDependency = {
	review?: PackageReplacementReview
	isPackageCallCoverageIncomplete?: boolean
	isBenchmarkCallSiteAmbiguous?: boolean
	packageName: string
	installedPackageVersion: string
	workspace: string
	packageCallSites: InspectionPackageChange["packageCallSites"]
	bun?: string
	node: string | null
	packageManager: string
	workspaceCheckCommands: string[]
	peers: Record<string, string>
	unresolvedPeers?: Set<string>
	readInstalledPeer?: (name: string) => string | undefined | null
	hasPublicPackageArchive: boolean
}

function parseManifestJson(text?: string): unknown {
	try {
		return JSON.parse(text ?? "{}") ?? null
	} catch {
		return null
	}
}

function nodeMinimum(
	files: Map<string, string>,
	workspace: string,
	workspaceManifest: Manifest,
	rootManifest: Manifest,
): string | null {
	// a compiler target alone cannot establish runtime support
	if (
		files.has(".bun-version") ||
		files.has(posix.join(workspace, ".bun-version")) ||
		workspaceManifest.engines?.bun ||
		rootManifest.engines?.bun
	) {
		return null
	}
	const pin = (files.get(posix.join(workspace, ".nvmrc")) ?? files.get(".nvmrc"))?.trim().replace(/^v/, "")
	if (pin !== undefined && !/^\d+(?:\.\d+){0,2}$/.test(pin)) {
		return null
	}
	const ranges = [rootManifest.engines?.node, workspaceManifest.engines?.node].filter(
		(nodeRange): nodeRange is string => !!nodeRange,
	)
	// A union's first branch may have a higher minimum than another supported branch.
	if (!pin && ranges.some((range) => range.includes("||"))) {
		return null
	}
	const minima = (pin ? [pin] : ranges).map((range) => range.match(/^(?:>=\s*|[~^])?(\d+)(?:\.(\d+))?(?:\.(\d+))?/))
	if (!minima.length || minima.some((versionMatch) => !versionMatch)) {
		return null
	}
	const minimum = minima
		.map((versionMatch) => [versionMatch?.[1], versionMatch?.[2] ?? 0, versionMatch?.[3] ?? 0].join("."))
		.sort(Bun.semver.order)
		.at(-1)
	return minimum && ranges.every((range) => Bun.semver.satisfies(minimum, range)) ? minimum : null
}

/** Reads direct declarations and binds each use to its nearest selected manifest. */
export function readDependencies(files: Map<string, string>): {
	dependencies: PackageDependency[]
	incomplete: boolean
} {
	// index only selected manifests
	const manifests = new Map<string, Manifest>()
	let incomplete = false
	for (const [path, text] of files) {
		if (posix.basename(path) !== "package.json") {
			continue
		}
		const parsed = manifest.safeParse(parseManifestJson(text))
		if (parsed.success) {
			manifests.set(posix.dirname(path), parsed.data)
		} else {
			incomplete = true
		}
	}
	const rootManifest = manifests.get(".") ?? {}
	const dependencies = new Map<string, PackageDependency>()
	const rootLocks = readPackageLockfiles(files)
	for (const [workspace, workspaceManifest] of manifests) {
		const locks = resolveWorkspaceLocks(files, workspace, workspaceManifest, rootManifest, rootLocks)
		if (!resolveWorkspace(files, workspace, workspaceManifest, rootManifest, dependencies, locks)) {
			incomplete = true
		}
	}
	const failedWorkspaces = bindCalls(files, dependencies)
	for (const dependency of dependencies.values()) {
		if (failedWorkspaces.has(dependency.workspace)) {
			dependency.isPackageCallCoverageIncomplete = true
		}
	}
	return { dependencies: [...dependencies.values()], incomplete: incomplete || failedWorkspaces.size > 0 }
}

// A registry tag needs a lockfile version. Local paths and other protocols stay out.
function registryDeclaration(name: string, range: string): "tag" | "range" | undefined {
	if (!/^(?:@[a-z\d._-]+\/)?[a-z\d][a-z\d._-]*$/.test(name)) {
		return
	}
	if (/^[a-z][a-z\d._-]*$/i.test(range)) {
		return "tag"
	}
	return /^([~^>=<*]|\d)/.test(range) ? "range" : undefined
}

function workspaceLocks(files: Map<string, string>, workspace: string): Map<string, string> | undefined {
	if (workspace === ".") {
		return
	}
	const locks = new Map<string, string>()
	for (const name of packageLockfileNames) {
		const lock = files.get(posix.join(workspace, name))
		if (lock !== undefined) {
			locks.set(name, lock)
		}
	}
	return locks.size ? locks : undefined
}

type WorkspaceLocks = {
	packageManager: string
	locks: ReturnType<typeof readPackageLockfiles>
	lockWorkspace: string
}

// A workspace with its own lock resolves entries relative to its own manifest.
function resolveWorkspaceLocks(
	files: Map<string, string>,
	workspace: string,
	manifest: Manifest,
	root: Manifest,
	rootLocks: WorkspaceLocks["locks"],
): WorkspaceLocks {
	const local = workspaceLocks(files, workspace)
	if (local) {
		return {
			packageManager: managerName(local, manifest.packageManager),
			locks: readPackageLockfiles(local),
			lockWorkspace: ".",
		}
	}
	return {
		packageManager: managerName(files, manifest.packageManager ?? root.packageManager),
		locks: rootLocks,
		lockWorkspace: workspace,
	}
}

function declarationsFor(manifest: Manifest): Record<string, string> {
	return {
		...manifest.peerDependencies,
		...manifest.devDependencies,
		...manifest.dependencies,
		...manifest.optionalDependencies,
	}
}

// A runtime pin must satisfy both the repository and the selected workspace.
function bunVersion(
	files: Map<string, string>,
	workspace: string,
	manifest: Manifest,
	root: Manifest,
): string | undefined {
	const pin = parseExactVersion(
		files.get(posix.join(workspace, ".bun-version"))?.trim() ?? files.get(".bun-version")?.trim(),
	)
	const ranges = [root.engines?.bun, manifest.engines?.bun]
	return pin && ranges.every((range) => !range || Bun.semver.satisfies(pin, range)) ? pin : undefined
}

function resolveWorkspace(
	files: Map<string, string>,
	workspace: string,
	workspaceManifest: Manifest,
	rootManifest: Manifest,
	dependencies: Map<string, PackageDependency>,
	{ packageManager, locks: { resolve: lockVersion, incomplete }, lockWorkspace }: WorkspaceLocks,
): boolean {
	// resolve direct declarations once per workspace
	if (!["bun", "npm", "pnpm", "yarn"].includes(packageManager)) {
		return false
	}
	const workspaceCheckCommands = ["test", "typecheck", "build"]
		.filter((key) => workspaceManifest.scripts?.[key])
		.map((key) => `${packageManager} run ${key}`)
	const declarations = declarationsFor(workspaceManifest)
	const inherited = lockWorkspace !== "." ? declarationsFor(rootManifest) : undefined
	// Resolve the declared runtime once for every package in the workspace.
	const node = nodeMinimum(files, workspace, workspaceManifest, rootManifest)
	const bun = bunVersion(files, workspace, workspaceManifest, rootManifest)
	let complete = !incomplete
	const reviews = packageReplacementReviews(workspaceManifest.carlnotes)
	const peers: Record<string, string> = {}
	const unresolvedPeers = new Set(Object.keys(declarations))
	// An undeclared peer may still resolve from an enclosing workspace. A local link has no verifiable version.
	const readInstalledPeer = (name: string): string | undefined | null => {
		const selector = packageManager === "yarn" ? inherited?.[name] : undefined
		const pin = lockVersion(packageManager, lockWorkspace, name, selector ?? "", workspaceManifest.name)
		const expectsPeer = selector !== undefined || (packageManager === "pnpm" && inherited?.[name] !== undefined)
		if (pin.local || (expectsPeer && !pin.installedPackageVersion)) {
			return null
		}
		return pin.installedPackageVersion
	}
	for (const [packageName, declared] of Object.entries(declarations)) {
		const range = declared.replace(/^v(?=\d+\.\d+\.\d+$)/, "")
		const declaration = registryDeclaration(packageName, range)
		if (!declaration) {
			continue
		}
		const { installedPackageVersion, hasPublicPackageArchive, local } = lockVersion(
			packageManager,
			lockWorkspace,
			packageName,
			range,
			workspaceManifest.name,
		)
		if (local) {
			continue
		}
		if (
			!installedPackageVersion ||
			(declaration === "range" && !Bun.semver.satisfies(installedPackageVersion, range))
		) {
			complete = false
			continue
		}
		if (!node && !bun) {
			complete = false
		}
		peers[packageName] = installedPackageVersion
		unresolvedPeers.delete(packageName)
		dependencies.set(`${workspace}:${packageName}`, {
			packageName,
			review: reviews.get(packageName),
			installedPackageVersion,
			workspace,
			packageManager,
			workspaceCheckCommands,
			peers,
			unresolvedPeers,
			readInstalledPeer,
			hasPublicPackageArchive,
			node,
			bun,
			packageCallSites: [],
		})
	}
	return complete
}

function managerName(files: Map<string, string>, declared?: string): string {
	return (
		declared?.split("@")[0] ??
		(files.has("bun.lock") ? "bun" : files.has("pnpm-lock.yaml") ? "pnpm" : files.has("yarn.lock") ? "yarn" : "npm")
	)
}
