// Resolve JavaScript workspace declarations against their own runtime, lockfile and peers.
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { listFolderChain } from "./folderChain"
import { hasNpmLockfile, type NpmManifest, parseNpmManifest, toDeclaredVersionRanges } from "./npmManifests"
import type { PackageDependency } from "./packageDependencies"
import { packageLockfileNames, parseExactVersion, readPackageLockfiles } from "./packageLockfiles"
import { packageReplacementReviews } from "./packageReplacementReviews"

// where a workspace can say which Node or Bun version it runs on: the folders of its version files, the closest first,
// and the manifests with an engines range
type WorkspaceRuntimeOptions = {
	files: Map<string, string>
	versionFileFolders: string[]
	runtimeManifests: NpmManifest[]
}

function getMinimumNodeVersion({
	files,
	versionFileFolders,
	runtimeManifests,
}: WorkspaceRuntimeOptions): string | null {
	// check the runtime separately from the compiler target
	if (
		readClosestVersionFile({ files, versionFileFolders, versionFileName: ".bun-version" }) !== undefined ||
		runtimeManifests.some(({ engines }) => engines?.bun)
	) {
		return null
	}

	// accept only a numeric Node version selector
	const nodeSelector = readClosestVersionFile({ files, versionFileFolders, versionFileName: ".nvmrc" })?.replace(
		/^v/,
		"",
	)
	if (nodeSelector !== undefined && !/^\d+(?:\.\d+){0,2}$/.test(nodeSelector)) {
		return null
	}
	const engineRanges = runtimeManifests.flatMap(({ engines }) => engines?.node || [])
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

export function readNpmDependencies(
	files: Map<string, string>,
	packageCoverageGaps: PackageCoverageGap[],
): Map<string, PackageDependency> {
	// index only selected manifests
	const manifests = new Map<string, NpmManifest>()

	// collect package manifests across workspaces
	for (const [filePath, text] of files) {
		if (posix.basename(filePath) !== "package.json") {
			continue
		}

		// record unreadable manifests as coverage gaps
		const npmManifest = parseNpmManifest(text)
		if (npmManifest) {
			manifests.set(posix.dirname(filePath), npmManifest)
		} else {
			packageCoverageGaps.push({ filePath, packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON })
		}
	}

	// prepare the shared dependency index and a cache of each folder's lockfiles
	const rootManifest = manifests.get(".") ?? {}
	const dependencies = new Map<string, PackageDependency>()
	const lockfilesByFolder = new Map<string, FolderLockfiles>()

	// resolve each workspace against its applicable lockfiles
	for (const [workspace, workspaceManifest] of manifests) {
		const locks = resolveWorkspaceLocks({ files, workspace, manifests, lockfilesByFolder })
		resolveWorkspace(files, workspace, workspaceManifest, rootManifest, dependencies, locks, packageCoverageGaps)
	}
	return dependencies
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

// the texts of a folder's lockfiles by name, and the resolver of the versions that the lockfiles install
type FolderLockfiles = { lockfileTexts: Map<string, string>; locks: ReturnType<typeof readPackageLockfiles> }

function readFolderLockfiles(files: Map<string, string>, folderPath: string): FolderLockfiles {
	// collect the folder's lockfiles by name
	const lockfileTexts = new Map<string, string>()
	for (const name of packageLockfileNames) {
		const lockfileText = files.get(posix.join(folderPath, name))
		if (lockfileText !== undefined) {
			lockfileTexts.set(name, lockfileText)
		}
	}

	// resolve installed versions from these lockfiles alone
	return { lockfileTexts, locks: readPackageLockfiles(lockfileTexts) }
}

type WorkspaceLocks = {
	packageManager: string
	locks: FolderLockfiles["locks"]
	// the folder of the lockfiles, its package.json and the workspace's path relative to the folder
	lockfileFolder: string
	lockfileFolderManifest: NpmManifest
	lockWorkspace: string
}

type ResolveWorkspaceLocksOptions = {
	files: Map<string, string>
	workspace: string
	manifests: ReadonlyMap<string, NpmManifest>
	lockfilesByFolder: Map<string, FolderLockfiles>
}

// Take the nearest lockfiles in or above a workspace. The paths in a lockfile start at the lockfile's folder.
function resolveWorkspaceLocks({
	files,
	workspace,
	manifests,
	lockfilesByFolder,
}: ResolveWorkspaceLocksOptions): WorkspaceLocks {
	const lockfileFolder = listFolderChain(workspace).find((folderPath) => hasNpmLockfile(files, folderPath)) ?? "."
	const { lockfileTexts, locks } = lockfilesByFolder.getOrInsertComputed(lockfileFolder, () =>
		readFolderLockfiles(files, lockfileFolder),
	)

	// prefer the package manager that the workspace declares over the lockfile folder's package manager
	const lockfileFolderManifest = manifests.get(lockfileFolder) ?? {}
	const declaredPackageManager = manifests.get(workspace)?.packageManager ?? lockfileFolderManifest.packageManager
	return {
		packageManager: managerName(lockfileTexts, declaredPackageManager),
		locks,
		lockfileFolder,
		lockfileFolderManifest,
		lockWorkspace: posix.relative(lockfileFolder, workspace) || ".",
	}
}

// A runtime pin must satisfy the repository, the folder of the lockfile and the selected workspace.
function bunVersion({ files, versionFileFolders, runtimeManifests }: WorkspaceRuntimeOptions): string | undefined {
	const pinnedBunVersion = parseExactVersion(
		readClosestVersionFile({ files, versionFileFolders, versionFileName: ".bun-version" }),
	)
	const bunVersionRanges = runtimeManifests.flatMap(({ engines }) => engines?.bun || [])
	return pinnedBunVersion &&
		bunVersionRanges.every((bunVersionRange) => Bun.semver.satisfies(pinnedBunVersion, bunVersionRange))
		? pinnedBunVersion
		: undefined
}

type ReadClosestVersionFileOptions = Pick<WorkspaceRuntimeOptions, "files" | "versionFileFolders"> & {
	versionFileName: ".nvmrc" | ".bun-version"
}

// Read the version file of the first folder that has one.
function readClosestVersionFile({
	files,
	versionFileFolders,
	versionFileName,
}: ReadClosestVersionFileOptions): string | undefined {
	const versionFilePath = versionFileFolders
		.map((folder) => posix.join(folder, versionFileName))
		.find((path) => files.has(path))
	return versionFilePath && files.get(versionFilePath)?.trim()
}

function checkWorkspaceMetadata(
	workspace: string,
	packageManager: string,
	lockfileFolder: string,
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
			filePath: posix.join(lockfileFolder, name),
			packageCoverageReason: "Couldn’t parse the lockfile.",
		})
	}

	return true
}

