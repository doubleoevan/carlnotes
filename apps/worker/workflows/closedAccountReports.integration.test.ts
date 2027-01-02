// checks the reports that stay after the account that paid for them was closed, on a disposable database.
// the Topic's owner keeps every report with its podcast episode and film, and pays nothing for them
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import * as clearPagesModule from "@carlnotes/db/clearPages"
import { loadSucceededInspectionCosts } from "@carlnotes/db/inspectionEstimates"
import { customerCommittedCents } from "@carlnotes/db/inspectionExecution"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import { loadInspectionRow, updateInspectionRow } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import {
	changeTopicOwner,
	seedFixtureUser,
	withTransferredInspection,
} from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { loadTopicVideoPodcastEpisode } from "@carlnotes/pipeline/topicVideo/topicVideoInputs"
import { eq } from "drizzle-orm"
import { deleteClosedAccountActivity } from "./closeAccountActivities"

setUpInspectionRecoveryTests()

// what the Topic's owner gets from the closed account: the row with the platform as its payer
const KEPT_INSPECTION_FIELDS = { isPlatformSponsored: true, inspectionPayer: "platform" as const }

isolatedDatabaseTest("a former owner who closes their account leaves the reports to the new owner", async () => {
	await withTransferredInspection("performance", async (transferredInspection) => {
		// read the new owner's monthly spend and the Inspection before the close
		const { topicId, formerOwnerId, nextOwnerId, inspectionId, podcastEpisodeId } = transferredInspection
		const ownerMonthlySpend = await monthlySpendDollars(nextOwnerId)
		const inspectionRowBeforeClose = await loadInspectionRow(inspectionId)
		await closeAccount(formerOwnerId)

		// expect the report, its issue, its podcast episode and its film to remain without the closed user's id
		expect(await loadInspectionRow(inspectionId)).toEqual({
			...inspectionRowBeforeClose,
			...KEPT_INSPECTION_FIELDS,
			billedUserId: nextOwnerId,
		})
		const [podcastEpisodeRow] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
		expect(podcastEpisodeRow?.billedUserId).toBe(nextOwnerId)
		expect(await db.select().from(topicVideos).where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))).toHaveLength(
			1,
		)
		expect(await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))).toHaveLength(1)

		// expect the new owner's monthly spend to stay the same, and no cost on their own key
		expect(await monthlySpendDollars(nextOwnerId)).toEqual(ownerMonthlySpend)
		expect(await customerCommittedCents(db, nextOwnerId)).toBe(0)
		expect(await loadSucceededInspectionCosts(topicId, { isOnlyPaidByOwner: true })).toEqual([])
	})
})

isolatedDatabaseTest("an Inspection goes on after the teammate who started it closed their account", async () => {
	await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId } }) => {
		// let a teammate pay for the running Inspection, with $5 spent so far
		const teammateId = await seedFixtureUser()
		await updateInspectionRow(inspectionId, { billedUserId: teammateId, startedByUserId: teammateId, cost: "5" })
		const ownerMonthlySpend = await monthlySpendDollars(ownerId)
		await closeAccount(teammateId)

		// expect the Inspection to run on, and the owner to pay nothing for what was spent before the close and after it
		await updateInspectionRow(inspectionId, { cost: "9" })
		expect(await loadInspectionRow(inspectionId)).toMatchObject({
			...KEPT_INSPECTION_FIELDS,
			status: "running",
			billedUserId: ownerId,
			startedByUserId: null,
		})
		expect(await monthlySpendDollars(ownerId)).toEqual(ownerMonthlySpend)
	})
})

isolatedDatabaseTest("the first owner pays for no later film after the second owner closed their account", async () => {
	await withTransferredInspection("performance", async ({ topicId, nextOwnerId, podcastEpisodeId }) => {
		// take the Topic over once more
		const thirdOwnerId = await seedFixtureUser()
		try {
			await changeTopicOwner({ topicId, ownerId: thirdOwnerId })

			// close the second owner's account, and expect the third owner to pay
			await closeAccount(nextOwnerId)
			expect((await loadTopicVideoPodcastEpisode(podcastEpisodeId))?.billedUserId).toBe(thirdOwnerId)
		} finally {
			await db.delete(users).where(eq(users.id, thirdOwnerId))
		}
	})
})

// close an account without the page cache, the stored files and the Dashboard
async function closeAccount(userId: string): Promise<void> {
	spyOn(dashboardRebuild, "rebuildPlatformDashboard").mockResolvedValue(undefined)
	spyOn(clearPagesModule, "clearPages").mockResolvedValue(undefined)
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	await deleteClosedAccountActivity({
		userId,
		actingUserId: userId,
		deletedLiteLLMVirtualKey: null,
		analyticsProperties: {} as never,
	})
	expect(await db.select().from(users).where(eq(users.id, userId))).toEqual([])
}
