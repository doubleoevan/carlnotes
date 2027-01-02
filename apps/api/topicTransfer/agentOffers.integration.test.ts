// offers of a Topic Transfer for an agent, on a disposable database.
// an agent lists its user's offers, but no tool and no route lets the agent make or answer an offer
import { expect } from "bun:test"
import { toInvitePath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { apiRoute } from "../api"
import type { ToolCaller } from "../mcp/toolCaller"
import { toRegisteredTools, toResultText, toToolHandler, USER } from "../mcp/toolTestFixtures"
import { signInAs } from "../testSession"
import {
	loadOfferRows,
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubInstalledRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the tool caller of a person's agent
function toToolCaller(userId: string): ToolCaller {
	return { ...USER, userId } as ToolCaller
}

// the offers that a person's agent lists
async function listTransferOffers(userId: string): Promise<{ items: Record<string, unknown>[]; totalCount: number }> {
	const toolResult = await toToolHandler("read_activity", toToolCaller(userId))({})
	return (toolResult.structuredContent as { inspectionOffers: never }).inspectionOffers
}

isolatedDatabaseTest("an agent lists an offer for both people with its status, its end date and its page", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance", "security"],
		})
		const expectedOpenOffer = {
			repositoryName: expect.stringContaining("sample/fixture"),
			inspectionKinds: ["performance", "security"],
			status: "open",
			expiresAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
			url: `${SITE_URL}${toInvitePath(offerToken)}`,
		}
		expect(await listTransferOffers(recipientUserId)).toMatchObject({
			items: [{ ...expectedOpenOffer, isSentByCaller: false }],
			totalCount: 1,
		})
		expect(await listTransferOffers(senderUserId)).toMatchObject({
			items: [{ ...expectedOpenOffer, isSentByCaller: true }],
			totalCount: 1,
		})
		expect(await listTransferOffers(await addUser())).toEqual({ items: [], totalCount: 0 })

		// reading the list marks nothing as seen.
		// the recipient's answer changes the offer's status for both people
		expect(
			(await loadOfferRows(offeredRepository.topicIdByInspectionKind.performance)).at(-1)?.recipientSeenAt,
		).toBeNull()
		await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })
		for (const userId of [recipientUserId, senderUserId]) {
			expect((await listTransferOffers(userId)).items).toMatchObject([
				{ status: "accepted", url: expectedOpenOffer.url },
			])
		}
	})
})

isolatedDatabaseTest("an agent reads no name of a private repository before its user proves their access", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		await storeAsPrivateRepository({
			topicId: topicIdByInspectionKind.performance,
			githubGrantId: await seedGitHubGrant(senderUserId),
		})
		await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})
		expect((await listTransferOffers(recipientUserId)).items).toMatchObject([{ status: "open", repositoryName: null }])
		expect((await listTransferOffers(senderUserId)).items[0]?.repositoryName).toContain("acme-labs/secret-shop")

		// the recipient's own GitHub access shows the repository's name
		stubInstalledRepositoryReader()
		await seedGitHubGrant(recipientUserId)
		expect((await listTransferOffers(recipientUserId)).items[0]?.repositoryName).toContain("acme-labs/secret-shop")
	})
})

isolatedDatabaseTest("no tool and no route lets an agent make, accept, decline or withdraw an offer", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const { performance: performanceTopicId, quality: qualityTopicId } = topicIdByInspectionKind
		const recipientUserId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})
		const offerRows = await loadOfferRows(performanceTopicId)

		// the invite tool knows neither the offer's token nor the id of its row
		for (const inviteId of [offerToken, offerRows.at(-1)?.id ?? ""]) {
			for (const isInviteAccepted of [true, false]) {
				const toolResult = await toToolHandler(
					"respond_to_invite",
					toToolCaller(recipientUserId),
				)({ invite_id: inviteId, is_accepted: isInviteAccepted })
				expect(toolResult.isError).toBe(true)
				expect(toResultText(toolResult)).toContain("No invite waiting for you has that id.")
			}
		}

		// only read_activity mentions an offer
		const offerToolNames = [...toRegisteredTools(toToolCaller(senderUserId))]
			.filter(([, { config }]) =>
				/offers of an inspection|transfer|take over|hand over/i.test(config.description ?? ""),
			)
			.map(([toolName]) => toolName)
		expect(offerToolNames).toEqual(["read_activity"])

		// every route reads the person from the session alone, so a bearer token gives an agent nothing
		signInAs(null)
		for (const [requestMethod, requestPath] of [
			["GET", `/api/topics/${performanceTopicId}/transfer`],
			["POST", `/api/topics/${qualityTopicId}/transfer`],
			["DELETE", `/api/topics/${performanceTopicId}/transfer`],
			["POST", `/api/topic-transfers/${offerToken}/estimates`],
			["POST", `/api/topic-transfers/${offerToken}/accept`],
			["POST", `/api/topic-transfers/${offerToken}/decline`],
		] as const) {
			// send a complete request, so that only the missing session can be refused
			const requestBody = JSON.stringify({ topicIds: [qualityTopicId], recipient: { userId: recipientUserId } })
			const agentHeaders = { "content-type": "application/json", authorization: "Bearer agent-token" }
			const agentResponse = await apiRoute.request(requestPath, {
				method: requestMethod,
				headers: agentHeaders,
				body: requestMethod === "POST" ? requestBody : undefined,
			})
			expect([requestMethod, requestPath, agentResponse.status]).toEqual([requestMethod, requestPath, 401])
		}

		// the offer stays as it was, and no other offer was made
		expect(await loadOfferRows(performanceTopicId)).toEqual(offerRows)
		expect(await loadOfferRows(qualityTopicId)).toEqual([])
	})
})
