// who still reads an Inspection after a takeover, through every route, document and reading tool of the api.
// the former owner is an admin in every test, because only an admin can offer an Inspection
import { expect } from "bun:test"
import type { ActivityResponse } from "@carlnotes/contracts/activity"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { Invite } from "@carlnotes/contracts/invites"
import { db } from "@carlnotes/db"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { apiRoute } from "../api"
import { signInAs, toJsonRequest } from "../testSession"
import { loadTestReadIds, readEveryRouteAndTool, type TestReadIds, toReadNamesWithText } from "./apiReadTestFixtures"
import {
	dumpRowsWithIds,
	FIXTURE_INSPECTION_FINDING_MECHANISM,
	loadInspectionId,
	PODCAST_EPISODE_TITLE,
	type TopicHistory,
	toChangedTableNames,
	withTopicHistory,
} from "./topicHistoryTestFixtures"
import {
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubInstalledRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the texts of an Inspection to look for in every read.
// the draft and the note belong to the former owner
const TOPIC_NAME = "Order desk check"
const INSPECTION_TEXTS = {
	topicName: TOPIC_NAME,
	inspectionFinding: FIXTURE_INSPECTION_FINDING_MECHANISM,
	podcastEpisode: PODCAST_EPISODE_TITLE,
	topicPost: "What we fixed",
	comment: "Good read",
	topicPostDraft: "A draft",
	note: "My note",
	publicRepositoryName: "sample/fixture",
	privateRepositoryName: "secret-shop",
}
type ReadNamesByText = Record<keyof typeof INSPECTION_TEXTS, string[]>

// the texts that the searches look for, one of each kind of row that a search returns
const SEARCH_TEXTS = [
	FIXTURE_INSPECTION_FINDING_MECHANISM,
	TOPIC_NAME,
	PODCAST_EPISODE_TITLE,
	INSPECTION_TEXTS.topicPost,
] as const

// the reads of a stranger, which show no text of the Inspection
const NO_READ_NAMES: ReadNamesByText = {
	topicName: [],
	inspectionFinding: [],
	podcastEpisode: [],
	topicPost: [],
	comment: [],
	topicPostDraft: [],
	note: [],
	publicRepositoryName: [],
	privateRepositoryName: [],
}

// the reads that tell a person without an invite the name of an invite Topic, and no other of its texts
const INVITE_NOTICE_READ_NAMES = [
	"/api/topics/:id",
	"/api/topics/:id/scans",
	"/api/topics/:id/related-topics",
	"/api/topics/:id/episodes/:season/:episodeNumber",
]

// the reads that tell a former owner which public repository's Inspection they handed over
const PUBLIC_REPOSITORY_OFFER_READ_NAMES = {
	transferNoticeReadNames: ["/api/badges"],
	offerListReadNames: ["read_activity"],
}

// the admin console lists every Topic of a person and of a Team by name
const ADMIN_CONSOLE_READ_NAMES = ["/api/admin/users/:id/topics", "/api/admin/teams/:id/topics"]

// an Inspection after its takeover, in a Team of its new owner
type TakenOverInspection = {
	topicId: string
	formerOwnerId: string
	nextOwnerId: string
	topicHistory: TopicHistory
	// the ids that the reads ask for, with the former owner's profile and Team or with the new owner's
	formerOwnerReadIds: TestReadIds
	nextOwnerReadIds: TestReadIds
}

// hand over an Inspection with its whole history.
// the Topic is an invite Topic, because such a Topic shows its name to a person without an invite
async function withTakenOverInspection(
	{ inspectionKind, isPrivateRepository }: { inspectionKind: InspectionKind; isPrivateRepository: boolean },
	runTest: (takenOverInspection: TakenOverInspection) => Promise<void>,
): Promise<void> {
	await withOfferedRepository(async (offeredRepository) => {
		// the Inspection of the former owner with everything that belongs to it
		const { senderUserId: formerOwnerId, topicIdByInspectionKind, addUser } = offeredRepository
		const topicId = topicIdByInspectionKind[inspectionKind]
		const topicHistoryOptions = {
			topicId,
			inspectionId: await loadInspectionId(topicId),
			ownerId: formerOwnerId,
			addUser,
		}
		await withTopicHistory(topicHistoryOptions, async (topicHistory) => {
			// open the Topic for invited people
			await db.update(topics).set({ name: TOPIC_NAME, visibility: "invite" }).where(eq(topics.id, topicId))

			// give both owners their own access to a private repository
			const nextOwnerId = await addUser()
			if (isPrivateRepository) {
				await storeAsPrivateRepository({ topicId, githubGrantId: await seedGitHubGrant(formerOwnerId) })
				await seedGitHubGrant(nextOwnerId)
				stubInstalledRepositoryReader()
			}

			// take the Inspection over
			const offerRecipient = { userId: nextOwnerId }
			const offerToken = await offerInspections(offeredRepository, {
				recipient: offerRecipient,
				inspectionKinds: [inspectionKind],
			})
			const formerOwnerReadIds = await loadTestReadIds({ topicId, ownerId: formerOwnerId, offerToken, topicHistory })
			const { status: acceptOfferStatus } = await sendOfferAnswer({
				offerToken,
				userId: nextOwnerId,
				offerAnswer: "accept",
			})
			expect(acceptOfferStatus).toBe(200)

			// put the Topic into a Team of the new owner, and delete the Team also after a failed test
			const teamId = crypto.randomUUID()
			await db.insert(teams).values({ id: teamId, name: `Team ${teamId}` })
			try {
				await db.insert(teamMembers).values({ teamId, userId: nextOwnerId, role: "leader" })
				await db.update(topics).set({ teamId }).where(eq(topics.id, topicId))

				// run the test with both people's profiles and Teams
				const nextOwnerReadIds = { ...formerOwnerReadIds, profileUserId: nextOwnerId, teamId }
				await runTest({ topicId, formerOwnerId, nextOwnerId, topicHistory, formerOwnerReadIds, nextOwnerReadIds })
			} finally {
				await db.delete(teams).where(eq(teams.id, teamId))
			}
		})
	})
}

// read the whole api as one person, and return where each text of the Inspection shows
async function findReadNamesByText(userId: string | null, testReadIds: TestReadIds): Promise<ReadNamesByText> {
	const testReads = await readEveryRouteAndTool({ userId, testReadIds, searchTexts: [...SEARCH_TEXTS] })
	return Object.fromEntries(
		Object.entries(INSPECTION_TEXTS).map(([textName, inspectionText]) => [
			textName,
			toReadNamesWithText(testReads, inspectionText),
		]),
	) as ReadNamesByText
}

// one write to the api
type ApiWrite = [requestMethod: string, requestPath: string, requestPayload: object]

// send a write as the signed-in person
async function sendApiWrite([requestMethod, requestPath, requestPayload]: ApiWrite): Promise<Response> {
	return apiRoute.request(requestPath, toJsonRequest(requestPayload, requestMethod))
}

// whether the api refused a write. a batch of a Team's changes returns 200 and names the first refused change
async function isApiWriteRefused(apiWrite: ApiWrite): Promise<boolean> {
	const apiWriteResponse = await sendApiWrite(apiWrite)
	return (
		apiWriteResponse.status === 403 ||
		apiWriteResponse.status === 404 ||
		Boolean((await apiWriteResponse.json()).rejection)
	)
}

// a person's Activity, as the person or an admin gets it
async function readActivity(userId: string): Promise<ActivityResponse> {
	const activityResponse = await apiRoute.request(`/api/activity?userId=${userId}`)
	return (await activityResponse.json()) as ActivityResponse
}

// the username that an invite names
async function loadUsername(userId: string): Promise<string> {
	const [userRow] = await db.select({ username: users.username }).from(users).where(eq(users.id, userId))
	return userRow?.username ?? ""
}

// every write that would show a person the Inspection, let the person in again or change the Inspection
function toFormerOwnerWrites(
	{ topicId, formerOwnerReadIds, topicHistory }: TakenOverInspection,
	formerOwnerUsername: string,
): ApiWrite[] {
	const topicPath = `/api/topics/${topicId}`
	const inspectionFindingPath = `${topicPath}/inspection-findings/${formerOwnerReadIds.inspectionFindingId}`
	const teamTopicsPath = `/api/teams/${topicHistory.sharedTeamId}/topics`

	// the fields that a save of the whole Topic needs
	const scheduleFields = { frequency: "daily", scheduledTime: "09:00", scheduledDayOfWeek: "monday" }
	const topicFields = { name: "Mine again", prompt: "All of it", visibility: "public", tags: [], sources: [] }
	return [
		// an invite, a follow, a podcast address, a Team or an offer
		["POST", `${topicPath}/invites`, { source: "copy-link" }],
		["POST", `${topicPath}/invites/user`, { username: formerOwnerUsername }],
		["POST", `${topicPath}/subscription`, { isSubscribed: true }],
		["POST", `${topicPath}/podcast-feed/reset`, {}],
		["POST", teamTopicsPath, { topicId }],
		["PATCH", teamTopicsPath, { changes: [{ topicId, action: "add" }] }],
		["POST", `${topicPath}/transfer`, { topicIds: [topicId], recipient: { email: "sam@example.com" } }],
		// the settings and the next Inspection
		["PATCH", topicPath, { ...topicFields, ...scheduleFields, maxTopicFindings: 20, inviteEmails: [] }],
		[
			"PATCH",
			`${topicPath}/schedule`,
			{ ...scheduleFields, scheduledTimeZone: "America/New_York", scheduleVersion: 1 },
		],
		["PUT", `${topicPath}/repository/module-paths`, { inspectionModel: "anthropicStandard" }],
		["POST", `${topicPath}/inspections/estimate`, {}],
		["POST", `${topicPath}/inspections`, {}],
		// the Inspection's findings, and texts on the Topic's page
		["POST", `${inspectionFindingPath}/dismiss`, { issueDismissalReason: "wontFix" }],
		["POST", `${inspectionFindingPath}/mark-fixed`, {}],
		["POST", `${inspectionFindingPath}/rating`, { rating: "up" }],
		["POST", `${topicPath}/topic-posts`, {}],
		["POST", `${topicPath}/notes`, { name: "Another note", visibility: "private" }],
		["POST", `${topicPath}/chat`, { message: "What did you find?" }],
	]
}

for (const { inspectionKind, isPrivateRepository, caseTitle } of [
	{ inspectionKind: "security", isPrivateRepository: false, caseTitle: "a Security Inspection" },
	{ inspectionKind: "performance", isPrivateRepository: true, caseTitle: "an Inspection of a private repository" },
] as const) {
	isolatedDatabaseTest(
		`${caseTitle} closes for its former owner and for every follower`,
		async () => {
			await withTakenOverInspection({ inspectionKind, isPrivateRepository }, async (takenOverInspection) => {
				const { topicId, formerOwnerId, nextOwnerId, topicHistory, formerOwnerReadIds, nextOwnerReadIds } =
					takenOverInspection
				// a private repository's Topic doesn't even show its name to a person without an invite
				const strangerReadNames = { ...NO_READ_NAMES, topicName: isPrivateRepository ? [] : INVITE_NOTICE_READ_NAMES }
				for (const userId of [topicHistory.subscriberId, topicHistory.teamMemberId, null]) {
					expect(await findReadNamesByText(userId, formerOwnerReadIds)).toEqual(strangerReadNames)
					expect(await findReadNamesByText(userId, nextOwnerReadIds)).toEqual(strangerReadNames)
				}

				// the former owner keeps three Inspections of the public repository, and their agent lists the offer.
				// the admin console lists the new owner's Topics, and a notice stays until the offer's page is read
				const offerReadNames = isPrivateRepository
					? { transferNoticeReadNames: [], offerListReadNames: [] }
					: PUBLIC_REPOSITORY_OFFER_READ_NAMES
				const repositoryReadNames = ["/api/billing/repositories", ...offerReadNames.offerListReadNames]
				const formerOwnerReadNames = { ...strangerReadNames, publicRepositoryName: repositoryReadNames }
				expect(await findReadNamesByText(formerOwnerId, formerOwnerReadIds)).toEqual({
					...formerOwnerReadNames,
					publicRepositoryName: [...offerReadNames.transferNoticeReadNames, ...repositoryReadNames],
				})
				expect(await findReadNamesByText(formerOwnerId, nextOwnerReadIds)).toEqual({
					...formerOwnerReadNames,
					topicName: [...strangerReadNames.topicName, ...ADMIN_CONSOLE_READ_NAMES],
				})
				const nextOwnerActivity = await readActivity(nextOwnerId)
				expect(nextOwnerActivity.topics).toMatchObject([{ name: TOPIC_NAME, latestPodcastEpisode: null }])

				// both private podcast addresses are gone.
				// no write of the former owner opens the Topic again or changes a row
				expect(await db.select().from(podcastFeedTokens).where(eq(podcastFeedTokens.topicId, topicId))).toEqual([])
				const rowsBeforeChange = await dumpRowsWithIds([topicId])
				for (const apiWrite of toFormerOwnerWrites(takenOverInspection, await loadUsername(formerOwnerId))) {
					expect([...apiWrite, await isApiWriteRefused(apiWrite)]).toEqual([...apiWrite, true])
				}
				expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange: await dumpRowsWithIds([topicId]) })).toEqual([])

				// the same reads show the new owner every text, except what the former owner wrote for themselves
				const {
					topicPostDraft: draft,
					note,
					publicRepositoryName,
					privateRepositoryName,
					...sharedReadNames
				} = await findReadNamesByText(nextOwnerId, nextOwnerReadIds)
				expect({ draft, note }).toEqual({ draft: [], note: [] })
				expect(isPrivateRepository ? publicRepositoryName : privateRepositoryName).toEqual([])
				for (const readNames of Object.values(sharedReadNames)) {
					expect(readNames).not.toEqual([])
				}
			})
		},
		30_000,
	)
}

