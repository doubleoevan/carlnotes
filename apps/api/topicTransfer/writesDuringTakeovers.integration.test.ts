// writes that a person could make before a takeover and that arrive during it, on a disposable database.
// no such write lets a former reader in again or changes what belongs to the next owner
import { expect, spyOn } from "bun:test"
import { TERMS_VERSION } from "@carlnotes/contracts/terms"
import { updateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { toDeviceProperties } from "@carlnotes/contracts/userAgent"
import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { signUnsubscribeToken } from "@carlnotes/emails/unsubscribe"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { and, eq, isNull } from "drizzle-orm"
import { Hono } from "hono"
import { apiRoute } from "../api"
import type { AnalyticsProperties } from "../currentUser"
import { reportRouteError } from "../reportRouteError"
import { createTeam } from "../team/createTeam"
import { deleteTeam } from "../team/deleteTeam"
import { joinTeam, removeTeamMember } from "../team/members"
import { removeTopicFromTeam } from "../team/teams"
import { signInAs, toJsonRequest } from "../testSession"
import { updateTopicFields } from "../tool/topicTools"
import { updateTopic } from "../topic/updateTopic"
import { unsubscribe } from "../unsubscribe"
import { sendRequestDuringTakeover } from "./pausedTakeoverTestFixtures"
import { loadInspectionId, type TopicHistory, withTopicHistory } from "./topicHistoryTestFixtures"
import { offerInspections, withOfferedRepository } from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the error that a late write gets
const OWNER_CHANGED_TEXT = "This Topic has a new owner or is gone. Load the page again."

// another schedule than the fixture's
const CHANGED_SCHEDULE_FIELDS = {
	frequency: "daily",
	scheduledTime: "07:45",
	scheduledDayOfWeek: "friday",
	scheduledTimeZone: "America/New_York",
}

// a Security Inspection with its history and an offer for the next owner
type OfferedSecurityInspection = {
	topicId: string
	formerOwnerId: string
	nextOwnerId: string
	inviteeUsername: string
	topicHistory: TopicHistory
	offerToken: string
	addUser: () => Promise<string>
}

// offer a Security Inspection that invited people can open
async function withOfferedSecurityInspection(
	runTest: (offeredInspection: OfferedSecurityInspection) => Promise<void>,
): Promise<void> {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId: formerOwnerId, topicIdByInspectionKind, addUser } = offeredRepository
		const topicId = topicIdByInspectionKind.security
		const topicHistoryOptions = {
			topicId,
			inspectionId: await loadInspectionId(topicId),
			ownerId: formerOwnerId,
			addUser,
		}
		await withTopicHistory(topicHistoryOptions, async (topicHistory) => {
			// open the Topic for invited people, and delete the former owner's link, so the next link is a new row
			const openTopicFields = { visibility: "invite" as const, prompt: "Inspect the repository" }
			await db.update(topics).set(openTopicFields).where(eq(topics.id, topicId))
			await db.delete(invites).where(and(eq(invites.topicId, topicId), isNull(invites.email)))

			// add the next owner, and somebody whom the former owner could invite
			const nextOwnerId = await addUser()
			const inviteeId = await addUser()
			const [inviteeRow] = await db.select({ username: users.username }).from(users).where(eq(users.id, inviteeId))
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["security"],
			})
			const inviteeUsername = inviteeRow?.username ?? ""
			await runTest({ topicId, formerOwnerId, nextOwnerId, inviteeUsername, topicHistory, offerToken, addUser })
		})
	})
}

// send a write to the api with the server's own error handler
async function sendApiWrite(
	userId: string,
	[requestMethod, requestPath, requestPayload]: [method: string, path: string, payload: object],
): Promise<{ status: number; body: object }> {
	signInAs(userId)
	const testServer = new Hono().route("/", apiRoute).onError(reportRouteError)
	const apiWriteResponse = await testServer.request(requestPath, toJsonRequest(requestPayload, requestMethod))
	return { status: apiWriteResponse.status, body: (await apiWriteResponse.json()) as object }
}

// who can open a Topic, and the settings that its page shows
async function loadTopicAccess(topicId: string): Promise<object> {
	const [topicRow] = await db
		.select({
			ownerId: topics.ownerId,
			teamId: topics.teamId,
			name: topics.name,
			visibility: topics.visibility,
			scheduledTime: topics.scheduledTime,
		})
		.from(topics)
		.where(eq(topics.id, topicId))

	// the followers
	const subscriberRows = await db
		.select({ userId: subscriptions.subscriberUserId })
		.from(subscriptions)
		.where(eq(subscriptions.topicId, topicId))

	// the invites and the Teams that show the Topic
	const inviteRows = await db.select({ token: invites.token }).from(invites).where(eq(invites.topicId, topicId))
	const teamTopicRows = await db
		.select({ teamId: teamTopics.teamId })
		.from(teamTopics)
		.where(eq(teamTopics.topicId, topicId))
	return { ...topicRow, subscriberIds: subscriberRows.map(({ userId }) => userId), inviteRows, teamTopicRows }
}

