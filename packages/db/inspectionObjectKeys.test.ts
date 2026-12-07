import { expect, test } from "bun:test"
import {
	toInspectionCheckpointKey,
	toInspectionCheckpointKeyPrefix,
	toInspectionSnapshotKey,
	toInspectionSnapshotKeyPrefix,
	toInspectionTopicSnapshotKeyPrefix,
} from "./inspectionObjectKeys"

// one repository and commit, read by one Topic
const READ = { commitSha: "abc123", modulePathsHash: "f00d", topicId: "topic-1" }

// a public repository's snapshot is keyed by the repository, and a checkpoint by the Topic, under prefixes that never
// overlap
test("a checkpoint key sits after its Topic's prefix, and a public repository's snapshot key after no Topic's", () => {
	const checkpointKey = toInspectionCheckpointKey(READ)
	const snapshotKey = toInspectionSnapshotKey({ ...READ, githubRepositoryId: 42, repositoryVisibility: "public" })

	// the keys, and the Topic's prefix matching only its own checkpoint
	expect(checkpointKey).toBe("inspections/checkpoints/topic-1/abc123/f00d.json")
	expect(snapshotKey).toBe("inspections/snapshots/42/abc123/f00d.tar.gz")
	expect(checkpointKey.startsWith(toInspectionCheckpointKeyPrefix("topic-1"))).toBe(true)
	expect(snapshotKey.startsWith(toInspectionCheckpointKeyPrefix("topic-1"))).toBe(false)
	expect(
		toInspectionCheckpointKey({ ...READ, topicId: "topic-10" }).startsWith(toInspectionCheckpointKeyPrefix("topic-1")),
	).toBe(false)
	expect(snapshotKey.startsWith(toInspectionTopicSnapshotKeyPrefix(42, "topic-1"))).toBe(false)
})

// a snapshot of any other repository is keyed by its Topic too, after the repository's prefix that a pause deletes
test("a private repository's snapshot key sits after its Topic's snapshot prefix and its repository's prefix", () => {
	for (const repositoryVisibility of ["private", "internal"]) {
		const snapshotKey = toInspectionSnapshotKey({ ...READ, githubRepositoryId: 42, repositoryVisibility })
		expect(snapshotKey).toBe("inspections/snapshots/42/topics/topic-1/abc123/f00d.tar.gz")
		expect(snapshotKey.startsWith(toInspectionSnapshotKeyPrefix(42))).toBe(true)
		expect(snapshotKey.startsWith(toInspectionTopicSnapshotKeyPrefix(42, "topic-10"))).toBe(false)
	}
})
