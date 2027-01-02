// the public Skill of each Finding's package, and whether the user may make a Skill for the package
import type { FindingSkill, TopicFinding } from "@carlnotes/contracts/findings"
import { skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { loadSkillTopicsOfFindings } from "@carlnotes/db/findingSkills"
import { loadUserAccess } from "@carlnotes/db/quotas"
import { loadLatestPodcastEpisodeSummaries } from "../podcast/latestPodcastEpisodes"

// what a Finding says about the Skill of its package, by the Finding's id
export type FindingSkills = Map<string, Pick<TopicFinding, "skill" | "canMakeSkill">>

// a Finding's id and the key of its package, null for a Finding about no package
type PackageFindingRow = { findingId: string; packageKey: string | null }

/**
 * Returns the public Skill of each Finding's package, by the Finding's id. For an admin it also says whether a Skill
 * can be made for the package. Findings about no package cost no query.
 */
export async function loadFindingSkills(
	findingRows: PackageFindingRow[],
	userId: string | null,
): Promise<FindingSkills> {
	const findingIds = findingRows.filter(({ packageKey }) => packageKey).map(({ findingId }) => findingId)
	if (findingIds.length === 0) {
		return new Map()
	}

	// the Skill Topic of each package, and whether the user is an admin. no result names a private Skill
	const [skillTopicRows, isAdmin] = await Promise.all([
		loadSkillTopicsOfFindings(findingIds),
		userId ? loadUserAccess(userId).then((userAccess) => userAccess.isAdmin) : false,
	])
	const publicSkillTopicRows = skillTopicRows.filter(({ visibility }) => visibility === "public")

	// the newest podcast episode of each public Skill, and its newest podcast episode with a ready film
	const [latestPodcastEpisodes, latestTopicVideoPodcastEpisodes] = await Promise.all([
		loadLatestPodcastEpisodeSummaries(publicSkillTopicRows, userId),
		loadLatestPodcastEpisodeSummaries(publicSkillTopicRows, userId, { isTopicVideoRequired: true }),
	])
	const skillByFindingId = new Map(
		publicSkillTopicRows.map((skillTopicRow): [string, FindingSkill] => [
			skillTopicRow.findingId,
			{
				id: skillTopicRow.id,
				name: skillTopicRow.name,
				topicKind: skillTopicRow.topicKind,
				packageSkill: skillPackageFromKey(skillTopicRow.packageKey),
				image: toTopicImageUrlsOrNull(skillTopicRow.id, skillTopicRow.imageHash),
				latestPodcastEpisode: latestPodcastEpisodes.get(skillTopicRow.id) ?? null,
				latestTopicVideoPodcastEpisode: latestTopicVideoPodcastEpisodes.get(skillTopicRow.id) ?? null,
			},
		]),
	)

	// a private Skill also takes its package, so an admin may not make a second Skill for the package
	const findingIdsWithSkill = new Set(skillTopicRows.map(({ findingId }) => findingId))
	return new Map(
		findingIds.map((findingId) => [
			findingId,
			{
				skill: skillByFindingId.get(findingId),
				canMakeSkill: (isAdmin && !findingIdsWithSkill.has(findingId)) || undefined,
			},
		]),
	)
}