isolatedDatabaseTest(
	"the new owner invites the former owner to a Security Inspection again",
	async () => {
		const inspectionOptions = { inspectionKind: "security", isPrivateRepository: false } as const
		await withTakenOverInspection(
			inspectionOptions,
			async ({ topicId, formerOwnerId, nextOwnerId, formerOwnerReadIds }) => {
				signInAs(nextOwnerId)
				const formerOwnerUsername = await loadUsername(formerOwnerId)
				const inviteResponse = await sendApiWrite([
					"POST",
					`/api/topics/${topicId}/invites/user`,
					{ username: formerOwnerUsername },
				])
				const { invite } = (await inviteResponse.json()) as { invite: Invite }

				// the invite opens nothing until the former owner accepts it
				expect((await findReadNamesByText(formerOwnerId, formerOwnerReadIds)).inspectionFinding).toEqual([])
				expect((await sendApiWrite(["POST", `/api/invites/${invite.id}/accept`, {}])).status).toBe(200)

				// the accepted invite opens the report, the podcast episode, and the former owner's own draft and note
				const { inspectionFinding, podcastEpisode, topicPostDraft, note } = await findReadNamesByText(
					formerOwnerId,
					formerOwnerReadIds,
				)
				expect(inspectionFinding).toContain("/api/topics/:id/inspection-findings")
				expect(podcastEpisode).toContain("/api/episodes/:id")
				expect(topicPostDraft).toContain("/api/topics/:id/topic-posts")
				expect(note).toEqual(["/api/topics/:id/notes"])
			},
		)
	},
	30_000,
)

