import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { db } from "@carlnotes/db"
import { bookmarks, findings } from "@carlnotes/db/schema/scans"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, gt, inArray, lte, or, sql } from "drizzle-orm"

// Show a short list with each Finding. Read more only for the Finding on display.
const PREVIEW_SIZE = 5
const PAGE_SIZE = 50

// Count a member of several Teams once and keep profile details out of the sort.
function distinctBookmarks(topicId: string, owningTeamId: string | null, findingIds: string[], cursor?: string) {
	const sharedTeams = db.select({ teamId: teamTopics.teamId }).from(teamTopics).where(eq(teamTopics.topicId, topicId))
	const isMember = or(
		inArray(teamMembers.teamId, sharedTeams),
		owningTeamId ? eq(teamMembers.teamId, owningTeamId) : undefined,
	)
	return db
		.selectDistinct({ findingId: bookmarks.findingId, userId: bookmarks.userId })
		.from(bookmarks)
		.innerJoin(findings, and(eq(bookmarks.findingId, findings.id), eq(findings.topicId, topicId)))
		.innerJoin(teamMembers, and(eq(teamMembers.userId, bookmarks.userId), eq(teamMembers.isActive, true), isMember))
		.where(and(inArray(bookmarks.findingId, findingIds), cursor ? gt(bookmarks.userId, cursor) : undefined))
}

// Look up avatars only for the selected members.
const profileColumns = {
	userId: users.id,
	username: users.username,
	avatarSource: users.avatarSource,
	avatarKey: users.avatarKey,
}

function toBookmark(
	member: Pick<typeof users.$inferSelect, "username" | "avatarSource" | "avatarKey"> & { userId: string },
): ProfileIdentity {
	return {
		userId: member.userId,
		username: member.username,
		avatarSource: member.avatarSource,
		avatarVersion: toAvatarVersion(member),
	}
}

/** Attach the first members and the distinct count separately for every Finding. */
export async function attachTeamBookmarks(
	topicFindings: TopicFinding[],
	topicId: string,
	owningTeamId: string | null,
	viewerId?: string | null,
): Promise<void> {
	// Partition before limiting so a popular Finding cannot fill the whole page.
	if (!topicFindings.length) {
		return
	}
	const members = distinctBookmarks(
		topicId,
		owningTeamId,
		topicFindings.map((finding) => finding.findingId),
	).as("members")
	const ranked = db
		.select({
			findingId: members.findingId,
			userId: members.userId,
			position: sql<number>`row_number() over (partition by ${members.findingId} order by ${members.userId})`.as(
				"position",
			),
			includesViewer: viewerId
				? sql<boolean>`bool_or(${members.userId} = ${viewerId}) over (partition by ${members.findingId})`.as(
						"includes_viewer",
					)
				: sql<boolean>`false`.as("includes_viewer"),
			total: sql<number>`count(*) over (partition by ${members.findingId})`.mapWith(Number).as("total"),
		})
		.from(members)
		.as("ranked")

	// Keep the preview in the same order as the next page.
	const rows = await db
		.select({
			findingId: ranked.findingId,
			total: ranked.total,
			includesViewer: ranked.includesViewer,
			...profileColumns,
		})
		.from(ranked)
		.innerJoin(users, eq(users.id, ranked.userId))
		.where(lte(ranked.position, PREVIEW_SIZE))
		.orderBy(ranked.findingId, ranked.userId)

	// Preserve an empty list when no active member kept a Finding.
	const byFinding = Map.groupBy(rows, (row) => row.findingId)
	for (const finding of topicFindings) {
		const preview = byFinding.get(finding.findingId) ?? []
		finding.teamBookmarks = preview.map(toBookmark)
		finding.teamBookmarkCount = preview[0]?.total ?? 0
		finding.teamBookmarksIncludeViewer = preview[0]?.includesViewer ?? false
	}
}

/** Continue the list of a single visible Finding after its last displayed user ID. */
export async function loadTeamBookmarkPage(findingId: string, cursor: string, routeTopicId?: string | null) {
	// Derive the Teams from the Finding itself.
	const [topic] = await db
		.select({ id: topics.id, teamId: topics.teamId })
		.from(findings)
		.innerJoin(topics, eq(topics.id, findings.topicId))
		.where(and(eq(findings.id, findingId), routeTopicId ? eq(topics.id, routeTopicId) : undefined))
	if (!topic) {
		return { bookmarks: [], nextCursor: null }
	}

	// Read one extra ID to tell whether there is a next page.
	const members = distinctBookmarks(topic.id, topic.teamId, [findingId], cursor)
		.orderBy(bookmarks.userId)
		.limit(PAGE_SIZE + 1)
		.as("members")
	// Load identity fields in cursor order.
	const rows = await db
		.select(profileColumns)
		.from(members)
		.innerJoin(users, eq(users.id, members.userId))
		.orderBy(members.userId)
	const page = rows.slice(0, PAGE_SIZE).map(toBookmark)
	return { bookmarks: page, nextCursor: rows.length > PAGE_SIZE ? (page.at(-1)?.userId ?? null) : null }
}
