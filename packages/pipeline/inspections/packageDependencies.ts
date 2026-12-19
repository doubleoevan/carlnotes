import { posix } from "node:path"
import {
	type InspectionPackageChange,
	MANIFEST_PARSE_FAILURE_REASON,
	type PackageCoverageGap,
	type PackageEcosystem,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { readGoDependencies } from "./goDependencies"
import { bindPackageCallSites, type PackageUsage } from "./packageCallSites"
import { packageLockfileNames, parseExactVersion, readPackageLockfiles } from "./packageLockfiles"
import { type PackageReplacementReview, packageReplacementReviews } from "./packageReplacementReviews"
import { countCandidates } from "./staticCheckCounts"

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
	// describe the review and its coverage limits
	review?: PackageReplacementReview
	isPackageCallCoverageIncomplete?: boolean
	isBenchmarkCallSiteAmbiguous?: boolean

	// the installed package and its call sites. a dependency with no ecosystem is an npm package
	ecosystem?: PackageEcosystem
	packageName: string
	declaredPackageName?: string
	installedPackageVersion: string
	workspace: string
	packageCallSites: InspectionPackageChange["packageCallSites"]

	// record workspace runtime and verification commands
	bun?: string
	goVersion?: string
	node: string | null
	packageManager: string
	workspaceCheckCommands: string[]

	// track peer resolution and archive availability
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

function getMinimumNodeVersion(
	files: Map<string, string>,
	workspace: string,
	workspaceManifest: Manifest,
	rootManifest: Manifest,
): string | null {
	// check the runtime separately from the compiler target
	if (
		files.has(".bun-version") ||
		files.has(posix.join(workspace, ".bun-version")) ||
		workspaceManifest.engines?.bun ||
		rootManifest.engines?.bun
	) {
		return null
	}

	// accept only a numeric Node version selector
	const nodeSelector = (files.get(posix.join(workspace, ".nvmrc")) ?? files.get(".nvmrc"))?.trim().replace(/^v/, "")
	if (nodeSelector !== undefined && !/^\d+(?:\.\d+){0,2}$/.test(nodeSelector)) {
		return null
	}
	const engineRanges = [rootManifest.engines?.node, workspaceManifest.engines?.node].filter(
		(nodeRange): nodeRange is string => !!nodeRange,
	)
	// A union's first branch may have a higher minimum than another supported branch.
	if (!nodeSelector && engineRanges.some((range) => range.includes("||"))) {
		return null
	}
	// Intersect a partial .nvmrc selector with the minimum the manifests require.
	const nodeConstraints = nodeSelector ? [nodeSelector, ...engineRanges] : engineRanges
	const minimumVersionMatches = (nodeSelector?.split(".").length === 3 ? [nodeSelector] : nodeConstraints).map(
		(range) => range.match(/^(?:>=\s*|[~^])?(\d+)(?:\.(\d+))?(?:\.(\d+))?/),
	)
	if (!minimumVersionMatches.length || minimumVersionMatches.some((versionMatch) => !versionMatch)) {
		return null
	}

	// choose the highest minimum version from the constraints
	const minimumNodeVersion = minimumVersionMatches
		.map((versionMatch) => [versionMatch?.[1], versionMatch?.[2] ?? 0, versionMatch?.[3] ?? 0].join("."))
		.sort(Bun.semver.order)
		.at(-1)

	// check the selected version against every range
	return minimumNodeVersion && nodeConstraints.every((range) => Bun.semver.satisfies(minimumNodeVersion, range))
		? minimumNodeVersion
		: null
}

/**
 * Reads direct declarations and binds each use that the source reader found to its nearest selected manifest.
 */
export function readDependencies(
	files: Map<string, string>,
	packageUsage: PackageUsage,
): {
	dependencies: PackageDependency[]
	incomplete: boolean
	packageCoverageGaps: PackageCoverageGap[]
} {
	const staticChecksStartedAtMs = performance.now()
	// index only selected manifests
	const manifests = new Map<string, Manifest>()
	const packageCoverageGaps: PackageCoverageGap[] = []

	// collect package manifests across workspaces
	for (const [path, text] of files) {
		if (posix.basename(path) !== "package.json") {
			continue
		}

		// record unreadable manifests as coverage gaps
		const parsed = manifest.safeParse(parseManifestJson(text))
		if (parsed.success) {
			manifests.set(posix.dirname(path), parsed.data)
		} else {
			packageCoverageGaps.push({ filePath: path, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON })
		}
	}

	// prepare the shared dependency index and root lockfiles
	const rootManifest = manifests.get(".") ?? {}
	const dependencies = new Map<string, PackageDependency>()
	const rootLocks = readPackageLockfiles(files)

	// resolve each workspace against its applicable lockfiles
	for (const [workspace, workspaceManifest] of manifests) {
		const locks = resolveWorkspaceLocks(files, workspace, workspaceManifest, rootManifest, rootLocks)
		resolveWorkspace(files, workspace, workspaceManifest, rootManifest, dependencies, locks, packageCoverageGaps)
	}
	// add the Go dependencies. a Go module is a workspace of its own
	const goDependencies = readGoDependencies({ files, packageManifests: packageUsage.packageManifests })
	packageCoverageGaps.push(...goDependencies.packageCoverageGaps)
	for (const dependency of goDependencies.dependencies) {
		dependencies.set(`${dependency.workspace}:${dependency.packageName}`, dependency)
	}

	// identify files whose calls could not be checked
	const workspacesWithUnreadableFiles = bindPackageCallSites({
		files,
		packageUsage,
		dependencies,
		onUnreadableFile: (filePath) =>
			packageCoverageGaps.push({ filePath, packageCoverageReason: "Couldn’t parse this file to check package usage." }),
	})

	// mark coverage gaps on affected dependencies
	for (const dependency of dependencies.values()) {
		if (workspacesWithUnreadableFiles.has(dependency.workspace)) {
			dependency.isPackageCallCoverageIncomplete = true
		}
	}

	// count candidates before further review
	countCandidates(dependencies.size, staticChecksStartedAtMs)
	return { dependencies: [...dependencies.values()], incomplete: packageCoverageGaps.length > 0, packageCoverageGaps }
}

// A registry tag needs a lockfile version. Local paths and other protocols stay out.
function registryDeclaration(name: string, range: string): "tag" | "range" | undefined {
	// reject names outside the registry format
	if (!/^(?:@[a-z\d._-]+\/)?[a-z\d][a-z\d._-]*$/.test(name)) {
		return
	}

	// distinguish a registry tag from a version range
	if (/^[a-z][a-z\d._-]*$/i.test(range)) {
		return "tag"
	}
	return /^([~^>=<*]|\d)/.test(range) ? "range" : undefined
}

function workspaceLocks(files: Map<string, string>, workspace: string): Map<string, string> | undefined {
	if (workspace === ".") {
		return
	}

	// collect lockfiles stored inside the workspace
	const locks = new Map<string, string>()
	for (const name of packageLockfileNames) {
		const lock = files.get(posix.join(workspace, name))
		if (lock !== undefined) {
			locks.set(name, lock)
		}
	}

	// fall back to the root lockfiles for an empty workspace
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

function checkWorkspaceMetadata(
	workspace: string,
	packageManager: string,
	lockWorkspace: string,
	unreadableLockfileNames: string[],
	packageCoverageGaps: PackageCoverageGap[],
): boolean {
	// skip an unsupported package manager without affecting other workspaces
	const filePath = posix.join(workspace, "package.json")
	if (!["bun", "npm", "pnpm", "yarn"].includes(packageManager)) {
		packageCoverageGaps.push({ filePath, packageCoverageReason: "Unsupported package manager." })
		return false
	}
	// report an inherited lock only once, under its own path
	for (const name of unreadableLockfileNames) {
		packageCoverageGaps.push({
			filePath: lockWorkspace === "." ? posix.join(workspace, name) : name,
			packageCoverageReason: "Couldn’t parse the lockfile.",
		})
	}

	return true
}

function resolveWorkspace(
	files: Map<string, string>,
	workspace: string,
	workspaceManifest: Manifest,
	rootManifest: Manifest,
	dependencies: Map<string, PackageDependency>,
	{ packageManager, locks: { resolve: lockVersion, unreadableLockfileNames }, lockWorkspace }: WorkspaceLocks,
	packageCoverageGaps: PackageCoverageGap[],
): void {
	if (!checkWorkspaceMetadata(workspace, packageManager, lockWorkspace, unreadableLockfileNames, packageCoverageGaps)) {
		return
	}

	// resolve direct declarations once per workspace
	const filePath = posix.join(workspace, "package.json")
	const workspaceCheckCommands = ["test", "typecheck", "build"]
		.filter((key) => workspaceManifest.scripts?.[key])
		.map((key) => `${packageManager} run ${key}`)
	const declarations = declarationsFor(workspaceManifest)
	// Resolve the declared runtime once for every package in the workspace.
	const node = getMinimumNodeVersion(files, workspace, workspaceManifest, rootManifest)
	const bun = bunVersion(files, workspace, workspaceManifest, rootManifest)
	const isRuntimeUnknown = !(node ?? bun)

	const reviews = packageReplacementReviews(workspaceManifest.carlnotes)
	const peers: Record<string, string> = {}
	const unresolvedPeers = new Set(Object.keys(declarations))
	// Read a hoisted peer only when the importer has no direct pin.
	const readInstalledPeer = createPeerVersionReader(
		packageManager,
		lockWorkspace,
		rootManifest,
		workspaceManifest,
		lockVersion,
	)
	for (const [packageName, declared] of Object.entries(declarations)) {
		const { versionRange, registryPackageName, lockfileSpec } = parsePackageSpec(packageManager, declared)
		const declaration = registryDeclaration(packageName, versionRange)
		if (!declaration) {
			continue
		}
		const {
			installedPackageVersion,
			hasPublicPackageArchive,
			local,
			peers: lockedPeerVersions,
		} = lockVersion(packageManager, lockWorkspace, packageName, lockfileSpec, workspaceManifest.name)
		if (local) {
			continue
		}
		if (!installedPackageVersion || !matchesPackageDeclaration(installedPackageVersion, declaration, versionRange)) {
			packageCoverageGaps.push({
				packageName,
				filePath,
				packageCoverageReason: packageVersionFailureReason(installedPackageVersion),
			})
			continue
		}
		if (isRuntimeUnknown) {
			packageCoverageGaps.push({
				filePath,
				packageName,
				packageCoverageReason: "Couldn’t determine the Node.js or Bun version for compatibility checks.",
			})
		}
		peers[packageName] = installedPackageVersion
		unresolvedPeers.delete(packageName)
		dependencies.set(`${workspace}:${packageName}`, {
			packageName: registryPackageName ?? packageName,
			declaredPackageName: packageName,
			review: reviews.get(packageName),
			installedPackageVersion,
			workspace,
			packageManager,
			workspaceCheckCommands,
			peers,
			unresolvedPeers,
			readInstalledPeer: (name) => lockedPeerVersions?.[name] ?? readInstalledPeer(name),
			hasPublicPackageArchive,
			node,
			bun,
			packageCallSites: [],
		})
	}
}

function managerName(files: Map<string, string>, declared?: string): string {
	return (
		declared?.split("@")[0] ??
		(files.has("bun.lock") ? "bun" : files.has("pnpm-lock.yaml") ? "pnpm" : files.has("yarn.lock") ? "yarn" : "npm")
	)
}

/**
 * Identifies a package at one installed version across workspaces.
 */
export function toPackageVersionKey({
	packageName,
	installedPackageVersion,
}: Pick<PackageDependency, "packageName" | "installedPackageVersion">): string {
	return JSON.stringify([packageName, installedPackageVersion])
}

// Resolve pnpm aliases by their local name and read releases under the registry name.
function parsePackageSpec(
	packageManager: string,
	packageSpec: string,
): { versionRange: string; registryPackageName?: string; lockfileSpec: string } {
	const aliasMatch = packageManager === "pnpm" ? packageSpec.match(/^npm:((?:@[\w.-]+\/)?[\w.-]+)@(.+)$/) : undefined
	const versionRange = (aliasMatch?.[2] ?? packageSpec).replace(/^v(?=\d+\.\d+\.\d+$)/, "")
	return { versionRange, registryPackageName: aliasMatch?.[1], lockfileSpec: aliasMatch ? packageSpec : versionRange }
}

function createPeerVersionReader(
	packageManager: string,
	lockWorkspace: string,
	rootManifest: Manifest,
	workspaceManifest: Manifest,
	lockVersion: WorkspaceLocks["locks"]["resolve"],
): NonNullable<PackageDependency["readInstalledPeer"]> {
	const rootDependencies = lockWorkspace !== "." ? declarationsFor(rootManifest) : undefined
	// An undeclared peer may still resolve from an enclosing workspace. A local link has no verifiable version.
	return (peerName) => {
		const rootVersionRange = packageManager === "yarn" ? rootDependencies?.[peerName] : undefined
		const peerResolution = lockVersion(
			packageManager,
			lockWorkspace,
			peerName,
			rootVersionRange ?? "",
			workspaceManifest.name,
		)

		// check whether the project declares the peer
		const hasDeclaredPeer =
			rootVersionRange !== undefined || (packageManager === "pnpm" && rootDependencies?.[peerName] !== undefined)

		// exclude local and unresolved declared peers
		if (peerResolution.local || (hasDeclaredPeer && !peerResolution.installedPackageVersion)) {
			return null
		}
		return peerResolution.installedPackageVersion
	}
}

function matchesPackageDeclaration(version: string, declaration: "range" | "tag", range: string): boolean {
	return declaration === "tag" || Bun.semver.satisfies(version, range)
}

function packageVersionFailureReason(installedPackageVersion: string | undefined): string {
	return installedPackageVersion
		? "The installed version doesn’t match the declared range."
		: "Couldn’t resolve the installed version."
}
