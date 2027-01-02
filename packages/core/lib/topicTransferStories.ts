// the invented Inspections, people and offers that the transfer stories and tests of the web and the app show
import type { SearchedUser } from "@carlnotes/contracts/admin"
import type { OfferableTopic, SentTransferOffer, TopicTransferResponse } from "@carlnotes/contracts/topicTransfers"
import type { TopicTransferState } from "../hooks/useTopicTransfer"
import { TRANSFER_OFFER_REFUSAL_LINES } from "./topicTransfer"

/** The recipient with an account. */
export const TRANSFER_STORY_RECIPIENT: SearchedUser = {
	id: "user-jo",
	username: "jo",
	email: "jo@example.com",
	role: "user",
	avatarVersion: null,
}

/** The email address of a recipient without an account. */
export const TRANSFER_STORY_RECIPIENT_EMAIL = "team@roastery-labs.example"

// the four Inspections of one repository
// their full reads end before the 30 days of an offer, so the end date in a story never changes
const [PERFORMANCE_TOPIC, QUALITY_TOPIC, UPGRADES_TOPIC, SECURITY_TOPIC] = (
	["performance", "quality", "upgrades", "security"] as const
).map(
	(inspectionKind): OfferableTopic => ({
		topicId: `topic-${inspectionKind}`,
		inspectionKind,
		fullReadExpiresAt: "2026-10-28T09:00:00.000Z",
		isKeptOpen: inspectionKind !== "security",
	}),
) as [OfferableTopic, OfferableTopic, OfferableTopic, OfferableTopic]

/** The Inspection whose menu opens the modal in the stories. */
export const TRANSFER_STORY_TOPIC_ID = PERFORMANCE_TOPIC.topicId

/** Four Inspections that their owner can offer, and no open offer. */
export const OFFERABLE_STORY_TRANSFER: TopicTransferResponse = {
	repositoryName: "roastery-labs/bean-market",
	offerableTopics: [PERFORMANCE_TOPIC, QUALITY_TOPIC, UPGRADES_TOPIC, SECURITY_TOPIC],
	openOffers: [],
}

/** All four Inspections in one open offer to a person with an account. */
export const OFFERED_STORY_TRANSFER: TopicTransferResponse = {
	...OFFERABLE_STORY_TRANSFER,
	offerableTopics: [],
	openOffers: [toStoryTransferOffer([PERFORMANCE_TOPIC, QUALITY_TOPIC, UPGRADES_TOPIC, SECURITY_TOPIC])],
}

/** An open offer to an account that has yet to verify its email address. */
export const UNVERIFIED_EMAIL_STORY_TRANSFER: TopicTransferResponse = {
	...OFFERED_STORY_TRANSFER,
	openOffers: [
		{
			...toStoryTransferOffer([PERFORMANCE_TOPIC, QUALITY_TOPIC, UPGRADES_TOPIC, SECURITY_TOPIC]),
			recipientEmail: TRANSFER_STORY_RECIPIENT.email,
		},
	],
}

/** Tech Stack is offered to a company without an account, and the other three can still be offered. */
export const PARTLY_OFFERED_STORY_TRANSFER: TopicTransferResponse = {
	...OFFERABLE_STORY_TRANSFER,
	offerableTopics: [PERFORMANCE_TOPIC, QUALITY_TOPIC, SECURITY_TOPIC],
	openOffers: [
		{ ...toStoryTransferOffer([UPGRADES_TOPIC]), recipient: null, recipientEmail: TRANSFER_STORY_RECIPIENT_EMAIL },
	],
}

/** The opened Inspection has no finished report yet. */
export const UNFINISHED_INSPECTION_STORY_TRANSFER: TopicTransferResponse = {
	...OFFERABLE_STORY_TRANSFER,
	offerableTopics: [QUALITY_TOPIC],
}

/**
 * Returns the modal's state with the given fields, for a story that reaches no api.
 */
function toStoryTransferState(transferStateFields: Partial<TopicTransferState> = {}): TopicTransferState {
	return {
		topicTransfer: OFFERABLE_STORY_TRANSFER,
		isLoadFailed: false,
		reloadTopicTransfer: () => {},
		pickedTopicIds: OFFERABLE_STORY_TRANSFER.offerableTopics.map(({ topicId }) => topicId),
		togglePickedTopic: () => {},
		recipient: null,
		pickRecipient: () => {},
		isRequestPending: false,
		errorLine: null,
		sendOffer: () => {},
		withdrawOffer: () => {},
		...transferStateFields,
	}
}

/** The modal's state in each story of the mobile app. */
export const TRANSFER_STORY_STATES = {
	nobodyPicked: toStoryTransferState(),
	userPicked: toStoryTransferState({ recipient: { user: TRANSFER_STORY_RECIPIENT } }),
	emailPicked: toStoryTransferState({ recipient: { email: TRANSFER_STORY_RECIPIENT_EMAIL } }),
	offered: toStoryTransferState({ topicTransfer: OFFERED_STORY_TRANSFER }),
	unverifiedEmail: toStoryTransferState({ topicTransfer: UNVERIFIED_EMAIL_STORY_TRANSFER }),
	partlyOffered: toStoryTransferState({ topicTransfer: PARTLY_OFFERED_STORY_TRANSFER }),
	unfinishedInspection: toStoryTransferState({ topicTransfer: UNFINISHED_INSPECTION_STORY_TRANSFER }),
	emailFailed: toStoryTransferState({
		recipient: { user: TRANSFER_STORY_RECIPIENT },
		errorLine: TRANSFER_OFFER_REFUSAL_LINES.emailFailed,
	}),
	loading: toStoryTransferState({ topicTransfer: undefined }),
	loadFailed: toStoryTransferState({ topicTransfer: undefined, isLoadFailed: true }),
}

// returns an open offer of the given Inspections to the recipient with an account
function toStoryTransferOffer(offeredTopics: OfferableTopic[]): SentTransferOffer {
	return {
		offeredTopics: offeredTopics.map(({ topicId, inspectionKind }) => ({ topicId, inspectionKind })),
		recipient: {
			userId: TRANSFER_STORY_RECIPIENT.id,
			username: TRANSFER_STORY_RECIPIENT.username,
			avatarSource: "generated",
			avatarVersion: null,
		},
		recipientEmail: null,
		offerExpiresAt: "2026-10-28T09:00:00.000Z",
	}
}
