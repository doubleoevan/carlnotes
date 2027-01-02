// checks what a new owner gets from an Inspection that the former owner paid for, on a disposable database. Tech Stack
// reads the call sites of Performance, and later films and pictures bill the new owner
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topicVideoAnimationUses, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { saveTopicVideoWithSpend } from "@carlnotes/db/spends"
import { reserveTopicVideoAnimation } from "@carlnotes/db/topicVideoAnimationQuota"
import * as litellm from "@carlnotes/models/litellm"
import { eq } from "drizzle-orm"
import * as podcastEpisodeImageRenders from "../podcast/podcastEpisodeImageRenders"
import { generateTopicVideoImage } from "../topicVideo/topicVideoImage"
import { loadTopicVideoPodcastEpisode } from "../topicVideo/topicVideoInputs"
import { INSPECTION_FIXTURE_COMMIT_SHA, seedInspectionRecoveryFixture } from "./inspectionRecoveryFixtures"
import { isolatedDatabaseTest, setUpInspectionRecoveryTests } from "./inspectionRecoveryTestFixtures"
import { performanceSites } from "./repositoryJournalReads"
import {
	changeTopicOwner,
	FORMER_OWNER_COST_DOLLARS,
	withTransferredInspection,
} from "./transferredInspectionTestFixtures"

setUpInspectionRecoveryTests()

isolatedDatabaseTest(
	"Tech Stack reads the call sites of a Performance Inspection that the former owner paid for",
	async () => {
		await withTransferredInspection("performance", async ({ topicId, formerOwnerId, nextOwnerId }) => {
			// add the new owner's Tech Stack Inspection of the same repository
			const techStackInspection = await seedInspectionRecoveryFixture("upgrades", nextOwnerId)
			const callSites = [{ filePath: "src/orders.ts", line: 1 }]
			expect(await performanceSites(techStackInspection.topicId, nextOwnerId, INSPECTION_FIXTURE_COMMIT_SHA)).toEqual(
				callSites,
			)

			// expect no call sites for the new owner if the former owner still has the Performance Topic
			await changeTopicOwner({ topicId, ownerId: formerOwnerId })
			expect(await performanceSites(techStackInspection.topicId, nextOwnerId, INSPECTION_FIXTURE_COMMIT_SHA)).toEqual(
				[],
			)

			// expect no call sites for the former owner through the new owner's Topic
			await changeTopicOwner({ topicId, ownerId: nextOwnerId })
			expect(await performanceSites(techStackInspection.topicId, formerOwnerId, INSPECTION_FIXTURE_COMMIT_SHA)).toEqual(
				[],
			)
		})
	},
)

isolatedDatabaseTest("a later film, repair and picture of an earlier podcast episode bill the new owner", async () => {
	await withTransferredInspection("performance", async ({ formerOwnerId, nextOwnerId, podcastEpisodeId }) => {
		// read the former owner's monthly spend before the later work
		const formerOwnerMonthlySpend = await monthlySpendDollars(formerOwnerId)
		expect(formerOwnerMonthlySpend.inspectionDollars).toBe(FORMER_OWNER_COST_DOLLARS.inspection)
		expect(formerOwnerMonthlySpend.podcastEpisodeDollars).toBe(
			FORMER_OWNER_COST_DOLLARS.podcastEpisode + FORMER_OWNER_COST_DOLLARS.film,
		)

		// charge a render and a repair to the owner that the podcast episode's film bills
		const topicVideoPodcastEpisode = await loadTopicVideoPodcastEpisode(podcastEpisodeId)
		expect(topicVideoPodcastEpisode?.billedUserId).toBe(nextOwnerId)
		for (const filmCostDollars of [0.5, 0.25]) {
			await saveTopicVideoWithSpend({
				podcastEpisodeId,
				billedUserId: nextOwnerId,
				kind: "topicVideoRender",
				dollars: filmCostDollars,
			})
		}

		// expect the film's image to use the LiteLLM key of the Topic's owner
		const userLiteLLMKeySpy = spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockRejectedValue(
			new Error("no picture here"),
		)
		spyOn(podcastEpisodeImageRenders, "loadPodcastEpisodeImageSceneInput").mockResolvedValue({} as never)
		await expect(generateTopicVideoImage({ podcastEpisodeId })).rejects.toThrow("no picture here")
		expect(userLiteLLMKeySpy).toHaveBeenCalledWith(nextOwnerId)

		// expect the later work in the monthly spend of the new owner alone
		const nextOwnerMonthlySpend = await monthlySpendDollars(nextOwnerId)
		expect(nextOwnerMonthlySpend.podcastEpisodeDollars).toBe(0.75)
		expect(nextOwnerMonthlySpend.inspectionDollars).toBe(0)
		expect(await monthlySpendDollars(formerOwnerId)).toEqual(formerOwnerMonthlySpend)
	})
})

isolatedDatabaseTest("a later animation uses the new owner's monthly limit alone", async () => {
	await withTransferredInspection("performance", async ({ formerOwnerId, nextOwnerId, podcastEpisodeId }) => {
		expect((await reserveTopicVideoAnimation(nextOwnerId, podcastEpisodeId, "picture")).kind).toBe("reserved")
		await expect(reserveTopicVideoAnimation(formerOwnerId, podcastEpisodeId, "picture")).rejects.toThrow(
			"Missing billed user",
		)

		// expect one use, which counts for the new owner's month
		const animationUses = await db
			.select({ billedUserId: topicVideoAnimationUses.billedUserId })
			.from(topicVideoAnimationUses)
			.where(eq(topicVideoAnimationUses.episodeId, podcastEpisodeId))
		expect(animationUses).toEqual([{ billedUserId: nextOwnerId }])
	})
})

isolatedDatabaseTest("a transfer changes no row of the former owner's Inspection", async () => {
	await withTransferredInspection("quality", async ({ topicId, formerOwnerId, inspectionId, podcastEpisodeId }) => {
		const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		expect(inspectionRow?.billedUserId).toBe(formerOwnerId)
		expect(inspectionRow?.isPlatformSponsored).toBe(false)

		// expect the Inspection Finding at the Topic and the film at the podcast episode
		const inspectionFindingRows = await db
			.select()
			.from(inspectionFindings)
			.where(eq(inspectionFindings.topicId, topicId))
		const filmRows = await db.select().from(topicVideos).where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))

		// expect another owner of the Topic
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		expect([inspectionFindingRows.length, filmRows.length]).toEqual([1, 1])
		expect(topicRow?.ownerId).not.toBe(formerOwnerId)
	})
})
