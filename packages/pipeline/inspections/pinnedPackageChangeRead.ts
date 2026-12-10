import { posix } from "node:path"
import { INSPECTION_SIZE_LIMIT_BYTES } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { readInspectionRankIdentity } from "@carlnotes/models/models"
import { eq } from "drizzle-orm"
import type { InspectionCommit, PinnedInspectionRow } from "./inspectionStages"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { hasRootManifest, oversizedPackageManifests } from "./measureRepository"
import type { PackageChangeRead } from "./packageChangeFinder"
import { packageLockfileNames } from "./packageLockfiles"
import { performanceSites } from "./repositoryJournal"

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
	const { inspectionId, repository, commitSha, topicId } = pinned
	const reader = await inspectionRepositoryReader(topicId)
	const { treeEntries, snapshotFiles } = commit
	const pathsInSnapshot = [...snapshotFiles.keys()]
	const includeRootManifest = !snapshotFiles.has("package.json") && hasRootManifest(treeEntries)
	const hasSelectedManifest = pathsInSnapshot.some((path) => /(^|\/)package\.json$/.test(path))
	if (!pathsInSnapshot.some((path) => /\.[cm]?[jt]sx?$/.test(path)) || (!includeRootManifest && !hasSelectedManifest)) {
		throw new Error("No supported workspace at the pinned commit")
	}
	// Keep metadata outside the source snapshot, with the same aggregate byte limit.
	const { paths, omitted } = selectPackageMetadata(treeEntries, snapshotFiles, includeRootManifest)
	const metadata = await reader.readFiles(repository, commitSha, paths)
	// Preserve unread package boundaries for the dependency parser without downloading the oversized file.
	const oversized = oversizedPackageManifests(treeEntries)
	const missingMetadata = metadata.size < paths.length
	for (const path of oversized) {
		const directory = posix.dirname(path)
		if (directory === "." || pathsInSnapshot.some((file) => file.startsWith(directory.concat("/")))) {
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
					pinned.ownerId,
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
		repositoryUrl: `https://github.com/${repository.githubOwner}/${repository.githubName}/blob/${commitSha}`,
		performanceSites: () => performanceSites(topicId, pinned.ownerId, commitSha),
		rankScope: rankHash?.digest("hex"),
		asOf: pinned.startedAt,
		metadata,
		isPrivate: repository.visibility !== "public",
		save: async (rows, incomplete, fixGuidanceByPackageChangeActionId) => {
			await db
				.update(inspections)
				.set({
					inspectionPackageChanges: {
						rows,
						incomplete: incomplete || omitted || missingMetadata,
						fixGuidanceByPackageChangeActionId,
					},
				})
				.where(eq(inspections.id, inspectionId))
		},
	}
}

// Reserve the root manifest before workspace locks. Missing inputs must be visible in report coverage.
export function selectPackageMetadata(
	entries: { path: string; size: number }[],
	snapshotFiles: ReadonlyMap<string, string>,
	includeRootManifest: boolean,
): { paths: string[]; omitted: boolean } {
	const names = new Set([...packageLockfileNames, ".nvmrc", ".bun-version"])
	const paths = includeRootManifest ? ["package.json"] : []
	let remaining =
		INSPECTION_SIZE_LIMIT_BYTES -
		(includeRootManifest ? (entries.find((entry) => entry.path === "package.json")?.size ?? 0) : 0)
	let omitted = false
	for (const { path, size } of entries) {
		const directory = posix.dirname(path)
		if (
			!names.has(posix.basename(path)) ||
			(directory !== "." && !snapshotFiles.has(posix.join(directory, "package.json")))
		) {
			continue
		}
		// GitHub returns each file in a separate request.
		if (size >= 2_000_000 || size > remaining) {
			omitted = true
			continue
		}
		paths.push(path)
		remaining -= size
	}
	return { paths, omitted }
}
