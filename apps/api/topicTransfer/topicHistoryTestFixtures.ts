// the history of an Inspection before its takeover, with one row of every kind that belongs to its Topic.
// a test compares all rows that mention the Topic or its people before and after a takeover
import { db } from "@carlnotes/db"
import { chatTurns } from "@carlnotes/db/schema/chat"
import { repositoryTakeaways as journalFacts } from "@carlnotes/db/schema/inspectionFieldNotes"
import { inspectionFindingRatings, inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { invites } from "@carlnotes/db/schema/invites"
import { notes } from "@carlnotes/db/schema/notes"
import { podcastEpisodes, podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { comments, reactions } from "@carlnotes/db/schema/social"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { INSPECTION_FIXTURE_COMMIT_SHA } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { repositoryPool } from "@carlnotes/pipeline/inspections/repositoryTakeaways"
import { finishFixtureReport } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq, inArray, sql } from "drizzle-orm"
import { FIXTURE_GITHUB_REPOSITORY_ID } from "./topicTransferTestFixtures"

// the words of the finding and of the podcast episode, which only the Topic's readers may see
export const FIXTURE_INSPECTION_FINDING_MECHANISM = "Loads every order"
export const PODCAST_EPISODE_TITLE = "Orders that load twice"

// the people around an Inspection, its Teams and its podcast episode
export type TopicHistory = {
	subscriberId: string
	teamMemberId: string
	// the Team that owns the Topic, and another Team of the owner that shows it.
	// the third Team belongs to the follower and shows the Topic too
	owningTeamId: string
	sharedTeamId: string
	subscriberTeamId: string
	podcastEpisodeId: string
}

/**
 * Seeds a Topic with one row of every kind that belongs to it, runs a test, and deletes the Teams after that.
 */
export async function withTopicHistory(
	{
		topicId,
		inspectionId,
		ownerId,
		addUser,
	}: { topicId: string; inspectionId: string; ownerId: string; addUser: () => Promise<string> },
	runTest: (topicHistory: TopicHistory) => Promise<void>,
): Promise<void> {
	// add the people, and the Teams that show the Topic
	const subscriberId = await addUser()
	const teamMemberId = await addUser()
	const teamIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()] as const
	const [owningTeamId, sharedTeamId, subscriberTeamId] = teamIds
	await db.insert(teams).values(teamIds.map((teamId) => ({ id: teamId, name: `Team ${teamId}` })))
	try {
		await db.insert(teamMembers).values([
			{ teamId: owningTeamId, userId: ownerId, role: "leader" as const },
			{ teamId: owningTeamId, userId: teamMemberId },
			{ teamId: sharedTeamId, userId: ownerId, role: "leader" as const },
			{ teamId: subscriberTeamId, userId: subscriberId, role: "leader" as const },
		])
		await db.update(topics).set({ teamId: owningTeamId, profileOrder: 1 }).where(eq(topics.id, topicId))
		await db.insert(teamTopics).values([
			{ teamId: sharedTeamId, topicId },
			{ teamId: subscriberTeamId, topicId },
		])

		// add the report with its media, the readers, and what each person wrote
		const podcastEpisodeId = await finishFixtureReport({ topicId, inspectionId, billedUserId: ownerId })
		await db
			.update(podcastEpisodes)
			.set({ title: PODCAST_EPISODE_TITLE, season: 1, episodeNumber: 1 })
			.where(eq(podcastEpisodes.id, podcastEpisodeId))
		await seedTopicReaders({ topicId, ownerId, subscriberId, teamMemberId })
		await seedPersonalRows({ topicId, ownerId, subscriberId })

		// add a fact that the Topic shows today, and a fact from before the Topic joined its Team
		const journalFactEvidence = {
			text: "Orders load here",
			path: "src/orders.ts",
			line: 1,
			symbol: "loadOrders",
			digest: "1",
		}
		const journalFactFields = {
			sourceTopicId: topicId,
			sourceVisibility: "private",
			tag: "performance" as const,
			evidence: journalFactEvidence,
		}
		const learnedSha = INSPECTION_FIXTURE_COMMIT_SHA
		await db.insert(journalFacts).values([
			{
				...journalFactFields,
				pool: repositoryPool(ownerId, owningTeamId, FIXTURE_GITHUB_REPOSITORY_ID),
				identity: "1",
				learnedSha,
			},
			{
				...journalFactFields,
				pool: repositoryPool(ownerId, null, FIXTURE_GITHUB_REPOSITORY_ID),
				identity: "2",
				learnedSha,
			},
		])
		await runTest({ subscriberId, teamMemberId, owningTeamId, sharedTeamId, subscriberTeamId, podcastEpisodeId })
	} finally {
		await db.delete(teams).where(inArray(teams.id, [...teamIds]))
	}
}

/**
 * Returns the id of a Topic's only Inspection.
 */
export async function loadInspectionId(topicId: string): Promise<string> {
	const [inspectionRow] = await db
		.select({ id: inspections.id })
		.from(inspections)
		.where(eq(inspections.topicId, topicId))
	return inspectionRow?.id ?? ""
}

