// the costs of Inspections that different people paid for, on a disposable database.
// everybody sees what they paid themselves, and the admin's console adds up all of it
import { afterEach, expect, mock } from "bun:test"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { loadSucceededInspectionCosts } from "@carlnotes/db/inspectionEstimates"
import { customerCommittedCents } from "@carlnotes/db/inspectionExecution"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { loadUnreservedBudgetCents } from "@carlnotes/models/spendReservations"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	updateInspectionRow,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import {
	changeTopicOwner,
	FORMER_OWNER_COST_DOLLARS,
	seedFixtureUser,
	withTransferredInspection,
} from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import { loadTopics } from "../activityTopics"
import { loadAdminInspectionWeeks } from "../adminInspectionWeeks"
import { monthlySpendDollars } from "../authorization"
import { loadTopicEstimate } from "../scanCalendar/scanCalendarEstimates"
import { toSignedInApp } from "../testSession"
import { loadTopicFeedData } from "../topic/feedData"
import { topicsRoute } from "../topic/topicsRoute"

setUpInspectionRecoveryTests()
afterEach(() => {
	mock.restore()
})

// what the new owner pays for their own Inspection, on the platform's key
const NEXT_OWNER_INSPECTION_DOLLARS = 7
const TEAMMATE_INSPECTION_DOLLARS = 9

// add up the cost of every Inspection that the admin's console lists
async function loadAdminInspectionCostCents(): Promise<number> {
	const inspectionWeekRows = await loadAdminInspectionWeeks()
	return inspectionWeekRows.reduce((totalCostCents, { costCents: weekCostCents }) => totalCostCents + weekCostCents, 0)
}

isolatedDatabaseTest("each owner sees the costs of the Inspections that they paid for", async () => {
	await withTransferredInspection("performance", async ({ topicId, formerOwnerId, nextOwnerId, inspectionId }) => {
		// read the admin's costs and the former owner's month and Budget before the Topic changes its owner
		await changeTopicOwner({ topicId, ownerId: formerOwnerId })
		const adminInspectionCostCents = await loadAdminInspectionCostCents()
		const formerOwnerMonthlySpend = await monthlySpendDollars(formerOwnerId)
		const formerOwnerBudgetCents = await loadUnreservedBudgetCents(formerOwnerId)
		await changeTopicOwner({ topicId, ownerId: nextOwnerId })

		// make the former owner an admin and the Topic public, and add an Inspection that the new owner pays for
		await db.update(users).set({ role: "admin" }).where(eq(users.id, formerOwnerId))
		await db.update(topics).set({ visibility: "public" }).where(eq(topics.id, topicId))
		const [nextOwnerInspection] = await db
			.insert(inspections)
			.values({
				topicId,
				billedUserId: nextOwnerId,
				inspectionKind: "performance",
				githubOwner: "sample",
				repositoryVisibility: "public",
				commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
				trigger: "manual",
				status: "succeeded",
				stage: "done",
				cost: String(NEXT_OWNER_INSPECTION_DOLLARS),
			})
			.returning({ id: inspections.id })

		// the page and the feed show the new owner what their own Inspection cost
		const nextOwnerTopicPage = await readTopicPage({ topicId, userId: nextOwnerId })
		expect(nextOwnerTopicPage.monthCostDollars).toBe(NEXT_OWNER_INSPECTION_DOLLARS)
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		const topicFeedData = await loadTopicFeedData(topicRow ? [topicRow] : [], nextOwnerId)
		expect(Number(topicFeedData.monthCostByTopic.get(topicId))).toBe(NEXT_OWNER_INSPECTION_DOLLARS)
		// the activity list and the calendar show the same cost, and the calendar has no estimate for the former owner
		const [activityTopic] = await loadTopics({ topicIds: [topicId], signedInUserId: nextOwnerId })
		expect(activityTopic?.monthCostCents).toBe(NEXT_OWNER_INSPECTION_DOLLARS * 100)
		expect((await loadTopicEstimate({ topicId, userId: nextOwnerId }))?.monthCostCents).toBe(
			NEXT_OWNER_INSPECTION_DOLLARS * 100,
		)
		expect(await loadTopicEstimate({ topicId, userId: formerOwnerId })).toBeNull()

		// the log lists both Inspections, and only the person who paid sees what their own key paid
		expect(toCustomerModelCentsByInspectionId(nextOwnerTopicPage)).toEqual({
			[nextOwnerInspection?.id ?? ""]: undefined,
			[inspectionId]: undefined,
		})
		expect(toCustomerModelCentsByInspectionId(await readTopicPage({ topicId, userId: formerOwnerId }))).toEqual({
			[nextOwnerInspection?.id ?? ""]: undefined,
			[inspectionId]: FORMER_OWNER_COST_DOLLARS.customerModel * 100,
		})

		// each owner's month and Budget count only their own Inspections
		expect((await monthlySpendDollars(nextOwnerId)).inspectionDollars).toBe(NEXT_OWNER_INSPECTION_DOLLARS)
		expect(await monthlySpendDollars(formerOwnerId)).toEqual(formerOwnerMonthlySpend)
		expect(await loadUnreservedBudgetCents(formerOwnerId)).not.toBeLessThan(formerOwnerBudgetCents)
		expect(await customerCommittedCents(db, nextOwnerId)).toBe(0)

		// the admin's console adds up both owners' Inspections
		expect(await loadAdminInspectionCostCents()).toBe(adminInspectionCostCents + NEXT_OWNER_INSPECTION_DOLLARS * 100)
	})
})

