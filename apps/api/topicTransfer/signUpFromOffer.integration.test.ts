// a person without an account, on a disposable database.
// the person signs up from an offer's page, confirms the email and takes the Inspections over on the same page
import { expect, spyOn } from "bun:test"
import { toInvitePath } from "@carlnotes/contracts/seo"
import { GATE_COOKIE_NAME } from "@carlnotes/contracts/signupGate"
import { db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { auth } from "../auth"
import { signGateToken } from "../signupGate"
import { offerInspections, sendOfferAnswer, withOfferedRepository } from "./topicTransferTestFixtures"
import { readTransferPage } from "./transferPage"

setUpInspectionRecoveryTests()

isolatedDatabaseTest(
	"a person signs up from an offer, confirms their email and comes back to take the inspections over",
	async () => {
		spyOn(litellmProxy, "provisionLiteLLMKey").mockResolvedValue("test-key")
		const recipientEmail = `new-owner-${crypto.randomUUID()}@example.com`
		await withOfferedRepository(async (offeredRepository) => {
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { email: recipientEmail },
				inspectionKinds: ["performance", "security"],
			})
			const transferPagePath = toInvitePath(offerToken)
			try {
				// read the page as a visitor, and then sign up with the offer's address
				expect((await readTransferPage({ offerToken, userId: null }))?.pageReader).toBe("visitor")
				const { user: newUser } = await auth.api.signUpEmail({
					body: {
						email: recipientEmail,
						password: crypto.randomUUID(),
						name: "New owner",
						callbackURL: transferPagePath,
					},
					headers: new Headers({ cookie: `${GATE_COOKIE_NAME}=${await signGateToken()}` }),
				})

				// the new account opens nothing more until its address is confirmed
				const unverifiedUserPage = await readTransferPage({ offerToken, userId: newUser.id })
				expect(unverifiedUserPage?.pageReader).toBe("unverifiedUser")
				expect(
					unverifiedUserPage?.offeredInspections.find(({ inspectionKind }) => inspectionKind === "security"),
				).toEqual({
					inspectionKind: "security",
					isKeptOpen: false,
					reportCard: null,
				})
				const earlyAcceptOfferResponse = await sendOfferAnswer({
					offerToken,
					userId: newUser.id,
					offerAnswer: "accept",
				})
				expect(earlyAcceptOfferResponse).toEqual({ status: 403, body: { refusal: "notRecipient" } })

				// the link in the email confirms the address and opens the page again
				const verificationEmail = offeredRepository.sentEmails.find(({ emailKind }) => emailKind === "verification")
				const verificationUrl = verificationEmail?.plainTextContent?.match(/https?:\S+verify-email\S+/)?.[0] ?? ""
				const verificationResponse = await auth.handler(new Request(verificationUrl))
				expect(verificationResponse.status).toBe(302)
				expect(verificationResponse.headers.get("location")).toBe(transferPagePath)

				// the page now shows every report card, and one press moves both Inspections
				const recipientPage = await readTransferPage({ offerToken, userId: newUser.id })
				expect(recipientPage?.pageReader).toBe("recipient")
				expect(recipientPage?.offeredInspections.every(({ reportCard }) => reportCard !== null)).toBe(true)
				expect((await sendOfferAnswer({ offerToken, userId: newUser.id, offerAnswer: "accept" })).status).toBe(200)
				const ownTopicRows = await db.select({ id: topics.id }).from(topics).where(eq(topics.ownerId, newUser.id))
				expect(ownTopicRows.map(({ id }) => id).toSorted()).toEqual(
					[
						offeredRepository.topicIdByInspectionKind.performance,
						offeredRepository.topicIdByInspectionKind.security,
					].toSorted(),
				)
			} finally {
				await db.delete(users).where(eq(users.email, recipientEmail))
			}
		})
	},
)
