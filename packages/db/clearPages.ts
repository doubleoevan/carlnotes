// clearing pages that a change left stale: their visitor copies in Redis, then their responses at the edge

import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import {
	purgeEdgeCacheTagsWithDeferredRetry,
	toDashboardCacheTag,
	toProfilePageCacheTag,
	toTeamPageCacheTag,
	toTopicPostCacheTag,
} from "@carlnotes/server/edgePurge"
import { deleteRedisKeys } from "./redis"
import {
	toVisitorDashboardPageKey,
	toVisitorProfilePageKey,
	toVisitorTeamPageKey,
	toVisitorTopicPostPageKey,
} from "./visitorPageCaches"

// the pages a change left stale, by kind, and any further edge tags to purge with them, such as an avatar's
type ClearPagesOptions = {
	profileUserIds?: string[]
	teamIds?: string[]
	topicPostIds?: string[]
	dashboardSubjects?: DashboardSubject[]
	extraCacheTags?: string[]
}

/**
 * Deletes the visitor copies of the named profiles, team pages, Topic Post pages, and Dashboards, then purges them and
 * the further tags at the edge in one request.
 */
export async function clearPages({
	profileUserIds = [],
	teamIds = [],
	topicPostIds = [],
	dashboardSubjects = [],
	extraCacheTags = [],
}: ClearPagesOptions): Promise<void> {
	// the visitor copies first in one delete, so the edge's next fill reads fresh pages
	const pageKeys = [
		...profileUserIds.map(toVisitorProfilePageKey),
		...teamIds.map(toVisitorTeamPageKey),
		...topicPostIds.map(toVisitorTopicPostPageKey),
		...dashboardSubjects.map(toVisitorDashboardPageKey),
	]
	if (pageKeys.length > 0) {
		await deleteRedisKeys(...pageKeys)
	}

	// one purge for every page's tag and the further tags
	const cacheTags = [
		...extraCacheTags,
		...profileUserIds.map(toProfilePageCacheTag),
		...teamIds.map(toTeamPageCacheTag),
		...topicPostIds.map(toTopicPostCacheTag),
		...dashboardSubjects.map(toDashboardCacheTag),
	]
	await purgeEdgeCacheTagsWithDeferredRetry(...cacheTags)
}