function resolveWorkspace(
	files: Map<string, string>,
	workspace: string,
	workspaceManifest: NpmManifest,
	rootManifest: NpmManifest,
	dependencies: Map<string, PackageDependency>,
	{
		packageManager,
		locks: { resolve: lockVersion, unreadableLockfileNames },
		lockfileFolder,
		lockfileFolderManifest,
		lockWorkspace,
	}: WorkspaceLocks,
	packageCoverageGaps: PackageCoverageGap[],
): void {
	if (
		!checkWorkspaceMetadata(workspace, packageManager, lockfileFolder, unreadableLockfileNames, packageCoverageGaps)
	) {
		return
	}

	// resolve direct declarations once per workspace
	const filePath = posix.join(workspace, "package.json")
	const workspaceCheckCommands = ["test", "typecheck", "build"]
		.filter((key) => workspaceManifest.scripts?.[key])
		.map((key) => `${packageManager} run ${key}`)
	const declaredVersionRanges = toDeclaredVersionRanges(workspaceManifest)
	// Resolve the declared runtime once for every package in the workspace.
	const workspaceRuntime: WorkspaceRuntimeOptions = {
		files,
		versionFileFolders: [workspace, lockfileFolder, "."],
		runtimeManifests: [rootManifest, lockfileFolderManifest, workspaceManifest],
	}
	const node = getMinimumNodeVersion(workspaceRuntime)
	const bun = bunVersion(workspaceRuntime)
	const isRuntimeUnknown = !(node ?? bun)

	const reviews = packageReplacementReviews(workspaceManifest.carlnotes)
	const peers: Record<string, string> = {}
	const unresolvedPeers = new Set(Object.keys(declaredVersionRanges))
	// Read a hoisted peer only when the importer has no direct pin.
	const readInstalledPeer = createPeerVersionReader(
		packageManager,
		lockWorkspace,
		lockfileFolderManifest,
		workspaceManifest,
		lockVersion,
	)
	for (const [packageName, declared] of Object.entries(declaredVersionRanges)) {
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
	lockfileFolderManifest: NpmManifest,
	workspaceManifest: NpmManifest,
	lockVersion: WorkspaceLocks["locks"]["resolve"],
): NonNullable<PackageDependency["readInstalledPeer"]> {
	const lockfileFolderDependencies = lockWorkspace !== "." ? toDeclaredVersionRanges(lockfileFolderManifest) : undefined
	// An undeclared peer may still resolve from an enclosing workspace. A local link has no verifiable version.
	return (peerName) => {
		const lockfileFolderVersionRange = packageManager === "yarn" ? lockfileFolderDependencies?.[peerName] : undefined
		const peerResolution = lockVersion(
			packageManager,
			lockWorkspace,
			peerName,
			lockfileFolderVersionRange ?? "",
			workspaceManifest.name,
		)

		// check whether the project declares the peer
		const hasDeclaredPeer =
			lockfileFolderVersionRange !== undefined ||
			(packageManager === "pnpm" && lockfileFolderDependencies?.[peerName] !== undefined)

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
