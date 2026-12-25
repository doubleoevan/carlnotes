// the Dashboards the nightly build rebuilds: each person and team whose topics, findings, Topic Posts, or podcast
// episodes have a daily count row in the window
import type { DashboardKind, DashboardSubject } from "@carlnotes/contracts/dashboards"
import { db } from "@carlnotes/db"
import { dailyPlayCounts, dailyViewCounts } from "@carlnotes/db/schema/dailyCounts"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { findings } from "@carlnotes/db/schema/scans"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, gte, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import { union } from "drizzle-orm/pg-core"

// how many Dashboards one page of the listing holds
const DASHBOARD_SUBJECT_PAGE_SIZE = 500

// the first day of the window, and the last Dashboard of the page before, absent for the first page
type ListDashboardSubjectPageOptions = { firstDay: string; afterSubject?: DashboardSubject }

/**
 * Lists one page of the Dashboards with a daily count row on or after the first day, ordered by kind and then id: a
 * person's Topic Dashboard and a team's Team Dashboard for views, and a person's Podcast Dashboard for plays. A page
 * with no next page has no nextAfterSubject.
 */
export async function listDashboardSubjectPage({
	firstDay,
	afterSubject,
}: ListDashboardSubjectPageOptions): Promise<{ subjects: DashboardSubject[]; nextAfterSubject?: DashboardSubject }> {
	// the owners of the viewed topics, the teams of the viewed team topics, and the owners of the played topics
	const viewedTopicIds = toViewedTopicIdsQuery(firstDay)
	const dashboardSubjects = union(
		db
			.select({
				dashboardKind: toDashboardKindColumn("topicDashboard"),
				subjectId: sql<string>`${topics.ownerId}`.as("subject_id"),
			})
			.from(topics)
			.where(inArray(topics.id, viewedTopicIds)),
		db
			.select({
				dashboardKind: toDashboardKindColumn("teamDashboard"),
				subjectId: sql<string>`${topics.teamId}`.as("subject_id"),
			})
			.from(topics)
			.where(and(inArray(topics.id, viewedTopicIds), isNotNull(topics.teamId))),
		db
			.select({
				dashboardKind: toDashboardKindColumn("podcastDashboard"),
				subjectId: sql<string>`${topics.ownerId}`.as("subject_id"),
			})
			.from(topics)
			.where(inArray(topics.id, toPlayedTopicIdsQuery(firstDay))),
	).as("dashboard_subjects")

	// one page after the last Dashboard of the page before. one more row says whether another page follows
	const dashboardSubjectRows = await db
		.select()
		.from(dashboardSubjects)
		.where(
			afterSubject &&
				sql`(${dashboardSubjects.dashboardKind}, ${dashboardSubjects.subjectId}) > (${afterSubject.dashboardKind}, ${afterSubject.subjectId})`,
		)
		.orderBy(dashboardSubjects.dashboardKind, dashboardSubjects.subjectId)
		.limit(DASHBOARD_SUBJECT_PAGE_SIZE + 1)
	const subjects = dashboardSubjectRows.slice(0, DASHBOARD_SUBJECT_PAGE_SIZE)
	return { subjects, nextAfterSubject: dashboardSubjectRows.length > subjects.length ? subjects.at(-1) : undefined }
}

// a kind of Dashboard as a column of the listing
function toDashboardKindColumn(dashboardKind: DashboardKind): SQL.Aliased<DashboardKind> {
	return sql<DashboardKind>`${dashboardKind}::text`.as("dashboard_kind")
}

// the topics whose own page, findings, or Topic Posts were viewed since the first day, as a subquery so no id list
// grows past the parameter limit
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toViewedTopicIdsQuery(firstDay: string) {
	return union(
		db
			.selectDistinct({ topicId: dailyViewCounts.itemId })
			.from(dailyViewCounts)
			.where(and(eq(dailyViewCounts.itemKind, "topic"), gte(dailyViewCounts.day, firstDay))),
		db
			.selectDistinct({ topicId: findings.topicId })
			.from(dailyViewCounts)
			.innerJoin(findings, eq(findings.id, dailyViewCounts.itemId))
			.where(and(eq(dailyViewCounts.itemKind, "finding"), gte(dailyViewCounts.day, firstDay))),
		db
			.selectDistinct({ topicId: topicPosts.topicId })
			.from(dailyViewCounts)
			.innerJoin(topicPosts, eq(topicPosts.id, dailyViewCounts.itemId))
			.where(and(eq(dailyViewCounts.itemKind, "topicPost"), gte(dailyViewCounts.day, firstDay))),
	)
}

// the topics whose podcast episodes were played since the first day
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toPlayedTopicIdsQuery(firstDay: string) {
	return db
		.selectDistinct({ topicId: podcastEpisodes.topicId })
		.from(dailyPlayCounts)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, dailyPlayCounts.podcastEpisodeId))
		.where(gte(dailyPlayCounts.day, firstDay))
}
