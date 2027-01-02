// saving an edited topic: the update with its schedule, its invites and Sources, and its changed-field events

import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { type DbTransaction, db } from "@carlnotes/db"
import { assertPersonalSourcesConverted, lockTopicWithSameOwner } from "@carlnotes/db/personalSourcesLocks"
import { invites } from "@carlnotes/db/schema/invites"
import { topics } from "@carlnotes/db/schema/topics"
import { type ReleasedTopicFeaturedOrders, releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import {
	redrawUnpublishedImageFiles,
	unpublishTopicUncheckedImages,
} from "@carlnotes/pipeline/publishedUncheckedImages"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import type { UncheckedImageHashSubject } from "@carlnotes/pipeline/uncheckedImages"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm"
import { isAllowed } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { toStoredInspectionTopicName } from "../inspection/inspectionTopicNames"
import { startInviteEmails } from "../invite/emails"
import { checkTopicInvitees } from "../invite/userInvites"
import type { TopicSaveRejection } from "./createTopic"
import { checkEditFormSettings, type FixedSettingRejection } from "./fixedTopicSettings"
import { toScheduledTimeWithoutSeconds } from "./helpers"
import {
	checkInspectionVisibility,
	type InspectionVisibilityRejection,
	isVisibilityLockedByPause,
} from "./inspectionTopicEdits"
import { savePackageSkill, startSkillGuide, verifySkillSave } from "./packageSkill"
import { savePromptVersion } from "./promptVersions"
import { authorizeNewDailyTopic, startPendingSourceScreens, toResolvedPayloadSources } from "./saveHelpers"
import { toTopicSaveRejection } from "./saveTopicGate"
import { saveEditedTopicScheduleAndPause } from "./saveTopicSchedule"
import { reconcileTopicSources } from "./saveTopicSources"
import { saveSkillTeamLanguage } from "./skillTeam"

// the outcome of a topic edit, where a schedule saved over another writer's is a conflict
export type UpdateTopicResult =
	| { status: "saved" }
	| { status: "scheduleConflict" }
	| { status: "forbidden" }
	| { status: "missing" }
	// the rejections of a fixed setting, of an inspection Topic's visibility, and of the text gate
	| FixedSettingRejection
	| InspectionVisibilityRejection
	| TopicSaveRejection

/**
 * Reconciles an edited Topic's invites: drops the removed emails, makes a re-invited decliner pending again, and
 * inserts the new invites. inviteEmails is null if the saver may not manage invites.
 */
async function reconcileEditedTopicInvites(
	transaction: DbTransaction,
	{
		topicId,
		userId,
		inviteEmails,
		inviteeCheck,
	}: {
		topicId: string
		userId: string
		inviteEmails: string[] | null
		inviteeCheck: { invitedUserIdByEmail: Map<string, string | null>; newInvites: string[]; reinvitedEmails: string[] }
	},
): Promise<void> {
	// drop the removed emails. only invites naming an address are reconciled, and a declined row stays for reputation
	if (inviteEmails) {
		const emailInvites = and(eq(invites.topicId, topicId), isNotNull(invites.email), isNull(invites.declinedAt))
		const staleInviteFilter =
			inviteEmails.length > 0 ? and(emailInvites, notInArray(invites.email, inviteEmails)) : emailInvites
		await transaction.delete(invites).where(staleInviteFilter)
	}

	// an explicitly re-invited decliner becomes pending again: declinedAt clears and invitedAt moves to now
	if (inviteeCheck.reinvitedEmails.length > 0) {
		await transaction
			.update(invites)
			.set({ declinedAt: null, invitedAt: new Date() })
			.where(and(eq(invites.topicId, topicId), inArray(invites.email, inviteeCheck.reinvitedEmails)))
	}

	// insert the newly invited emails, each with the account its address resolved to
	if (inviteeCheck.newInvites.length > 0) {
		await transaction
			.insert(invites)
			.values(
				inviteeCheck.newInvites.map((email) => ({
					topicId,
					email,
					invitedUserId: inviteeCheck.invitedUserIdByEmail.get(email) ?? null,
					invitedByUserId: userId,
				})),
			)
			.onConflictDoNothing()
	}
}

// the refusal of a save that changes a fixed setting of the Topic, or that gives an inspection Topic a visibility it
// can't have
async function checkTopicSettings(
	topic: typeof topics.$inferSelect,
	topicPayload: UpdateTopicPayload,
): Promise<FixedSettingRejection | InspectionVisibilityRejection | null> {
	return (
		(await checkEditFormSettings(topic, topicPayload)) ??
		(await checkInspectionVisibility(topic, topicPayload.visibility))
	)
}

/**
 * Applies the edit modal's saved fields and reconciles the invitee and source lists. Only a user who may edit the topic can save it.
 */
export async function updateTopic(
	userId: string,
	topicId: string,
	payload: UpdateTopicPayload,
	analyticsProperties: AnalyticsProperties,
): Promise<UpdateTopicResult> {
	// a topic the user cannot see reads as a missing one, so a private topic's existence stays hidden
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!topic || !(await isAllowed(userId, "topic:view", topic))) {
		return { status: "missing" }
	}
	if (!(await isAllowed(userId, "topic:edit", topic))) {
		return { status: "forbidden" }
	}

	// refuse settings that this kind of Topic can't take
	const settingRejection = await checkTopicSettings(topic, payload)
	if (settingRejection) {
		return settingRejection
	}

	// Refuse unauthorized package writes before checking remote sources.
	await verifySkillSave(userId, payload, topic)

	// on a settings-only edit, keep the generated private title out of plaintext fields
	const storedName = await toStoredInspectionTopicName(topic, payload.name)
	// an edit moving the topic onto a daily frequency takes a slot from the owner who funds its scans
	const dailyFrequency = await authorizeNewDailyTopic(topic.ownerId, payload, topic.frequency)
	if (dailyFrequency) {
		return dailyFrequency
	}

	// a topic other people read is checked before anything is written, including the edit that opens a private one
	const { name, prompt, tags, visibility, maxTopicFindings } = payload
	const topicSaveRejection = await toTopicSaveRejection({
		name,
		prompt,
		tags,
		visibility,
		subjectId: topicId,
		userId,
		isTextChanged:
			topic.visibility === "private" ||
			name !== topic.name ||
			prompt !== topic.prompt ||
			tags.join("\n") !== topic.tags.join("\n"),
	})
	if (topicSaveRejection) {
		return topicSaveRejection
	}

	// the new sources of the payload
	const newSources = payload.sources.flatMap((topicSource) => ("id" in topicSource ? [] : [topicSource]))
	// only the owner manages invites, so a team editor's save leaves the invite list untouched
	const mayReconcileInvites = await isAllowed(userId, "topic:invite", topic)
	// the deduped invite emails, shared by the reconcile inside the transaction and the emails after it
	const inviteEmails = mayReconcileInvites ? [...new Set(payload.inviteEmails)] : []
	// each fresh invitee resolves to an account and passes their invite-access setting before anything writes
	const inviteeCheck = mayReconcileInvites
		? await checkTopicInvitees(userId, topicId, inviteEmails)
		: {
				status: "ok" as const,
				invitedUserIdByEmail: new Map<string, string | null>(),
				newInvites: [],
				reinvitedEmails: [],
			}
	if (inviteeCheck.status !== "ok") {
		return inviteeCheck
	}

	// each new YouTube Source resolves to the id its ingester reads, and a value that names nothing is rejected
	const resolvedSources = await toResolvedPayloadSources(payload.sources)
	if (resolvedSources.status !== "resolved") {
		return resolvedSources
	}
	const { podcastNames } = resolvedSources
	// the home and profile orders that the visibility change released inside the transaction
	let releasedFeaturedOrders: ReleasedTopicFeaturedOrders = { isHomeOrderReleased: false, releasedProfileUserIds: [] }
	// the subjects whose unchecked image the visibility change unpublished
	let uncheckedImageSubjects: UncheckedImageHashSubject[] = []
	const needsConvertedSources =
		visibility !== "private" || inviteeCheck.newInvites.length > 0 || inviteeCheck.reinvitedEmails.length > 0
	const removedSourceKinds = await db.transaction(async (transaction) => {
		// lock the Topic, and stop the save if a takeover gave the Topic another owner
		await lockTopicWithSameOwner(transaction, topic)
		if (await isVisibilityLockedByPause(topic, visibility, transaction)) {
			return { status: "repositoryUnavailable" as const }
		}

		// the schedule and its pause first, so a save over another writer's schedule writes nothing
		const scheduleSave = await saveEditedTopicScheduleAndPause(transaction, topic, payload)
		if (scheduleSave.status === "conflict") {
			return { status: "scheduleConflict" as const }
		}
		if (needsConvertedSources) {
			await assertPersonalSourcesConverted(transaction, topicId)
		}

		// Recheck eligibility and persist the mark before changing visibility.
		await savePackageSkill(transaction, topicId, userId, payload)
		// a private topic that turns invite or public shows no image whose check has not run. the image goes back to
		// its uploader alone before the topic's row is written
		uncheckedImageSubjects = await unpublishTopicUncheckedImages(transaction, { topicId, visibility })

		// keep an unchanged generated title in encrypted repository metadata
		await transaction
			.update(topics)
			.set({ name: storedName, prompt, tags, visibility, maxTopicFindings })
			.where(eq(topics.id, topicId))

		// save a prompt version if the prompt changed
		await savePromptVersion(transaction, { topicId, prompt, userId, origin: "editor", previousPrompt: topic.prompt })

		// only a public topic can be featured, so changing the visibility from public drops it from the home topics and
		// from its owner's featured profile items
		if (visibility !== "public") {
			releasedFeaturedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
		}

		// the invite list, then the Sources
		await reconcileEditedTopicInvites(transaction, {
			topicId,
			userId,
			inviteEmails: mayReconcileInvites ? inviteEmails : null,
			inviteeCheck,
		})
		return reconcileTopicSources({
			transaction,
			topicId,
			payloadSources: resolvedSources.payloadSources,
			podcastNames,
		})
	})
	// a paused repository or another writer's schedule wrote nothing
	if ("status" in removedSourceKinds) {
		return removedSourceKinds
	}

	// draw again what was drawn from an image that went back to its uploader
	await redrawUnpublishedImageFiles(topicId, uncheckedImageSubjects)

	// refresh what the save left stale: the cached copies, the edge, the mentions, the Dashboards, IndexNow, and the
	// vectors
	await refreshChangedTopic({
		savedTopic: { id: topicId, name, visibility },
		previousTopic: topic,
		...releasedFeaturedOrders,
	})

	// store the Skill's language on its Team, if the Topic is a Skill
	void saveSkillTeamLanguage(userId, topicId)

	// check whatever url Sources this edit added, now that the rows are committed
	startPendingSourceScreens(topicId)

	// read the guide of a package that this edit added
	startSkillGuide(topicId, payload)

	// email only the newly added invites. a re-invited decliner counts as newly invited
	startInviteEmails({ id: topicId, name, ownerId: topic.ownerId }, [
		...inviteeCheck.newInvites,
		...inviteeCheck.reinvitedEmails,
	])

	// record who saved the topic, whether the owner saved it, and the names of the fields that changed
	const topicProperties = { ...analyticsProperties, topicId, isTopicPublic: visibility === "public" }
	trackEvent("topic_updated", userId, {
		...topicProperties,
		isTopicOwner: topic.ownerId === userId,
		changedFields: toChangedTopicFieldNames(topic, payload).join(","),
	})

	// report each source the save added and each one it removed, by its kind
	for (const newSource of newSources) {
		trackEvent("source_added", userId, { ...topicProperties, sourceType: newSource.sourceKind, origin: "editor" })
	}
	for (const removedSourceKind of removedSourceKinds) {
		trackEvent("source_removed", userId, { ...topicProperties, sourceType: removedSourceKind, origin: "editor" })
	}
	return { status: "saved" }
}

// the names of the payload's fields that differ from the row. the row's time has seconds the payload's does not
function toChangedTopicFieldNames(topic: typeof topics.$inferSelect, payload: UpdateTopicPayload): string[] {
	const payloadFields = {
		name: payload.name,
		prompt: payload.prompt,
		tags: payload.tags.join("\n"),
		frequency: payload.frequency,
		scheduledTime: payload.scheduledTime,
		scheduledDayOfWeek: payload.scheduledDayOfWeek,
		visibility: payload.visibility,
		maxTopicFindings: payload.maxTopicFindings,
		isSchedulePaused: payload.isSchedulePaused ?? topic.schedulePausedAt !== null,
	}
	const rowFields = {
		...topic,
		tags: topic.tags.join("\n"),
		isSchedulePaused: topic.schedulePausedAt !== null,
		scheduledTime: toScheduledTimeWithoutSeconds(topic.scheduledTime),
	}
	return Object.entries(payloadFields)
		.filter(([field, value]) => rowFields[field as keyof typeof payloadFields] !== value)
		.map(([field]) => field)
}
