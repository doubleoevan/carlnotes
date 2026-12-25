// saving a topic's edit: its fields, its invites and its Sources, and an event with the names of the changed fields

import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { type DbTransaction, db } from "@carlnotes/db"
import { resolveScheduledInspectionFrequency } from "@carlnotes/db/authorization"
import { assertPersonalSourcesConverted, lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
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
import {
	checkInspectionTopicEdit,
	type InspectionTopicRejection,
	isInspectionTopicUpdateChange,
	isVisibilityLockedByPause,
	type RepositoryUnavailableRejection,
	type SecurityVisibilityRejection,
} from "./inspectionTopicEdits"
import { savePromptVersion } from "./promptVersions"
import { authorizeNewDailyTopic, startPendingSourceScreens, toResolvedPayloadSources } from "./saveHelpers"
import { toTopicSaveRejection } from "./saveTopicGate"
import { reconcileTopicSources } from "./saveTopicSources"

// the outcome of a topic edit
export type UpdateTopicResult =
	| { status: "saved" }
	| { status: "forbidden" }
	| { status: "missing" }
	| InspectionTopicRejection
	| RepositoryUnavailableRejection
	| SecurityVisibilityRejection
	| TopicSaveRejection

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

	const rejection = await checkInspectionTopicEdit(
		topic,
		payload.visibility,
		isInspectionTopicUpdateChange(topic, payload),
	)
	if (rejection) {
		return rejection
	}

	// On a settings-only edit, keep the generated private title out of plaintext fields.
	const storedName = await toStoredInspectionTopicName(topic, payload.name)
	// an edit moving the topic onto a daily frequency takes a slot from the owner who funds its scans
	const dailyFrequency = await authorizeNewDailyTopic(topic.ownerId, payload, topic.frequency)
	if (dailyFrequency) {
		return dailyFrequency
	}

	// a topic other people read is checked before anything is written, including the edit that opens a private one
	const { name, prompt, tags, frequency, scheduledTime, scheduledDayOfWeek, visibility, maxTopicFindings } = payload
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
		// serialize confirmation with publication and invitation reconciliation
		await lockPersonalSourcesTopic(transaction, topicId)
		if (await isVisibilityLockedByPause(topic, visibility, transaction)) {
			return null
		}
		if (needsConvertedSources) {
			await assertPersonalSourcesConverted(transaction, topicId)
		}

		// a private topic that turns invite or public shows no image whose check has not run. the image goes back to
		// its uploader alone before the topic's row is written
		uncheckedImageSubjects = await unpublishTopicUncheckedImages(transaction, { topicId, visibility })

		// An unchanged generated title stays in encrypted repository metadata.
		await transaction
			.update(topics)
			.set({
				name: storedName,
				prompt,
				tags,
				frequency,
				scheduledTime,
				scheduledDayOfWeek,
				visibility,
				maxTopicFindings,
			})
			.where(eq(topics.id, topicId))

		// keep the inspection schedule separate from the scan frequency
		await writeInspectionSchedule(transaction, topic, payload)

		// save a prompt version when the prompt changed
		await savePromptVersion(transaction, { topicId, prompt, userId, origin: "editor", previousPrompt: topic.prompt })

		// only a public topic can be featured, so changing the visibility from public drops it from the home topics and
		// from its owner's featured profile items
		if (visibility !== "public") {
			releasedFeaturedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
		}

		// drop the removed emails. only invites naming an address are reconciled, and a declined row stays for reputation
		if (mayReconcileInvites) {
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

		return reconcileTopicSources({
			transaction,
			topicId,
			payloadSources: resolvedSources.payloadSources,
			podcastNames,
		})
	})
	if (removedSourceKinds === null) {
		return { status: "repositoryUnavailable" }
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

	// check whatever url Sources this edit added, now that the rows are committed
	startPendingSourceScreens(topicId)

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

// write the inspection schedule fields that the payload includes, and make the Inspection check due now
async function writeInspectionSchedule(
	transaction: DbTransaction,
	topic: typeof topics.$inferSelect,
	payload: UpdateTopicPayload,
): Promise<void> {
	if (!topic.inspectionKind) {
		return
	}

	// omitted fields keep their stored values, and any saved time or weekday can make the next Inspection due earlier
	const scheduledFrequency = payload.scheduledFrequency
		? await resolveScheduledInspectionFrequency(
				topic.ownerId,
				topic.inspectionKind,
				payload.scheduledFrequency,
				transaction,
			)
		: undefined
	await transaction
		.update(inspectionRepositories)
		.set({
			scheduledFrequency,
			scheduledWeekOfMonth: payload.scheduledWeekOfMonth,
			nextInspectionCheckAt: new Date(),
		})
		.where(eq(inspectionRepositories.topicId, topic.id))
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
	}
	const rowFields = { ...topic, tags: topic.tags.join("\n"), scheduledTime: topic.scheduledTime.slice(0, 5) }
	return Object.entries(payloadFields)
		.filter(([field, value]) => rowFields[field as keyof typeof payloadFields] !== value)
		.map(([field]) => field)
}
