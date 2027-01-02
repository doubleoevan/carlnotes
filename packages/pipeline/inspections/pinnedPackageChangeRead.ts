import { posix } from "node:path"
import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { readInspectionRankIdentity } from "@carlnotes/models/inspectionModelAliases"
import { isRetryableHttpStatus, OversizedBodyError } from "@carlnotes/server/publicFetch"
import { and, eq, isNull } from "drizzle-orm"
import { isDotnetProject, isUnreadDotnetManifest, toDotnetLockPath } from "./dotnetManifestPaths"
import { listFoldersAbove } from "./folderChain"
import { sharedExclusion, toFileSizeLimitBytes } from "./inspectionFileRules"
import type { InspectionCommit, PinnedInspectionRow } from "./inspectionStages"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { oversizedPackageManifests } from "./measureRepository"
import { isNpmPackageFile } from "./npmManifests"
import type { PackageChangeRead } from "./packageChangeFinder"
import { packageLockfileNames } from "./packageLockfiles"
import {
	findPackageManifestPath,
	findPythonManifestPaths,
	findRootManifestPaths,
	gradleMetadataFolder,
	isBuildWrapper,
	isGradleScript,
	isPackageManifestPath,
	pythonLockfileNames,
	pythonManifestPathsByProject,
	rustToolchainFileNames,
} from "./packageManifestPaths"
import { performanceSites } from "./repositoryJournalReads"
import {
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryTreeEntry,
} from "./repositoryReader"
import { createGemMetadataCheck, isGemLock, isGemManifest } from "./rubyFilePaths"
import { swiftMetadataPattern, swiftProjectPattern, swiftWorkspace } from "./swiftPaths"
import { swiftLockFolder } from "./swiftPins"

/**
 * Reads bounded lock metadata directly into the finder, outside workflow history.
 */
export async function pinnedPackageChangeRead({
	pinned,
	commit,
	journalScope,
}: {
	pinned: PinnedInspectionRow
	commit: InspectionCommit
	journalScope?: string
}): Promise<PackageChangeRead> {
	// the pinned commit's reader and its snapshot
	const { inspectionId, repository, commitSha, topicId } = pinned
	const reader = await inspectionRepositoryReader(topicId)
	const { treeEntries, snapshotFiles } = commit

	// require source of a supported language and that language's manifest
	const pathsInSnapshot = [...snapshotFiles.keys()]
	const rootManifestPaths = findRootManifestPaths(pathsInSnapshot, treeEntries)
	if (!hasSupportedWorkspace(pathsInSnapshot, rootManifestPaths, treeEntries)) {
		throw new Error("No supported workspace at the pinned commit")
	}

	// Keep metadata outside the source snapshot, with the same aggregate byte limit.
	const unselectedManifestPaths = rootManifestPaths.filter((path) => !snapshotFiles.has(path))
	const { paths, packageMetadataGaps } = selectPackageMetadata(treeEntries, snapshotFiles, unselectedManifestPaths)
	const metadata = await readPackageMetadata(reader, repository, commitSha, paths, packageMetadataGaps)
	// Preserve unread package boundaries for the dependency parser without downloading the oversized file.
	for (const filePath of listOversizedManifestsAbove(pathsInSnapshot, treeEntries)) {
		metadata.set(filePath, "")
		packageMetadataGaps.push({ filePath, packageCoverageReason: "The manifest exceeds the file size limit." })
	}

	// note each build wrapper and each package file of Paket or Unity by its path alone. a Fix Prompt names the wrapper's
	// command, a gap names the package file, and nothing reads their texts
	for (const { path } of treeEntries) {
		if (isBuildWrapper(path) || isUnreadDotnetManifest(path)) {
			metadata.set(path, "")
		}
	}

	// Scope cached scores to the model, permitted journal and pinned repository inputs.
	const model = journalScope ? await readInspectionRankIdentity("upgrades").catch(() => undefined) : undefined
	const rankHash = model
		? new Bun.CryptoHasher("sha256").update(
				JSON.stringify([
					model,
					journalScope,
					pinned.topicOwnerId,
					topicId,
					repository.githubRepositoryId,
					repository.visibility,
					commitSha,
					pinned.modulePaths,
				]),
			)
		: undefined
	// Hash one pinned file at a time to avoid a second copy of all lockfiles.
	if (rankHash) {
		for (const entry of metadata) {
			rankHash.update(JSON.stringify(entry))
		}
	}
	return {
		repositoryUrl: `${toGitHubRepositoryUrl(repository)}/blob/${commitSha}`,
		performanceSites: () => performanceSites(topicId, pinned.topicOwnerId, commitSha),
		rankScope: rankHash?.digest("hex"),
		registryCheckpoint: { inspectionId, topicId, commitSha },
		asOf: pinned.startedAt,
		metadata,
		isPrivate: repository.visibility !== "public",
		save: async (rows, incomplete, fixGuidanceByPackageChangeActionId, dependencyCoverageGaps) => {
			// prefer the original read failure over a parse error from a missing manifest
			const unreadableMetadataPaths = new Set(packageMetadataGaps.map((gap) => gap.filePath))
			const packageCoverageGaps = [
				...packageMetadataGaps,
				...dependencyCoverageGaps.filter((gap) => !gap.filePath || !unreadableMetadataPaths.has(gap.filePath)),
			]

			await db
				.update(inspections)
				.set({
					inspectionPackageChanges: {
						rows,
						incomplete: incomplete || packageCoverageGaps.length > 0,
						packageCoverageGaps,
						fixGuidanceByPackageChangeActionId,
					},
				})
				.where(
					and(
						eq(inspections.id, inspectionId),
						eq(inspections.topicId, topicId),
						eq(inspections.commitSha, commitSha),
						eq(inspections.status, "running"),
						isNull(inspections.findingsWrittenAt),
					),
				)
		},
	}
}

