// which Topics contribute events and chapters to one person's or Team's updates

import { and } from "drizzle-orm"
import { db } from "./index"
import { toTeamTopicFilter } from "./memberTeamTopics"
import { loadNewsTopicIds, type NewsTopicIds } from "./newsTopics"
import { loadProfileReader } from "./profileReader"
import { topics } from "./schema/topics"
import { loadTeamPageAccess } from "./teamPageAccess"
import { toTopicViewFilter } from "./topicPermissions"

export type TopicUpdatesTarget =
	| { profileUserId: string; teamId?: never; place?: "home" }
	| { teamId: string; profileUserId?: never; place?: never }
type TopicUpdatesScope = { topicIds: NewsTopicIds; readerUserId: string | null }

/** Resolves the target's held Topics under the reader's current membership and permissions. */
export async function loadTopicUpdatesScope(
	target: TopicUpdatesTarget,
	userId: string | null,
): Promise<TopicUpdatesScope | null> {
	if (target.teamId !== undefined) {
		const access = await loadTeamPageAccess(userId, target.teamId)
		if (!access || (!access.role && !access.team.isPublic)) {
			return null
		}
		// use the team's own and shared Topics, limited to those this member or visitor may open
		const rows = await db
			.select({ id: topics.id })
			.from(topics)
			.where(
				and(toTeamTopicFilter({ teamIds: [target.teamId], isPublicOnly: !access.role }), toTopicViewFilter(userId)),
			)
		return { topicIds: { own: [], team: rows.map(({ id }) => id), followed: [] }, readerUserId: userId }
	}

	// a person's own, team and followed groups retain their profile audience
	const profileUserId = target.profileUserId
	const profileReader = await loadProfileReader(profileUserId, userId)
	const topicIds = await loadNewsTopicIds({ profileUserId, profileReader })
	return { topicIds, readerUserId: profileReader === "visitor" ? userId : profileUserId }
}