isolatedDatabaseTest("the owner's page and month leave out an Inspection that a teammate paid for", async () => {
	await withInspectionFixture("performance", async ({ topicId, charge: { inspectionId, billedUserId: ownerId } }) => {
		// let a teammate pay for the Topic's only Inspection
		const teammateId = await seedFixtureUser()
		await updateInspectionRow(inspectionId, {
			billedUserId: teammateId,
			startedByUserId: teammateId,
			status: "succeeded",
			stage: "done",
			cost: String(TEAMMATE_INSPECTION_DOLLARS),
		})

		// expect no cost for the owner, and the whole cost in the teammate's month
		try {
			const ownerTopicPage = await readTopicPage({ topicId, userId: ownerId })
			expect(ownerTopicPage.inspectionLog).toHaveLength(1)
			expect(ownerTopicPage.monthCostDollars).toBe(0)

			// compare the months of both
			expect((await monthlySpendDollars(ownerId)).inspectionDollars).toBe(0)
			expect((await monthlySpendDollars(teammateId)).inspectionDollars).toBe(TEAMMATE_INSPECTION_DOLLARS)
		} finally {
			await db.delete(users).where(eq(users.id, teammateId))
		}
	})
})

isolatedDatabaseTest("the module picker gets only the costs that the Topic's owner paid", async () => {
	await withTransferredInspection("performance", async ({ topicId, inspectionId }) => {
		// give the Inspection a complete report, which an estimate needs
		await db
			.update(inspections)
			.set({
				inspectionPayer: "platform",
				findingUsage: { inspectionModel: "anthropicStandard" } as never,
				reportCard: { grade: "a" } as never,
			})
			.where(eq(inspections.id, inspectionId))

		// the server's own estimate reads the Inspection's cost, and the picker's costs leave it out
		expect(await loadSucceededInspectionCosts(topicId)).toHaveLength(1)
		expect(await loadSucceededInspectionCosts(topicId, { isOnlyPaidByOwner: true })).toEqual([])
	})
})

// read the Topic's page as the given user
async function readTopicPage({ topicId, userId }: { topicId: string; userId: string }): Promise<TopicResponse> {
	const topicPageResponse = await toSignedInApp(topicsRoute, userId).request(`/topics/${topicId}`)
	expect(topicPageResponse.status).toBe(200)
	return (await topicPageResponse.json()) as TopicResponse
}

// what a customer's own model key paid for each Inspection of the log, by the Inspection's id
function toCustomerModelCentsByInspectionId({ inspectionLog }: TopicResponse): Record<string, number | undefined> {
	return Object.fromEntries(
		(inspectionLog ?? []).map(({ id: inspectionId, customerModelCents }) => [inspectionId, customerModelCents]),
	)
}