/**
 * Lists the package manifests over the file size limit in the folders of the selected files and above them.
 */
export function listOversizedManifestsAbove(pathsInSnapshot: string[], treeEntries: RepositoryTreeEntry[]): string[] {
	const foldersInSnapshot = listFoldersAbove(pathsInSnapshot.map((filePath) => posix.dirname(filePath)))
	return [...oversizedPackageManifests(treeEntries)].filter((path) => foldersInSnapshot.has(posix.dirname(path)))
}

/**
 * Checks whether a snapshot holds a source file below a manifest of its language that the snapshot has or inherits.
 */
export function hasSupportedWorkspace(
	pathsInSnapshot: string[],
	rootManifestPaths: string[],
	treeEntries: RepositoryTreeEntry[],
): boolean {
	const declarations = new Set([...rootManifestPaths, ...pathsInSnapshot].filter(isPackageManifestPath))
	const projects = pythonManifestPathsByProject(treeEntries.map((entry) => entry.path))
	return pathsInSnapshot.some((path) =>
		path.endsWith(".py")
			? findPythonManifestPaths(path, projects).some((manifest) => declarations.has(manifest))
			: findPackageManifestPath(path, declarations, projects),
	)
}

/**
 * Preserves independent workspace files after a transient read failure.
 */
export async function readPackageMetadata(
	reader: Pick<RepositoryReader, "readFiles">,
	repository: RepositoryName,
	commitSha: string,
	paths: string[],
	packageMetadataGaps: PackageCoverageGap[],
): Promise<Map<string, string>> {
	// handle each optional file separately so later workspaces can still be read
	const metadata = new Map<string, string>()
	for (const filePath of paths) {
		try {
			// a file GitHub does not return is a gap
			const files = await reader.readFiles(repository, commitSha, [filePath])
			const text = files.get(filePath)
			if (text === undefined) {
				packageMetadataGaps.push({
					filePath,
					packageCoverageReason: "GitHub didn’t return this file at the inspected commit.",
				})
			} else {
				metadata.set(filePath, text)
			}
		} catch (error) {
			// a failure the read can go on past is a gap, and any other stops it
			packageMetadataGaps.push({ filePath, packageCoverageReason: packageMetadataFailureReason(error) })
		}
	}

	// add an empty text for an unread package.json or an unread lock of npm, Composer or Bundler, so the file's project
	// takes no version from a folder above
	const unreadPaths = packageMetadataGaps.flatMap(({ filePath }) => filePath ?? [])
	for (const unreadPath of unreadPaths.filter(
		(filePath) => isNpmPackageFile(filePath) || posix.basename(filePath) === "composer.lock" || isGemLock(filePath),
	)) {
		metadata.set(unreadPath, "")
	}
	return metadata
}

