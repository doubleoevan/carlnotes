// who pays for an Inspection, on a disposable database. on the platform's models whoever starts one pays for it, with
// its podcast episode and its film. the Topic's owner pays for a scheduled one and for every one on their own key
import { expect, spyOn } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionReadPreviewInput } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as estimates from "@carlnotes/db/inspectionEstimates"
import { monthlySpendDollars } from "@carlnotes/db/recordedSpend"
import { billingSubscriptions } from "@carlnotes/db/schema/billing"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { users } from "@carlnotes/db/schema/users"
import { reserveTopicVideoAnimation } from "@carlnotes/db/topicVideoAnimationQuota"
import { customerGrant } from "@carlnotes/models/inspectionGrantTestFixtures"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as reservations from "@carlnotes/models/spendReservations"
import { eq } from "drizzle-orm"
import * as temporal from "../temporalClient"
import { loadTopicVideoPodcastEpisode } from "../topicVideo/topicVideoInputs"
import { loadInspectionMediaBilledUserId } from "./inspectionMediaAccess"
import { type InspectionReadQuote, previewInspectionReadHere } from "./inspectionReadPreview"
import { loadInspectionRow, updateInspectionRow } from "./inspectionRecoveryFixtures"
import {
	isolatedDatabaseTest,
	NEWEST_COMMIT_SHA,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import * as inspectionSnapshot from "./inspectionSnapshot"
import * as installedReader from "./installedRepositoryReader"
import { planInspectionPodcastEpisode } from "./planInspectionPodcastEpisode"
import type { RepositoryReader } from "./repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "./repositoryReaderTestFixtures"
import { type InspectionStartResult, startInspection } from "./startInspection"
import { changeTopicOwner, seedFixtureUser } from "./transferredInspectionTestFixtures"

setUpInspectionRecoveryTests()

// what the next Inspection costs
const INSPECTION_DOLLARS = 7

isolatedDatabaseTest("whoever starts an Inspection pays for it, a full one too, and chooses its model", async () => {
	await withTeammate(async ({ topicId, ownerId, teammateId }) => {
		// offer the teammate a full read on another model, while the owner has no Budget left
		await db.update(users).set({ budgetOverrideCents: 0 }).where(eq(users.id, ownerId))
		const ownerMonthlySpend = await monthlySpendDollars(ownerId)
		const teammateRead = { topicId, userId: teammateId, ownerFull: false }
		const quote = (await loadReadQuotes({ ...teammateRead, chosenInspectionModel: "openaiStandard" }))?.fullInspection
		expect(quote).toMatchObject({ ownerFull: true, payer: "platform", inspectionModel: "openaiStandard" })

		// expect the teammate's id on the Inspection and its hold, and the chosen model on this Inspection alone
		const holdBudget = spyOn(reservations, "reserveWholeUserSpend")
		const inspectionId = toStartedInspectionId(await startManualInspection({ topicId, userId: teammateId, quote }))
		expect(await loadInspectionRow(inspectionId)).toMatchObject({
			billedUserId: teammateId,
			startedByUserId: teammateId,
			inspectionPayer: "platform",
			readMode: "full",
			pinnedInspectionModel: "openaiStandard",
		})
		expect(holdBudget.mock.calls.map(([{ userId }]) => userId)).toEqual([teammateId])
		expect(await loadSavedModel(topicId)).toBe("anthropicStandard")

		// expect the cost in the teammate's month alone
		await updateInspectionRow(inspectionId, { cost: String(INSPECTION_DOLLARS) })
		expect((await monthlySpendDollars(teammateId)).inspectionDollars).toBe(INSPECTION_DOLLARS)
		expect(await monthlySpendDollars(ownerId)).toEqual(ownerMonthlySpend)
	})
})

isolatedDatabaseTest("a scheduled Inspection bills the Topic's owner", async () => {
	await withTeammate(async ({ topicId, ownerId }) => {
		const quote = await loadReadQuote({ topicId, userId: null, ownerFull: false })
		const scheduledStart = { topicId, trigger: "scheduled" as const, startedByUserId: null, scheduleResumedAt: null }
		const inspectionId = toStartedInspectionId(await startInspection({ ...scheduledStart, quote }))
		expect(await loadInspectionRow(inspectionId)).toMatchObject({ billedUserId: ownerId, startedByUserId: null })
	})
})

isolatedDatabaseTest(
	"on the owner's own key the owner pays for every Inspection and alone starts a full one",
	async () => {
		await withTeammate(async ({ topicId, ownerId, teammateId }) => {
			// connect the owner's key. a teammate gets no full read on it and chooses no model for it
			await setCustomerPayer(ownerId)
			const ownerGrant = { ...customerGrant, ownerId, monthlyLimitCents: 100_000 }
			spyOn(inspectionBillingPin, "customerInspectionGrant").mockResolvedValue(ownerGrant)
			const teammateRead = { topicId, userId: teammateId, ownerFull: false }
			expect(await loadReadQuote({ ...teammateRead, ownerFull: true })).toBeUndefined()
			expect(await loadReadQuote({ ...teammateRead, chosenInspectionModel: "anthropicStandard" })).toBeUndefined()
			expect((await loadReadQuote({ ...teammateRead, userId: ownerId, ownerFull: true }))?.payer).toBe("customer")

			// expect the owner's key on the Inspection that the teammate starts, and no offer of a full one beside it
			const inspectionQuotes = await loadReadQuotes(teammateRead)
			expect(inspectionQuotes?.fullInspection).toBeUndefined()
			const quote = inspectionQuotes?.quote
			const inspectionId = toStartedInspectionId(await startManualInspection({ topicId, userId: teammateId, quote }))
			expect(await loadInspectionRow(inspectionId)).toMatchObject({
				billedUserId: ownerId,
				startedByUserId: teammateId,
				inspectionPayer: "customer",
				provider: customerGrant.credential.provider,
				providerModelId: customerGrant.modelId,
			})
		})
	},
)

isolatedDatabaseTest("a teammate's own key never reads another owner's code", async () => {
	await withTeammate(async ({ topicId, teammateId }) => {
		// connect the teammate's key, and expect the platform's models on the teammate's Budget
		await setCustomerPayer(teammateId)
		const quote = await loadReadQuote({ topicId, userId: teammateId, ownerFull: true })
		const inspectionId = toStartedInspectionId(await startManualInspection({ topicId, userId: teammateId, quote }))
		expect(await loadInspectionRow(inspectionId)).toMatchObject({
			billedUserId: teammateId,
			inspectionPayer: "platform",
			provider: null,
			providerModelId: null,
			customerHoldCents: 0,
		})
	})
})

isolatedDatabaseTest("a person without the plan, the Budget or a confirmed price starts nothing", async () => {
	await withTeammate(async ({ topicId, teammateId }) => {
		const quote = await loadReadQuote({ topicId, userId: teammateId, ownerFull: true })
		const startAsTeammate = (confirmedQuote = quote): ReturnType<typeof startInspection> =>
			startManualInspection({ topicId, userId: teammateId, quote: confirmedQuote })

		// end the plan after the quote, and then leave a dollar of the Budget
		await db.update(users).set({ plan: "premium" }).where(eq(users.id, teammateId))
		expect(await startAsTeammate()).toEqual({ status: "refused", refusal: "planWithoutInspections" })
		await db.update(users).set({ plan: "enterprise", budgetOverrideCents: 100 }).where(eq(users.id, teammateId))
		expect(await startAsTeammate()).toMatchObject({ status: "refused", refusal: "short" })

		// start without a price, and expect no second Inspection after all three
		await db.update(users).set({ budgetOverrideCents: null }).where(eq(users.id, teammateId))
		expect(await startInspection({ topicId, trigger: "manual", startedByUserId: teammateId })).toEqual({
			status: "previewRequired",
		})
		expect(await db.$count(inspections, eq(inspections.topicId, topicId))).toBe(1)
	})
})

isolatedDatabaseTest("nobody gets a Security read on another model than Opus 5.6", async () => {
	const runTest = async ({ topicId, ownerId, teammateId }: InspectionWithTeammate): Promise<void> => {
		// ask for a full read on GPT and on Opus, as the owner and as the teammate
		for (const userId of [ownerId, teammateId]) {
			const securityRead = { topicId, userId, ownerFull: true }
			expect(await loadReadQuote({ ...securityRead, chosenInspectionModel: "openaiPremium" })).toBeUndefined()
			expect(await loadReadQuote({ ...securityRead, chosenInspectionModel: "anthropicStandard" })).toBeDefined()
		}
	}
	await withTeammate(runTest, "security")
})

isolatedDatabaseTest(
	"a teammate pays for the podcast episode and film of their Inspection until somebody takes the Topic over",
	async () => {
		await withTeammate(async ({ topicId, ownerId, teammateId, inspectionId }) => {
			// let the teammate pay for the report, and plan its podcast episode
			await updateInspectionRow(inspectionId, { billedUserId: teammateId, startedByUserId: teammateId })
			expect(await loadInspectionMediaBilledUserId(inspectionId)).toBe(teammateId)
			const { podcastEpisodeId, billedUserId } = await planInspectionPodcastEpisode(inspectionId)
			expect(billedUserId).toBe(teammateId)

			// publish the podcast episode
			await db
				.update(podcastEpisodes)
				.set({ status: "published", publishedAt: new Date() })
				.where(eq(podcastEpisodes.id, podcastEpisodeId))

			// expect the film and its animations to bill the teammate
			const loadFilmBilledUserId = async (): Promise<string | undefined> =>
				(await loadTopicVideoPodcastEpisode(podcastEpisodeId))?.billedUserId
			expect(await loadFilmBilledUserId()).toBe(teammateId)
			expect((await reserveTopicVideoAnimation(teammateId, podcastEpisodeId, "picture")).kind).toBe("reserved")
			await expect(reserveTopicVideoAnimation(ownerId, podcastEpisodeId, "picture")).rejects.toThrow()

			// give the Topic to another owner, and expect later work on the film to bill the new owner
			const nextOwnerId = await seedFixtureUser()
			try {
				await changeTopicOwner({ topicId, ownerId: nextOwnerId })
				expect(await loadFilmBilledUserId()).toBe(nextOwnerId)
				expect(await loadInspectionMediaBilledUserId(inspectionId)).toBeUndefined()
			} finally {
				// delete the new owner, who exists only for this test
				await db.delete(users).where(eq(users.id, nextOwnerId))
			}
		})
	},
)

// an owner's Topic with one finished Inspection, and a teammate who may start the next one
type InspectionWithTeammate = { topicId: string; ownerId: string; teammateId: string; inspectionId: string }

// run a test with a teammate on the same plan as the owner. GitHub, the prices and Temporal stay offline
async function withTeammate(
	runTest: (inspectionWithTeammate: InspectionWithTeammate) => Promise<void>,
	inspectionKind: InspectionKind = "performance",
): Promise<void> {
	await withInspectionFixture(inspectionKind, async ({ topicId, charge: { inspectionId, billedUserId: ownerId } }) => {
		// move the branch to a new commit after the owner's Inspection
		const repositoryReader = {
			readRepositoryById: async () => SHOP_REPOSITORY,
			readDefaultBranchCommit: async () => NEWEST_COMMIT_SHA,
			listTree: async () => toFolderFiles("src", 100),
		} as unknown as RepositoryReader
		spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(repositoryReader)
		spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(
			new Map([["main.ts", "export const value=1"]]),
		)

		// set a price, and start no workflow
		spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
		spyOn(estimates, "loadInspectionEstimateCents").mockResolvedValue(INSPECTION_DOLLARS * 100)
		spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)

		// finish the owner's Inspection, and give the owner a plan with Inspections
		await updateInspectionRow(inspectionId, { status: "succeeded", stage: "done" })
		await db.update(users).set({ plan: "enterprise" }).where(eq(users.id, ownerId))

		// run the test, and delete the teammate even if the test fails
		const teammateId = await seedFixtureUser({ plan: "enterprise" })
		try {
			await runTest({ topicId, ownerId, teammateId, inspectionId })
		} finally {
			await db.delete(users).where(eq(users.id, teammateId))
		}
	})
}

