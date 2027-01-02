// what follows a takeover after its commit: the event, the former owner's email, and the refresh of pages and caches.
// the people who lost their access also lose their private podcast addresses

import { clearPages } from "@carlnotes/db/clearPages"
import { clearUnseenCommentMentions, loadTopicMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { rebuildTopicDashboards } from "@carlnotes/pipeline/dashboardRebuild"
import { endStuckMedia } from "@carlnotes/pipeline/inspections/transferInspections"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import { trackEvent } from "@carlnotes/server/analytics"
import { toTopicPageCacheTag } from "@carlnotes/server/edgePurge"
import { reportError } from "@carlnotes/server/monitoring"
import { trackBackgroundWork } from "../backgroundWork"
import type { AnalyticsProperties } from "../currentUser"
import { clearOwnTopicUpdates } from "../news/topicUpdatesCaches"
import { deleteTopicListenerTokens } from "../podcast/podcastFeedTokens"
import { sendTransferAcceptedEmail } from "./emails"
import type { MovedTopic } from "./topicReaders"
import type { TransferOffer } from "./transferOfferRows"

// the accepted offer, the next owner and the Topics that moved
type FinishTransferOptions = {
	transferOffer: TransferOffer
	nextOwnerId: string
	movedTopics: MovedTopic[]
	analyticsProperties: AnalyticsProperties
}

/**
 * Finishes a committed takeover. A step that fails is reported, because the Topics have their new owner either way.
 */
export async function finishTransfer(finishTransferOptions: FinishTransferOptions): Promise<void> {
	// count the takeover for its new owner, without the sender or the repository
	const { transferOffer, nextOwnerId, movedTopics, analyticsProperties } = finishTransferOptions
	trackEvent("topic_transfer_accepted", nextOwnerId, { ...analyticsProperties, inspectionCount: movedTopics.length })

	// tell the former owner, without making the next owner wait for the email
	const keptOpenTopicIds = movedTopics
		.filter(({ isKeptOpen }) => isKeptOpen)
		.map(({ previousTopic }) => previousTopic.id)
	const keptOpenTopics = transferOffer.offeredTopics.filter(({ topicId }) => keptOpenTopicIds.includes(topicId))
	trackBackgroundWork(
		sendTransferAcceptedEmail({ transferOffer, recipientUserId: nextOwnerId, keptOpenTopics }).catch((error: unknown) =>
			reportError(error, "email", { emailKind: "topic-transfer" }),
		),
	)

	// run every step even if another step fails
	const movedTopicIds = movedTopics.map(({ previousTopic }) => previousTopic.id)
	const finishSteps = [
		endStuckMedia(movedTopicIds),
		endFormerReaderAccess(finishTransferOptions),
		refreshMovedTopics(finishTransferOptions),
	]
	await Promise.all(
		finishSteps.map((finishStep) =>
			finishStep.catch((error: unknown) => reportError(error, "api-route", { step: "finishTransfer" })),
		),
	)
}

// delete the private podcast addresses of the people who lost their access.
// also clear the cached Topic updates of these people and of both owners
async function endFormerReaderAccess({
	transferOffer,
	nextOwnerId,
	movedTopics,
}: FinishTransferOptions): Promise<void> {
	for (const { previousTopic, formerReaderIds } of movedTopics) {
		await deleteTopicListenerTokens(previousTopic.id, formerReaderIds)
	}
	const allFormerReaderIds = movedTopics.flatMap((movedTopic) => movedTopic.formerReaderIds)
	await Promise.all(
		[...new Set([transferOffer.senderUserId, nextOwnerId, ...allFormerReaderIds])].map(clearOwnTopicUpdates),
	)
}

// refresh the pages, the Dashboards and the unseen mentions that depend on a moved Topic's owner, Team or visibility
async function refreshMovedTopics({ transferOffer, nextOwnerId, movedTopics }: FinishTransferOptions): Promise<void> {
	for (const { previousTopic, nextVisibility, releasedFeaturedOrders } of movedTopics) {
		await refreshChangedTopic({
			savedTopic: { ...previousTopic, visibility: nextVisibility },
			previousTopic,
			...releasedFeaturedOrders,
		})
		await clearUnseenCommentMentions(await loadTopicMentionedUserIds(previousTopic.id))
	}

	// clear the pages and rebuild the Dashboards of both owners and of the Teams that the Topics left
	const formerOwnerId = transferOffer.senderUserId
	const formerTeamIds = [...new Set(movedTopics.flatMap((movedTopic) => movedTopic.formerTeamIds))]
	await clearPages({
		profileUserIds: [formerOwnerId, nextOwnerId],
		teamIds: formerTeamIds,
		extraCacheTags: movedTopics.map(({ previousTopic }) => toTopicPageCacheTag(previousTopic.id)),
	})
	await rebuildTopicDashboards(...[null, ...formerTeamIds].map((teamId) => ({ ownerId: formerOwnerId, teamId })), {
		ownerId: nextOwnerId,
		teamId: null,
	})
}