const METADATA_CONNECTION_ERRORS = new Set([
	"ECONNRESET",
	"ETIMEDOUT",
	"EAI_AGAIN",
	"ConnectionClosed",
	"SocketClosed",
	"UND_ERR_SOCKET",
	"UND_ERR_CONNECT_TIMEOUT",
])

// Cancellation and lost repository access must stop the read.
function packageMetadataFailureReason(error: unknown): string {
	// a retryable status is a gap
	if (
		error instanceof RepositoryReadError &&
		error.failure === "failed" &&
		error.httpStatus !== undefined &&
		isRetryableHttpStatus(error.httpStatus)
	) {
		return `GitHub returned HTTP ${error.httpStatus} when reading this file.`
	}

	// a timeout or an oversized file is a gap
	if (error instanceof Error && error.name === "TimeoutError") {
		return "The GitHub file request timed out."
	}
	if (error instanceof OversizedBodyError) {
		return "The GitHub response exceeded the file size limit."
	}
	// Bun reports a transport code directly. Fetch can wrap the same error as the cause.
	if (error instanceof Error && error.name !== "AbortError" && !(error instanceof RepositoryReadError)) {
		const cause = error instanceof TypeError && error.cause instanceof Error ? error.cause : error
		if ("code" in cause && typeof cause.code === "string" && METADATA_CONNECTION_ERRORS.has(cause.code)) {
			return "The connection to GitHub failed while reading this file."
		}
	}
	throw error
}

// the files beside each manifest that name the installed versions and the runtime
const METADATA_FILE_NAMES: Record<string, string[]> = {
	"package.json": [...packageLockfileNames, ".nvmrc", ".bun-version"],
	"go.mod": ["go.sum", "go.work", "go.work.sum"],
	"Cargo.toml": ["Cargo.lock", ...rustToolchainFileNames],
	"composer.json": ["composer.lock"],
}

// Apply the shared byte limit to inherited declarations before reading supplemental locks.
function selectRootMetadata(
	entries: RepositoryTreeEntry[],
	snapshot: ReadonlyMap<string, string>,
	roots: string[],
	gaps: PackageCoverageGap[],
): { paths: string[]; remaining: number } {
	const wanted = new Set(roots)
	const paths: string[] = []
	let remaining =
		INSPECTION_SIZE_LIMIT_BYTES -
		entries.reduce((total, entry) => total + (snapshot.has(entry.path) ? entry.size : 0), 0)
	// Count every inherited manifest once, including after snapshot truncation.
	for (const entry of entries) {
		const { path: filePath, size } = entry
		if (!wanted.delete(filePath) || snapshot.has(filePath) || sharedExclusion(entry)) {
			continue
		}
		// Reject metadata that would exceed the remaining budget.
		if (size > remaining || size > toFileSizeLimitBytes(filePath)) {
			gaps.push({ filePath, packageCoverageReason: "The manifest exceeds the available inspection size." })
			continue
		}
		paths.push(filePath)
		remaining -= size
	}
	// Retain preselected manifests when the caller supplied only the supplemental tree.
	paths.push(...wanted)
	return { paths, remaining }
}