// send one late write, and expect only the access that the takeover leaves. return what the write returned
async function expectOnlyNextOwnerAccess(
	offeredInspection: OfferedSecurityInspection,
	sendRequest: () => Promise<unknown>,
): Promise<unknown> {
	const { topicId, nextOwnerId, offerToken } = offeredInspection
	const [topicRowBeforeTakeover] = await db.select().from(topics).where(eq(topics.id, topicId))
	const sendRequestResult = await sendRequestDuringTakeover({ offerToken, nextOwnerId, sendRequest })
	expect(await loadTopicAccess(topicId)).toEqual({
		ownerId: nextOwnerId,
		teamId: null,
		name: topicRowBeforeTakeover?.name,
		visibility: "invite",
		scheduledTime: topicRowBeforeTakeover?.scheduledTime,
		subscriberIds: [nextOwnerId],
		inviteRows: [],
		teamTopicRows: [],
	})
	return sendRequestResult
}

for (const { caseTitle, toApiWrite, writeSender = "formerOwner", expectedError = OWNER_CHANGED_TEXT } of [
	{
		caseTitle: "a follow by the former owner",
		toApiWrite: ({ topicId }) => ["POST", `/api/topics/${topicId}/subscription`, { isSubscribed: true }],
	},
	{
		caseTitle: "a follow by a follower",
		writeSender: "follower",
		toApiWrite: ({ topicId }) => ["POST", `/api/topics/${topicId}/subscription`, { isSubscribed: true }],
	},
	{
		caseTitle: "an invite link",
		toApiWrite: ({ topicId }) => ["POST", `/api/topics/${topicId}/invites`, { source: "share-sheet" }],
	},
	{
		caseTitle: "an invite for a person",
		toApiWrite: ({ topicId, inviteeUsername }) => [
			"POST",
			`/api/topics/${topicId}/invites/user`,
			{ username: inviteeUsername },
		],
	},
	{
		// the calendar names the version of the schedule that it shows
		caseTitle: "a schedule from the calendar",
		expectedError: "conflict",
		toApiWrite: ({ topicId }) => [
			"PATCH",
			`/api/topics/${topicId}/schedule`,
			{ ...CHANGED_SCHEDULE_FIELDS, scheduleVersion: 0 },
		],
	},
] as {
	caseTitle: string
	writeSender?: "formerOwner" | "follower"
	expectedError?: string
	toApiWrite: (offeredInspection: OfferedSecurityInspection) => [method: string, path: string, payload: object]
}[]) {
	isolatedDatabaseTest(`${caseTitle} during a takeover changes nothing`, async () => {
		await withOfferedSecurityInspection(async (offeredInspection) => {
			const { formerOwnerId, topicHistory } = offeredInspection
			const writeSenderUserId = writeSender === "follower" ? topicHistory.subscriberId : formerOwnerId
			const apiWriteResponse = await expectOnlyNextOwnerAccess(offeredInspection, () =>
				sendApiWrite(writeSenderUserId, toApiWrite(offeredInspection)),
			)
			expect(apiWriteResponse).toEqual({ status: 409, body: { error: expectedError } })
		})
	})
}

// what a former reader or the former owner can take back. the takeover has ended it too, and both of them go through
for (const { title, sendRequest, expectedResult } of [
	{
		title: "an unfollow",
		sendRequest: ({ topicId, topicHistory }) =>
			sendApiWrite(topicHistory.subscriberId, ["POST", `/api/topics/${topicId}/subscription`, { isSubscribed: false }]),
		expectedResult: { status: 200, body: { ok: true } },
	},
	{
		title: "a deleted subscription",
		sendRequest: ({ topicId, topicHistory }) =>
			sendApiWrite(topicHistory.subscriberId, ["DELETE", `/api/topics/${topicId}/subscription`, {}]),
		expectedResult: { status: 200, body: { ok: true } },
	},
	{
		title: "an email's unsubscribe link",
		sendRequest: async ({ topicId, topicHistory }) =>
			unsubscribe(await signUnsubscribeToken({ topicId, userId: topicHistory.subscriberId }), {
				entryPoint: "one-click",
				deviceProperties: toDeviceProperties(undefined),
			}),
		expectedResult: { kind: "topic" },
	},
	{
		title: "a member who leaves its Team",
		sendRequest: ({ topicHistory: { teamMemberId, owningTeamId } }) =>
			removeTeamMember(teamMemberId, owningTeamId, teamMemberId),
		expectedResult: "removed",
	},
	{
		title: "the deletion of a Team that shows it",
		sendRequest: ({ formerOwnerId, topicHistory }) => deleteTeam(formerOwnerId, topicHistory.sharedTeamId),
		expectedResult: { status: "deleted" },
	},
] as {
	title: string
	sendRequest: (offeredInspection: OfferedSecurityInspection) => Promise<unknown>
	expectedResult: object | string
}[]) {
	isolatedDatabaseTest(`${title} during a takeover goes through, and so does the takeover`, async () => {
		// the deletion of a Team also rebuilds the platform's Dashboard
		spyOn(dashboardRebuild, "rebuildPlatformDashboard").mockResolvedValue(undefined)

		// both end, and only the new owner has the Inspection
		await withOfferedSecurityInspection(async (offeredInspection) => {
			const writeResponse = await expectOnlyNextOwnerAccess(offeredInspection, () => sendRequest(offeredInspection))
			expect({ result: writeResponse }).toMatchObject({ result: expectedResult })
		})
	})
}