/**
 * Returns the rows that mention one of these ids, as json texts by table name.
 * A changed row changes the list of its table.
 */
export async function dumpRowsWithIds(rowIds: string[]): Promise<Map<string, string[]>> {
	const { rows: tableRows } = await db.execute<{ table_name: string }>(
		sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
	)

	// read all tables in one query, so that no row changes between two reads
	const idPatterns = sql.param(rowIds.map((id) => `%${id}%`))
	const tableDumpQueries = tableRows.map(
		({ table_name: tableName }) =>
			sql`select ${tableName} as table_name, to_jsonb(dumped)::text as row_json from ${sql.identifier(tableName)} dumped where dumped::text like any(${idPatterns}::text[])`,
	)
	const { rows: matchingRows } = await db.execute<{ table_name: string; row_json: string }>(
		sql`${sql.join(tableDumpQueries, sql` union all `)} order by 1, 2`,
	)
	const rowsByTableName = Map.groupBy(matchingRows, ({ table_name: tableName }) => tableName)
	return new Map(
		[...rowsByTableName].map(([tableName, dumpedRows]) => [tableName, dumpedRows.map(({ row_json }) => row_json)]),
	)
}

/**
 * Returns the names of the tables whose rows differ between two dumps.
 */
export function toChangedTableNames({
	rowsBeforeChange,
	rowsAfterChange,
}: {
	rowsBeforeChange: Map<string, string[]>
	rowsAfterChange: Map<string, string[]>
}): string[] {
	return [...new Set([...rowsBeforeChange.keys(), ...rowsAfterChange.keys()])]
		.filter((tableName) => !Bun.deepEquals(rowsBeforeChange.get(tableName), rowsAfterChange.get(tableName)))
		.toSorted()
}

// add the followers, with every kind of invite and two private podcast addresses
async function seedTopicReaders({
	topicId,
	ownerId,
	subscriberId,
	teamMemberId,
}: {
	topicId: string
	ownerId: string
	subscriberId: string
	teamMemberId: string
}): Promise<void> {
	await db.insert(subscriptions).values(
		[ownerId, subscriberId, teamMemberId].map((subscriberUserId) => ({
			topicId,
			subscriberUserId,
			isEmailEnabled: subscriberUserId !== ownerId,
		})),
	)
	await db
		.insert(podcastFeedTokens)
		.values([ownerId, subscriberId].map((userId) => ({ topicId, userId, token: `token-${crypto.randomUUID()}` })))

	// add an accepted, an open and a declined invite, and a link that two of five people used
	await db.insert(invites).values([
		{ topicId, invitedUserId: subscriberId, invitedByUserId: ownerId, usedCount: 1 },
		{ topicId, email: `waiting-${topicId}@example.invalid`, invitedByUserId: ownerId },
		{ topicId, email: `declined-${topicId}@example.invalid`, invitedByUserId: ownerId, declinedAt: new Date() },
		{ topicId, invitedByUserId: ownerId, maxUses: 5, usedCount: 2 },
	])
}

// add what people wrote: two Topic Posts of the owner, the follower's comment and rating, and the owner's private rows
async function seedPersonalRows({
	topicId,
	ownerId,
	subscriberId,
}: {
	topicId: string
	ownerId: string
	subscriberId: string
}): Promise<void> {
	const topicPostId = crypto.randomUUID()
	await db.insert(topicPosts).values([
		{ id: topicPostId, topicId, authorUserId: ownerId, title: "What we fixed", publishedAt: new Date() },
		{ topicId, authorUserId: ownerId, title: "A draft" },
	])
	await db
		.insert(comments)
		.values({ authorUserId: subscriberId, postId: topicPostId, targetTopicId: topicId, body: "Good read" })

	// add a second finding that the owner has dismissed, and the follower's rating of this finding
	const [openInspectionFinding] = await db
		.select()
		.from(inspectionFindings)
		.where(eq(inspectionFindings.topicId, topicId))
	if (!openInspectionFinding) {
		throw new Error("The fixture's report has no finding")
	}

	// the two findings differ in their id, fingerprint and status
	const dismissedInspectionFindingId = crypto.randomUUID()
	await db.insert(inspectionFindings).values({
		...openInspectionFinding,
		id: dismissedInspectionFindingId,
		fingerprint: "src/menu.ts",
		status: "dismissed",
		issueDismissalReason: "falsePositive",
	})
	await db
		.insert(inspectionFindingRatings)
		.values({ inspectionFindingId: dismissedInspectionFindingId, userId: subscriberId, rating: "up" })

	// add the owner's own note, reaction, chat turn and skipped slot
	const noteFields = { name: "My note", visibility: "private" as const, html: "<p>Mine</p>" }
	await db.insert(notes).values({ ...noteFields, topicId, ownerUserId: ownerId })
	await db.insert(reactions).values({ userId: ownerId, topicId, targetTopicId: topicId, reactionType: "like" })
	await db.insert(chatTurns).values({ kind: "private", userId: ownerId, topicId, cost: "0.25" })
	await db.insert(scheduleChanges).values({
		topicId,
		userId: ownerId,
		kind: "skip",
		scheduledSlotDate: "2026-12-01",
		previous: {} as never,
	})
}
