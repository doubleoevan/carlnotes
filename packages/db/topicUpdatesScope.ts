// which Topics contribute events and chapters to one person's or Team's updates

import { and } from "drizzle-orm"
import { db } from "./index"
import { toTeamTopicFilter } from "./memberTeamTopics"
import { loadProfileReadAccess, type ProfileReadAccess } from "./profileReadAccess"
import { topics } from "./schema/topics"
import { loadTeamPageAccess } from "./teamPageAccess"
import { toTopicViewFilter } from "./topicPermissions"
import { type TopicIdsByUpdatesGroup, toTopicIdsByUpdatesGroup } from "./topicUpdatesGroups"

export type TopicUpdatesTarget =
	| { profileUserId: string; teamId?: never; place?: "home" }
	| { teamId: string; profileUserId?: never; place?: never }

// the Topics of each group, the reader, and the reader's access to the profile, null for a Team's updates
type TopicUpdatesScope = {
	topicIds: TopicIdsByUpdatesGroup
	readerUserId: string | null
	profileReadAccess: ProfileReadAccess | null
}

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
		const team = db
			.select({ id: topics.id })
			.from(topics)
			.where(
				and(toTeamTopicFilter({ teamIds: [target.teamId], isPublicOnly: !access.role }), toTopicViewFilter(userId)),
			)
		return { topicIds: { own: null, team, subscribed: null }, readerUserId: userId, profileReadAccess: null }
	}

	// a person's own, team and subscribed groups retain their profile audience
	const profileUserId = target.profileUserId
	const profileReadAccess = await loadProfileReadAccess(profileUserId, userId)
	const topicIds = toTopicIdsByUpdatesGroup({ profileUserId, profileReadAccess })
	return { topicIds, readerUserId: profileReadAccess === "public" ? userId : profileUserId, profileReadAccess }
}
