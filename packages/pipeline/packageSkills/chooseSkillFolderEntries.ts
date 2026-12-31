// the changes that a Skill's next pull request holds
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import type { skillEntries, skillEntryRevisions } from "@carlnotes/db/schema/packageSkills"
import { skillDigest } from "./renderSkillFiles"

type SkillEntryRevision = typeof skillEntryRevisions.$inferSelect

// a change's row, the revision of the change that a folder holds, and the revision that a reader sees
export type SkillFolderEntry = {
	row: typeof skillEntries.$inferSelect
	revision: SkillEntryRevision
	publicRevision: SkillEntryRevision | null
}

/**
 * Chooses the changes of a Skill's next pull request, which merges only if every change in it passes. The passed changes
 * that are not public yet go first, together with the public ones, so no other change holds them back. If none of them
 * waits, the pull request holds all changes, because a change gets its check only there.
 */
export function chooseSkillFolderEntries(
	publishableEntries: SkillEntry[],
	desiredEntries: SkillFolderEntry[],
): SkillFolderEntry[] {
	const publishableDigests = new Set(publishableEntries.map((entry) => skillDigest(entry)))
	const candidates = desiredEntries.filter(({ revision }) => publishableDigests.has(revision.digest))
	if (!candidates.some(({ row, revision }) => revision.proof && row.published !== revision.digest)) {
		return candidates
	}

	// keep the public revision of a change whose newer one has not passed, because a merge without it would withdraw it
	return candidates.flatMap((candidate) => {
		const revision = candidate.revision.proof ? candidate.revision : candidate.publicRevision
		return revision ? [{ ...candidate, revision }] : []
	})
}
