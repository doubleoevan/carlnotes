// the object storage keys of a Health Code Inspection: a repository's snapshot, which Topics that inspect the same
// public repository share and which belongs to one Topic for any other repository, and a finding pass's checkpoint,
// which belongs to one Topic

// the prefixes of every snapshot and of every checkpoint object, which the sweep lists to delete those 90 days old
export const INSPECTION_SNAPSHOTS_KEY_PREFIX = "inspections/snapshots/"
export const INSPECTION_CHECKPOINTS_KEY_PREFIX = "inspections/checkpoints/"

// the snapshot at a commit of one set of module paths, keyed by GitHub's repository id, and by the Topic that inspects
// a repository that is not public
export type InspectionSnapshotKeyOptions = {
	githubRepositoryId: number
	repositoryVisibility: string
	topicId: string
	commitSha: string
	modulePathsHash: string
}

// the checkpoint of one Topic's finding pass at a commit of one set of module paths
export type InspectionCheckpointKeyOptions = { topicId: string; commitSha: string; modulePathsHash: string }

/**
 * Returns the key prefix of every snapshot of a repository, which an unavailable pause lists and deletes.
 */
export function toInspectionSnapshotKeyPrefix(githubRepositoryId: number): string {
	return `${INSPECTION_SNAPSHOTS_KEY_PREFIX}${githubRepositoryId}/`
}

/**
 * Returns the key prefix of every snapshot that one Topic keeps of a repository that is not public, which the Topic
 * delete lists. It sits after the repository's prefix, so an unavailable pause deletes it too.
 */
export function toInspectionTopicSnapshotKeyPrefix(githubRepositoryId: number, topicId: string): string {
	return `${toInspectionSnapshotKeyPrefix(githubRepositoryId)}topics/${topicId}/`
}

/**
 * Returns the key of a snapshot. A public repository's snapshot is shared by every Topic that inspects it, and no Topic
 * delete deletes it. Any other repository's snapshot is the Topic's own, so no other Topic reads it.
 */
export function toInspectionSnapshotKey({
	githubRepositoryId,
	repositoryVisibility,
	topicId,
	commitSha,
	modulePathsHash,
}: InspectionSnapshotKeyOptions): string {
	const keyPrefix =
		repositoryVisibility === "public"
			? toInspectionSnapshotKeyPrefix(githubRepositoryId)
			: toInspectionTopicSnapshotKeyPrefix(githubRepositoryId, topicId)
	return `${keyPrefix}${commitSha}/${modulePathsHash}.tar.gz`
}

/**
 * Returns the key prefix of every checkpoint object of a Topic's finding pass, which the Topic delete lists.
 */
export function toInspectionCheckpointKeyPrefix(topicId: string): string {
	return `${INSPECTION_CHECKPOINTS_KEY_PREFIX}${topicId}/`
}

/**
 * Returns the key of a finding pass's checkpoint object. The Topic id in the key keeps one owner's Inspection from
 * reading another owner's checkpoint of the same repository and commit.
 */
export function toInspectionCheckpointKey({
	topicId,
	commitSha,
	modulePathsHash,
}: InspectionCheckpointKeyOptions): string {
	return `${toInspectionCheckpointKeyPrefix(topicId)}${commitSha}/${modulePathsHash}.json`
}