isolatedDatabaseTest(
	"an Inspection of a public repository stays open for its former owner until the new owner removes them",
	async () => {
		const inspectionOptions = { inspectionKind: "performance", isPrivateRepository: false } as const
		await withTakenOverInspection(inspectionOptions, async (takenOverInspection) => {
			const { topicId, formerOwnerId, nextOwnerId, topicHistory, formerOwnerReadIds } = takenOverInspection

			// both still read the report and hear its podcast episode
			for (const userId of [formerOwnerId, topicHistory.subscriberId]) {
				const { inspectionFinding, podcastEpisode } = await findReadNamesByText(userId, formerOwnerReadIds)
				expect(inspectionFinding).toContain("read_inspection_findings")
				expect(podcastEpisode).toContain("/api/episodes/:id")
			}

			// the new owner finds the former owner's invite among the sent invites, and removes the former owner
			signInAs(nextOwnerId)
			const { invites: sentInvites } = await readActivity(nextOwnerId)
			const formerOwnerInvite = sentInvites.find(({ invitee }) => invitee?.userId === formerOwnerId)
			const removeInvitePayload = { inviteId: formerOwnerInvite?.inviteId }
			expect((await sendApiWrite(["DELETE", `/api/topics/${topicId}/invite`, removeInvitePayload])).status).toBe(200)

			// the former owner can't open the Topic or what they wrote on it, and the follower still opens the Topic
			expect(await findReadNamesByText(formerOwnerId, formerOwnerReadIds)).toEqual({
				...NO_READ_NAMES,
				topicName: INVITE_NOTICE_READ_NAMES,
				publicRepositoryName: ["/api/billing/repositories", ...PUBLIC_REPOSITORY_OFFER_READ_NAMES.offerListReadNames],
			})
			expect((await findReadNamesByText(topicHistory.subscriberId, formerOwnerReadIds)).inspectionFinding).toContain(
				"read_inspection_findings",
			)
		})
	},
	30_000,
)