// what only the owner may delete. the former owner was allowed to a moment before
for (const { title, sendRequest } of [
	{
		title: "the inspection",
		sendRequest: ({ topicId, formerOwnerId }) => sendApiWrite(formerOwnerId, ["DELETE", `/api/topics/${topicId}`, {}]),
	},
	{
		title: "an invite",
		sendRequest: async ({ topicId, formerOwnerId }) => {
			const isWaitingInvite = and(eq(invites.topicId, topicId), isNull(invites.declinedAt))
			const [invite] = await db.select({ inviteId: invites.id }).from(invites).where(isWaitingInvite)
			return sendApiWrite(formerOwnerId, ["DELETE", `/api/topics/${topicId}/invite`, invite ?? {}])
		},
	},
	{
		title: "its place in a Team",
		sendRequest: ({ topicId, formerOwnerId, topicHistory }) =>
			removeTopicFromTeam(formerOwnerId, topicHistory.owningTeamId, topicId).catch((error: Error) => ({
				status: 409,
				body: { error: error.message },
			})),
	},
] as { title: string; sendRequest: (offeredInspection: OfferedSecurityInspection) => Promise<unknown> }[]) {
	isolatedDatabaseTest(`the former owner can't delete ${title} during a takeover`, async () => {
		await withOfferedSecurityInspection(async (offeredInspection) => {
			const writeResponse = await expectOnlyNextOwnerAccess(offeredInspection, () => sendRequest(offeredInspection))
			expect(writeResponse).toEqual({ status: 409, body: { error: OWNER_CHANGED_TEXT } })
		})
	})
}

isolatedDatabaseTest("a save of the Topic form during a takeover invites nobody", async () => {
	await withOfferedSecurityInspection(async (offeredInspection) => {
		// save the form as it was, with one more invite
		const { topicId, formerOwnerId } = offeredInspection
		await db.update(users).set({ termsAcceptedVersion: TERMS_VERSION }).where(eq(users.id, formerOwnerId))
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		const topicFormPayload = updateTopicPayload.parse({
			...topicRow,
			scheduledTime: topicRow?.scheduledTime.slice(0, 5),
			scheduleVersion: undefined,
			packageSkill: undefined,
			sources: [],
			inviteEmails: ["friend@example.com"],
		})
		const updateTopicResult = await expectOnlyNextOwnerAccess(offeredInspection, () =>
			updateTopic(formerOwnerId, topicId, topicFormPayload, {} as AnalyticsProperties).catch(
				(error: Error) => error.message,
			),
		)
		expect(updateTopicResult).toBe(OWNER_CHANGED_TEXT)
	})
})

isolatedDatabaseTest("a new setting during a takeover changes nothing", async () => {
	await withOfferedSecurityInspection(async (offeredInspection) => {
		const { topicId, formerOwnerId } = offeredInspection
		const updateTopicFieldsResult = await expectOnlyNextOwnerAccess(offeredInspection, () =>
			updateTopicFields({
				userId: formerOwnerId,
				topicId,
				topicFields: { name: "Mine again", visibility: "private", scheduledTime: "07:45" },
				promptVersionOrigin: "mcp",
			}).catch((error: Error) => error.message),
		)
		expect(updateTopicFieldsResult).toBe(OWNER_CHANGED_TEXT)
	})
})

isolatedDatabaseTest("a new member of the Topic's Team gets no access during a takeover", async () => {
	await withOfferedSecurityInspection(async (offeredInspection) => {
		// join the Team that owns the Topic, and a Team that only shows it
		const { topicHistory, addUser } = offeredInspection
		const newTeamMemberId = await addUser()
		const joinTeamResults = await expectOnlyNextOwnerAccess(offeredInspection, () =>
			Promise.all(
				[topicHistory.owningTeamId, topicHistory.sharedTeamId].map((teamId) => joinTeam(newTeamMemberId, teamId, null)),
			),
		)
		expect(joinTeamResults).toEqual([true, true])
	})
})

isolatedDatabaseTest("a new Team of the former owner doesn't get the Topic during a takeover", async () => {
	await withOfferedSecurityInspection(async (offeredInspection) => {
		const { topicId, formerOwnerId } = offeredInspection
		const teamPayload = { name: `Team ${crypto.randomUUID()}`, topicIds: [topicId] }
		const createTeamResult = await expectOnlyNextOwnerAccess(offeredInspection, () =>
			createTeam(formerOwnerId, teamPayload),
		)
		expect(createTeamResult).toMatchObject({ status: "created" })
	})
})
