// a person's Teams and the Topics those Teams hold

import { and, eq, inArray, ne, or, type SQL } from "drizzle-orm"
import { db } from "./index"
import { toConvertedPersonalSourcesFilter } from "./personalSourcesAuthority"
import { teamMembers, teams } from "./schema/teams"
import { teamTopics } from "./schema/teamTopics"
import { topics } from "./schema/topics"

// whose Teams, the led ones alone or every one, and whether the reader sees only public Teams that show the membership
type ToMemberTeamIdsQueryOptions = { profileUserId: string; isLeaderOnly: boolean; isPublicOnly: boolean }

// the query of a person's Team ids, which a Topic filter reads as a subquery
export type MemberTeamIdsQuery = ReturnType<typeof toMemberTeamIdsQuery>

/**
 * Returns the query of the ids of the Teams a person is an active member of, narrowed if asked to the led ones, to
 * public Teams that show the person's membership, or to both.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle infers the select builder's type, which MemberTeamIdsQuery names
export function toMemberTeamIdsQuery({ profileUserId, isLeaderOnly, isPublicOnly }: ToMemberTeamIdsQueryOptions) {
	return db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.innerJoin(teams, eq(teams.id, teamMembers.teamId))
		.where(
			and(
				eq(teamMembers.userId, profileUserId),
				eq(teamMembers.isActive, true),
				isLeaderOnly ? eq(teamMembers.role, "leader") : undefined,
				isPublicOnly ? and(eq(teams.isPublic, true), eq(teamMembers.isMemberVisible, true)) : undefined,
			),
		)
}

/**
 * Returns the filter of the Topics some Teams hold, owned or shared in. A reader who sees only public Topics gets the
 * public ones, and anyone else every Topic but a private one whose Personal sources text is not converted.
 */
export function toTeamTopicFilter({
	teamIds,
	isPublicOnly,
}: {
	teamIds: MemberTeamIdsQuery | string[]
	isPublicOnly: boolean
}): SQL | undefined {
	// at the visibility the reader sees
	const visibleTopicFilter = isPublicOnly
		? eq(topics.visibility, "public")
		: or(ne(topics.visibility, "private"), toConvertedPersonalSourcesFilter())
	return and(toOwnedOrSharedTopicFilter(teamIds), visibleTopicFilter)
}

/**
 * Returns the filter of the Topics some Teams own or have shared in, as one list of Topic ids. Each half of the list
 * reads its own table's team index. An IN list inside an OR would scan every Topic instead.
 */
export function toOwnedOrSharedTopicFilter(teamIds: MemberTeamIdsQuery | string[]): SQL {
	// the Topics the Teams own, then the ones shared into them
	const ownedTopicIds = db.select({ topicId: topics.id }).from(topics).where(inArray(topics.teamId, teamIds))
	const sharedTopicIds = db
		.select({ topicId: teamTopics.topicId })
		.from(teamTopics)
		.where(inArray(teamTopics.teamId, teamIds))
	return inArray(topics.id, ownedTopicIds.unionAll(sharedTopicIds))
}