type InspectionReadInput = Omit<InspectionReadPreviewInput, "includeFullInspection" | "isSmallSelection">

// estimate a read as the worker does, with the full read that the person may choose. returns nothing if the person may
// not ask for the read
function loadReadQuotes(readInput: InspectionReadInput): ReturnType<typeof previewInspectionReadHere> {
	return previewInspectionReadHere({ ...readInput, includeFullInspection: true, isSmallSelection: true })
}

async function loadReadQuote(readInput: InspectionReadInput): Promise<InspectionReadQuote | undefined> {
	return (await loadReadQuotes(readInput))?.quote
}

function startManualInspection({
	topicId,
	userId,
	quote,
}: {
	topicId: string
	userId: string
	quote?: InspectionReadQuote
}): ReturnType<typeof startInspection> {
	return startInspection({ topicId, trigger: "manual", startedByUserId: userId, quote })
}

function toStartedInspectionId(startResult: InspectionStartResult | { status: "previewRequired" }): string {
	if (startResult.status !== "started") {
		throw new Error(`The Inspection did not start: ${JSON.stringify(startResult)}`)
	}
	return startResult.inspectionId
}

// let the person's own model key pay for the Inspections of their Topics
async function setCustomerPayer(userId: string): Promise<void> {
	await db.insert(billingSubscriptions).values({
		userId,
		plan: "enterprise",
		status: "active",
		providerCustomerId: userId,
		providerSubscriptionId: userId,
		inspectionPayer: "customer",
	})
}

async function loadSavedModel(topicId: string): Promise<string | undefined> {
	const [repositoryRow] = await db
		.select({ inspectionModel: inspectionRepositories.inspectionModel })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	return repositoryRow?.inspectionModel
}
