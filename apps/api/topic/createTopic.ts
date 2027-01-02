// creating a topic with its default Sources and invites

import type { TopicKind } from "@carlnotes/contracts/enums"
import { toTopicKind, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicDraft, UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { type DbTransaction, db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { scans } from "@carlnotes/db/schema/scans"
import { sources, subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { addViewer } from "@carlnotes/db/viewerCounts"
import { topicImageModel } from "@carlnotes/models/topicImageModel"
import { startTopicImageRender } from "@carlnotes/pipeline/topicImages/topicImageRenders"
import { notifyIndexNowOfTopicChange } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { eq } from "drizzle-orm"
import { isAllowed, topicsRemaining } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { startInviteEmails } from "../invite/emails"
import { checkTopicInvitees } from "../invite/userInvites"
import { savePackageSkill, startSkillGuide, verifySkillSave } from "./packageSkill"
import { type PromptVersionOrigin, savePromptVersion } from "./promptVersions"
import {
	attachDraftTeam,
	authorizeNewDailyTopic,
	type DailyFrequencyRejection,
	type PayloadTopicSource,
	startFirstScan,
	toNewSourceRow,
	toResolvedPayloadSources,
	type YoutubeSourceRejection,
} from "./saveHelpers"
import { type ObjectionableRejection, type TermsOutdatedRejection, toTopicSaveRejection } from "./saveTopicGate"
import {
	claimTopicDraftConfirmation,
	readUsedTopicDraft,
	type TopicDraftConfirmationRecord,
} from "./topicDraftConfirmationRecords"

// both creation and editing enforce the same frequency, invitation, and content checks
export type TopicSaveRejection =
	| DailyFrequencyRejection
	| InviteeRejection
	| ObjectionableRejection
	| TermsOutdatedRejection
	| YoutubeSourceRejection

// the outcome of a topic creation request
export type CreateTopicResult =
	| { status: "created"; id: string; team?: Awaited<ReturnType<typeof attachDraftTeam>> | null }
	| { status: "confirmationUsed" }
	| { status: "quota" }
	| TopicSaveRejection

// a save stopped by its invitee list: a recipient who is not accepting invites, or the sender's invite limit
type InviteeRejection = { status: "inviteeRejected"; email: string } | { status: "inviteLimit" }

// the editor's topic fields. without a value the podcast is on, and the kind of the Topic decides the max findings.
// only code names a kind, and a package makes the Topic a Skill
type CreateTopicPayload = Omit<UpdateTopicPayload, "sources" | "maxTopicFindings"> &
	Partial<Pick<UpdateTopicPayload, "maxTopicFindings">> &
	Pick<TopicDraft, "isPodcastEnabled"> & { sources: PayloadTopicSource[]; draftTeamId?: string; topicKind?: TopicKind }

/**
 * Creates a topic for the user with its invites and sources, enforcing the topic limit.
 */
export async function createTopic(
	userId: string,
	payload: CreateTopicPayload,
	analyticsProperties: AnalyticsProperties,
	// where the first prompt version is saved from. the editor unless a topic tool says otherwise
	promptVersionOrigin: PromptVersionOrigin = "editor",
	confirmationRecord?: TopicDraftConfirmationRecord,
): Promise<CreateTopicResult> {
	// a successful retry returns its owned Topic even after the original creation filled the owner's quota
	const usedTopicDraft = confirmationRecord && (await readUsedTopicDraft(db, userId, confirmationRecord))
	if (usedTopicDraft) {
		return usedTopicDraft
	}
	// enforce the topic limit and user role before writing anything.
	if (!(await isAllowed(userId, "topic:create"))) {
		return (confirmationRecord && (await readUsedTopicDraft(db, userId, confirmationRecord))) || { status: "quota" }
	}

	// Validate the package before any source or model calls.
	await verifySkillSave(userId, payload)
	// check if a topic asking for a daily frequency can fit under the plan's daily topic limit
	const dailyFrequency = await authorizeNewDailyTopic(userId, payload)
	if (dailyFrequency) {
		return dailyFrequency
	}

	// a topic other people read is checked before anything is written
	const { name, prompt, tags, frequency, scheduledTime, scheduledDayOfWeek, visibility } = payload
	// use the default max findings of the Topic's kind if the payload has none
	const { maxTopicFindings = toTopicKindDefinition(payload).defaultMaxTopicFindings } = payload
	const topicSaveRejection = await toTopicSaveRejection({
		name,
		prompt,
		tags,
		visibility,
		subjectId: userId,
		userId,
	})
	if (topicSaveRejection) {
		return topicSaveRejection
	}

	// the deduped invite emails, shared by the insert inside the transaction and the emails after it
	const inviteEmails = [...new Set(payload.inviteEmails)]
	// each invitee resolves to an account and passes their invite-access setting before anything writes
	const inviteeCheck = await checkTopicInvitees(userId, null, inviteEmails)
	if (inviteeCheck.status !== "ok") {
		return inviteeCheck
	}

	// each new YouTube Source resolves to the id its ingester reads, and a value that names nothing is rejected
	const resolvedSources = await toResolvedPayloadSources(payload.sources)
	if (resolvedSources.status !== "resolved") {
		return resolvedSources
	}
	const { podcastNames } = resolvedSources

	// one transaction writes the topic and everything that belongs to it
	const creationResult = await db.transaction(async (transaction) => {
		// authorize distinct drafts against the same owner slot, and replay identical confirmations before checking limits
		const creationRejection = await guardTopicCreation(transaction, userId, payload, confirmationRecord)
		if (creationRejection) {
			return creationRejection
		}
		// consume the preview atomically with every write. Only one caller starts the new Topic's first Scan.
		const id = crypto.randomUUID()
		const earlierTopicDraft =
			confirmationRecord && (await claimTopicDraftConfirmation(transaction, userId, confirmationRecord, id))
		if (earlierTopicDraft) {
			return earlierTopicDraft
		}
		// insert the topic row owned by the user
		const [topic] = await transaction
			.insert(topics)
			.values({
				id,
				ownerId: userId,
				name,
				prompt,
				tags,
				frequency,
				scheduledTime,
				scheduledDayOfWeek,
				scheduledWeekOfMonth: payload.scheduledWeekOfMonth,
				scheduledTimeZone: payload.scheduledTimeZone,
				visibility,
				maxTopicFindings,
				isPodcastEnabled: payload.isPodcastEnabled,
				topicKind: payload.topicKind,
			})
			.returning()
		if (!topic) {
			throw new Error("failed to create topic")
		}

		// Roll back both records if another Topic already owns this package.
		if (payload.packageSkill !== undefined) {
			await savePackageSkill(transaction, id, userId, payload, true)
		}
		// save the first prompt version
		await savePromptVersion(transaction, { topicId: topic.id, prompt, userId, origin: promptVersionOrigin })

		// the owner subscribes to their own topic, so its deliveries reach them like any other subscriber
		await transaction.insert(subscriptions).values({ topicId: topic.id, subscriberUserId: userId })

		// insert the invites, each with the account its address resolved to
		if (inviteEmails.length > 0) {
			await transaction.insert(invites).values(
				inviteEmails.map((email) => ({
					topicId: topic.id,
					email,
					invitedUserId: inviteeCheck.invitedUserIdByEmail.get(email) ?? null,
					invitedByUserId: userId,
				})),
			)
		}

		// insert the new sources. a create payload never includes kept ids
		const newSources = resolvedSources.payloadSources.flatMap((topicSource) =>
			"id" in topicSource ? [] : [topicSource],
		)
		if (newSources.length > 0) {
			await transaction
				.insert(sources)
				.values(newSources.map((topicSource) => toNewSourceRow(topic.id, topicSource, podcastNames)))
		}

		// open the first scan as running, so the new topic page shows a scan already under way
		const [firstScan] = await transaction.insert(scans).values({ topicId: topic.id, ownerId: userId }).returning()

		// add the topic to the team that the draft names
		const attachedTeam = payload.draftTeamId
			? await attachDraftTeam(transaction, userId, payload.draftTeamId, topic.id)
			: null
		return { topicId: topic.id, firstScan, team: attachedTeam }
	})

	// return a rejection or the Topic that an earlier request created
	if ("status" in creationResult) {
		return creationResult
	}
	const { topicId, firstScan } = creationResult

	// screen the url Sources that this topic was created with, then start the first Scan,
	// or mark the first Scan failed if the owner's key budget is spent
	startFirstScan(topicId, firstScan, userId).catch((error) => {
		console.error(`could not start first scan for topic ${topicId}`, error)
		reportError(error, "first-scan", { topicId, userId })
	})

	// read the package's guide at once
	startSkillGuide(topicId, payload)

	// draw the topic's image on the owner's budget, without delaying the response. the drawn covers show until it lands
	startTopicImageRender({ topicId, userId, kind: "create", model: topicImageModel() }).catch((error) => {
		console.error(`could not start the image render for topic ${topicId}`, error)
		reportError(error, "topic-image", { topicId, userId })
	})

	// count the owner as the topic's first viewer
	void addViewer({ kind: "topic", id: topicId }, toUserViewerElement(userId))

	// email the invitations without delaying the topic created response
	startInviteEmails({ id: topicId, name, ownerId: userId }, inviteEmails)

	// tell IndexNow about a public topic that was created
	notifyIndexNowOfTopicChange({ savedTopic: { id: topicId, name, visibility }, previousTopic: null })

	// track the topic creation event
	trackEvent("topic_created", userId, {
		...analyticsProperties,
		topicId,
		origin: promptVersionOrigin,
		topicKind: toTopicKind(payload),
	})
	return { status: "created", id: topicId, team: creationResult.team }
}

// every creator uses this lock, including browser and signed draft requests racing for the final plan slot
async function guardTopicCreation(
	transaction: DbTransaction,
	userId: string,
	payload: CreateTopicPayload,
	confirmationRecord?: TopicDraftConfirmationRecord,
): Promise<CreateTopicResult | null> {
	await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update")
	// a retried confirmation returns the Topic it already created
	const usedTopicDraft = confirmationRecord && (await readUsedTopicDraft(transaction, userId, confirmationRecord))
	if (usedTopicDraft) {
		return usedTopicDraft
	}
	// a new Topic needs a Topic left on the plan
	if ((await topicsRemaining(userId, transaction)) <= 0) {
		return { status: "quota" }
	}
	return authorizeNewDailyTopic(userId, payload, undefined, transaction)
}