// check for a manifest in the folder among the selected manifests and the inherited ones. a Cargo workspace root is
// inherited from any folder above its member, and its lock sits beside it. a Composer project below the root has no use
// for the root's lock unless it inherits the root's composer.json
function hasLocalManifest(manifestPaths: ReadonlySet<string>, directory: string, manifest?: string): boolean {
	const isInheritedRootManifest = directory === "." && manifest !== "composer.json"
	return !!manifest && (isInheritedRootManifest || manifestPaths.has(posix.join(directory, manifest)))
}
export function selectPackageMetadata(
	entries: RepositoryTreeEntry[],
	snapshotFiles: ReadonlyMap<string, string>,
	rootManifestPaths: string[],
): { paths: string[]; packageMetadataGaps: PackageCoverageGap[] } {
	// start with the root manifests to read and the bytes left under the inspection size limit
	const packageMetadataGaps: PackageCoverageGap[] = []
	const selected = selectRootMetadata(entries, snapshotFiles, rootManifestPaths, packageMetadataGaps)
	let remaining = selected.remaining
	const paths = selected.paths
	// the manifests in the snapshot and among the root manifests, by ecosystem
	const readPaths = [...snapshotFiles.keys(), ...paths]
	const manifestPaths = new Set(readPaths.filter(isPackageManifestPath))
	const projects = pythonManifestPathsByProject(manifestPaths)
	// Match Swift locks with their own project, including locks inside an Xcode workspace.
	const swiftWorkspaces = new Set(
		[...manifestPaths]
			.filter((path) => swiftProjectPattern.test(path) || posix.basename(path) === "Podfile")
			.map(swiftWorkspace),
	)
	const names = new Set([...manifestPaths].map((path) => posix.basename(path)))
	const manifestNames = Object.keys(METADATA_FILE_NAMES).filter((name) => names.has(name))
	// the folders of the Gradle scripts read, the lock of each .NET project read, the lock and the version files of each
	// Ruby project read, and the root manifests that the first pass has decided
	const gradleFolders = new Set<string | undefined>(
		readPaths.filter(isGradleScript).map((gradlePath) => posix.dirname(gradlePath)),
	)
	const dotnetLockPaths = new Set(readPaths.filter(isDotnetProject).map(toDotnetLockPath))
	const isGemMetadata = createGemMetadataCheck(readPaths.filter(isGemManifest))
	const inheritedPaths = new Set(rootManifestPaths)

	// a metadata file beside a picked workspace's manifest, within the limits
	for (const entry of entries) {
		const { path: filePath, size } = entry
		if (snapshotFiles.has(filePath) || inheritedPaths.has(filePath) || sharedExclusion(entry)) {
			continue
		}
		const directory = posix.dirname(filePath)
		const isPythonLock = pythonLockfileNames.includes(posix.basename(filePath)) && projects.has(directory)
		const manifestName = manifestNames.find((name) => METADATA_FILE_NAMES[name]?.includes(posix.basename(filePath)))

		// a Gradle lock, properties file or version catalog belongs to the build script of its folder
		const isGradleMetadata = gradleFolders.has(gradleMetadataFolder(filePath))

		// skip a file outside the picked workspaces
		const isSwiftLock = matchesSwiftLock(filePath, swiftWorkspaces)
		const isListedMetadata =
			isSwiftLock || isPythonLock || isGradleMetadata || dotnetLockPaths.has(filePath) || isGemMetadata(filePath)
		if (!isListedMetadata && !hasLocalManifest(manifestPaths, directory, manifestName)) {
			continue
		}

		// GitHub returns each file in a separate request.
		if (size >= 2_000_000 || size > remaining) {
			packageMetadataGaps.push({
				filePath,
				packageCoverageReason:
					size >= 2_000_000
						? "The file exceeds the metadata size limit."
						: "The workspace metadata exceeded the inspection size limit.",
			})
			continue
		}
		paths.push(filePath)
		remaining -= size
	}
	return { paths, packageMetadataGaps }
}

// Require a Swift lock to share a workspace with a selected manifest.
function matchesSwiftLock(path: string, workspaces: Set<string>) {
	return swiftMetadataPattern.test(path) && workspaces.has(swiftLockFolder(path))
}
