// an Inspection whose Topic got a new owner after the report, with a podcast episode and a film, for the tests on a
// disposable database
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toNormalizedUsername } from "@carlnotes/contracts/usernames"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { spends } from "@carlnotes/db/schema/spends"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { eq, sql } from "drizzle-orm"
import { INSPECTION_FIXTURE_COMMIT_SHA } from "./inspectionRecoveryFixtures"
import { withInspectionFixture } from "./inspectionRecoveryTestFixtures"

// the former owner's costs: $5 on the platform and $3 on their own key for the report, $2 for the podcast episode and
// $1 for the film. a spend row has $0.25 of the film's cost
export const FORMER_OWNER_COST_DOLLARS = {
	inspection: 5,
	customerModel: 3,
	podcastEpisode: 2,
	film: 1,
	filmInSpendRows: 0.25,
}

// the Topic, its two owners, and the former owner's report with the podcast episode
export type TransferredInspection = {
	topicId: string
	formerOwnerId: string
	nextOwnerId: string
	inspectionId: string
	podcastEpisodeId: string
}

/**
 * Inserts a user with the given fields and returns the id.
 */
export async function seedFixtureUser(userFields: Partial<typeof users.$inferInsert> = {}): Promise<string> {
	const userId = crypto.randomUUID()
	const username = userFields.username ?? `user-${userId.slice(0, 12)}`
	await db.insert(users).values({
		id: userId,
		username,
		usernameNormalized: toNormalizedUsername(username),
		email: `${username}@example.invalid`,
		name: "Fixture",
		...userFields,
	})
	return userId
}

/**
 * Gives a Topic and its repository another owner now, and leaves every other row as it is.
 */
export async function changeTopicOwner({ topicId, ownerId }: { topicId: string; ownerId: string }): Promise<void> {
	await db.update(topics).set({ ownerId }).where(eq(topics.id, topicId))
	await db
		.update(inspectionRepositories)
		.set({ ownerId, takenOverAt: sql`now()` })
		.where(eq(inspectionRepositories.topicId, topicId))
}

/**
 * Runs a test on an Inspection whose Topic got a new owner after the report. The former owner paid for the report.
 */
export async function withTransferredInspection(
	inspectionKind: InspectionKind,
	runTest: (transferredInspection: TransferredInspection) => Promise<void>,
): Promise<void> {
	await withInspectionFixture(inspectionKind, async ({ topicId, charge: { inspectionId, billedUserId } }) => {
		const ownerId = await seedFixtureUser()
		try {
			// finish the report while the former owner has the Topic, and then give the Topic to the new owner
			const podcastEpisodeId = await finishFixtureReport({ topicId, inspectionId, billedUserId })
			await changeTopicOwner({ topicId, ownerId })

			// run the test, and delete the new owner even if the test fails
			await runTest({ topicId, formerOwnerId: billedUserId, nextOwnerId: ownerId, inspectionId, podcastEpisodeId })
		} finally {
			await db.delete(users).where(eq(users.id, ownerId))
		}
	})
}

/**
 * Ends an Inspection with a report, an open issue, a published podcast episode and a film. The billed user pays for all
 * of these. Returns the id of the podcast episode.
 */
export async function finishFixtureReport({
	topicId,
	inspectionId,
	billedUserId,
}: Pick<TransferredInspection, "topicId" | "inspectionId"> & { billedUserId: string }): Promise<string> {
	// finish the report, with a model cost on the billed user's own key
	await db
		.update(inspections)
		.set({
			status: "succeeded",
			stage: "done",
			cost: String(FORMER_OWNER_COST_DOLLARS.inspection),
			inspectionPayer: "customer",
			customerModelCents: FORMER_OWNER_COST_DOLLARS.customerModel * 100,
			inspectableBytes: 100,
		})
		.where(eq(inspections.id, inspectionId))
	await db.insert(inspectionFindings).values({
		topicId,
		fingerprint: "src/orders.ts",
		filePath: "src/orders.ts",
		symbolName: "loadOrders",
		findingType: "unboundedQuery",
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		mechanism: "Loads every order",
		fix: "Load one page",
		impact: "high",
		firstInspectionId: inspectionId,
		lastSeenInspectionId: inspectionId,
		lastSeenCommitSha: INSPECTION_FIXTURE_COMMIT_SHA,
		symbolLinesHash: "lines",
	})

	// add the report's podcast episode
	const podcastEpisodeId = crypto.randomUUID()
	await db.insert(podcastEpisodes).values({
		id: podcastEpisodeId,
		topicId,
		inspectionId,
		billedUserId,
		kind: "inspection",
		status: "published",
		cost: String(FORMER_OWNER_COST_DOLLARS.podcastEpisode),
		publishedAt: new Date(),
	})

	// add the podcast episode's film, and a spend row for a part of the film's cost
	await db.insert(topicVideos).values({
		podcastEpisodeId,
		status: "ready",
		cost: String(FORMER_OWNER_COST_DOLLARS.film),
		costInSpendRows: String(FORMER_OWNER_COST_DOLLARS.filmInSpendRows),
	})
	await db.insert(spends).values({
		kind: "topicVideoRender",
		userId: billedUserId,
		podcastEpisodeId,
		cost: FORMER_OWNER_COST_DOLLARS.filmInSpendRows,
	})
	return podcastEpisodeId
}
