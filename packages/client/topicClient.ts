// the typed Hono RPC api client for every topic route
import {
	type Invite,
	type InviteAcceptResponse,
	type InviteSource,
	inviteAcceptResponse,
	inviteCreateResponse,
	pendingInviteEmailsPage,
} from "@carlnotes/contracts/invites"
import { MANUAL_SCAN_PAUSED_LABEL } from "@carlnotes/contracts/scanFailure"
import { EMPTY_SCAN_NOTE, type ScanNote, scanNote } from "@carlnotes/contracts/scanSourceResults"
import {
	type CreateReleasesTopicPayload,
	type MakeSkillPayload,
	type MakeSkillResponse,
	makeSkillResponse,
	type SuggestSourcesPayload,
	type UpdateTopicPayload,
} from "@carlnotes/contracts/topicPayloads"
import {
	type AddableTopicsResponse,
	addableTopicsResponse,
	manualScanResponse,
	type RelatedTopicsResponse,
	relatedTopicsResponse,
	releasesTopicResponse,
	type SuggestSourcesResponse,
	suggestSourcesResponse,
	type TopicFeedQuery,
	type TopicFeedResponse,
	type TopicScansPage,
	topicCreateResponse,
	topicFeedResponse,
	topicScansPage,
	topicTagsPage,
} from "@carlnotes/contracts/topics"
import {
	type ApiResponse,
	apiClient,
	fetchApi,
	readApiErrorMessage,
	readApiResponse,
	readPageResponse,
} from "./apiClient"

import { showFailedWrite } from "./clientWrite"
import { readTopicPageResult, type TopicPageResult } from "./topicPageResult"
import { notifyTopicUpdatesWrite } from "./topicUpdatesClient"

// create an invite link for a topic, or for a Topic Post of it, which the link opens once it is accepted. "limited" is
// the daily invite limit
export async function sendCreateTopicInvite(
	topicId: string,
	source: InviteSource,
	topicPostId?: string,
): Promise<Invite | "limited"> {
	const response = await apiClient().api.topics[":id"].invites.$post({
		param: { id: topicId },
		json: { source, topicPostId },
	})
	if (response.status === 429) {
		return "limited"
	}
	// throw any other failure with the api's error message, or with the status if the body has none
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `invite create failed: ${response.status}`)
	}
	return (await readApiResponse(inviteCreateResponse, response)).invite
}

// accept a join token, which subscribes the signed-in user to the topic it opens. the token is encoded into the
// path, so a token with a slash in it can never name another route. a visitor's 401 is an unknown token, and any
// other rejected status throws
export async function sendAcceptInvite(token: string): Promise<InviteAcceptResponse> {
	const response = await apiClient().api.invite[":token"].$post({ param: { token: encodeURIComponent(token) } })
	// a visitor's 401 is an unknown token
	if (response.status === 401) {
		return { status: "unknown" }
	}
	// any other rejected status throws, so the invite screen offers its retry
	if (!response.ok) {
		throw new Error(`invite accept failed: ${response.status}`)
	}
	return readApiResponse(inviteAcceptResponse, response)
}

/** Read one page of tag choices for the current account. */
export async function fetchTopicTags(cursor: string | undefined, signal: AbortSignal) {
	const response = await apiClient().api["topic-feed"].tags.$get({ query: { cursor } }, { init: { signal } })
	return readApiResponse(topicTagsPage, response)
}

// fetch the topic feed, rejecting a failed read. includeConsumed adds already consumed topic findings
export async function fetchTopicFeed(includeConsumed: boolean, pages?: TopicFeedQuery): Promise<TopicFeedResponse> {
	return readPageResponse(
		topicFeedResponse,
		apiClient().api["topic-feed"].$get({
			query: {
				all: includeConsumed ? "true" : undefined,
				...(pages
					? {
							yours: String(pages.yours),
							subscribed: String(pages.subscribed),
							tags: pages.tags,
							mode: pages.tagMatchMode,
							trending: pages.isTrending ? ("1" as const) : undefined,
							topicKind: pages.topicFeedKindsQuery,
						}
					: {}),
			},
		}),
		"topic feed",
	)
}

// the topics a team modal may offer to add
export async function fetchAddableTopics(
	excludeTeamId?: string,
	{ throwOnError = false } = {},
): Promise<AddableTopicsResponse["topics"]> {
	const response = await apiClient().api.topics.addable.$get({
		query: excludeTeamId ? { excludeTeam: excludeTeamId } : {},
	})
	if (!response.ok) {
		// Distinguish a retryable failure from a successful empty read before opening New Topic.
		if (throwOnError) {
			throw new Error("Your topics didn't load. Try again.")
		}
		return []
	}
	return (await readApiResponse(addableTopicsResponse, response)).topics
}

// whether a fetch is the poll that repeats while a scan runs, whether the page comes without its related topics for a
// signed-in reader who loads them with fetchRelatedTopics, whether an owner's pending invites are read whole, and
// whether the read leaves them for a read of their own. every page holds the newest page of scans, whose later pages
// fetchTopicScansPage reads, and the first page of the Topic Posts, whose later pages fetchTopicPostsPage reads
export type FetchTopicPageOptions = {
	signal?: AbortSignal
	isPoll?: boolean
	isRelatedTopicsSeparate?: boolean
	shouldLoadAllPendingInviteEmails?: boolean
	isPaged?: boolean
}

/**
 * Reads a topic page or its access result, rejecting failed reads.
 */
export async function fetchTopicPage(
	topicId: string,
	{
		isPoll = false,
		isRelatedTopicsSeparate = false,
		shouldLoadAllPendingInviteEmails = false,
		signal,
		isPaged = false,
	}: FetchTopicPageOptions = {},
): Promise<TopicPageResult> {
	const response = await apiClient().api.topics[":id"].$get(
		{
			param: { id: topicId },
			query: {
				poll: isPoll ? "1" : undefined,
				related: isRelatedTopicsSeparate ? "separate" : undefined,
				paged: isPaged ? "1" : undefined,
			},
		},
		{ init: { signal } },
	)
	// Read all pending invitations only when an owner opens the editor and the server reports more.
	return readTopicPageResult(
		response,
		shouldLoadAllPendingInviteEmails
			? (cursor) =>
					readPageResponse(
						pendingInviteEmailsPage,
						apiClient().api.topics[":id"]["invite-emails"].page.$get(
							{ param: { id: topicId }, query: { cursor } },
							{ init: { signal } },
						),
						"pending invitations",
					)
			: undefined,
	)
}

/**
 * Reads one zero-based page of a topic's scan history and how many scans the history lists, rejecting a failed read.
 */
export async function fetchTopicScansPage(topicId: string, page: number): Promise<TopicScansPage> {
	return readPageResponse(
		topicScansPage,
		apiClient().api.topics[":id"].scans.$get({
			param: { id: topicId },
			query: { page: String(page) },
		}),
		"topic scans",
	)
}

/**
 * Reads a topic's related topics, which its page leaves out of a read that asked for them separately, rejecting a
 * failed read.
 */
export async function fetchRelatedTopics(topicId: string): Promise<RelatedTopicsResponse["relatedTopics"]> {
	const response = await apiClient().api.topics[":id"]["related-topics"].$get({ param: { id: topicId } })
	if (!response.ok) {
		throw new Error(`related topics load failed: ${response.status}`)
	}
	return (await readApiResponse(relatedTopicsResponse, response)).relatedTopics
}

/**
 * One scan's recap and source results, or an empty note if the scan is gone or the topic isn't visible.
 */
export async function fetchScanNote(scanId: string): Promise<ScanNote> {
	const response = await apiClient().api.scans[":id"].$get({ param: { id: scanId } })
	if (!response.ok) {
		return EMPTY_SCAN_NOTE
	}
	return readApiResponse(scanNote, response)
}

// what removing a Source came to: removed, kept by the last source rule, or failed
export type RemoveTopicSourceStatus = "removed" | "lastSource" | "failed"

/**
 * Removes one of a topic's Sources, returning whether it went or which rule kept it.
 */
export async function removeTopicSource(topicId: string, sourceId: string): Promise<RemoveTopicSourceStatus> {
	const response = await apiClient().api.topics[":id"].sources[":sourceId"].$delete({
		param: { id: topicId, sourceId },
	})
	if (response.status === 204) {
		return "removed"
	}

	// a conflict that names the last source rule kept the Source, and any other status is a failure
	const conflictMessage = response.status === 409 ? await readApiErrorMessage(response) : undefined
	return conflictMessage === "lastSource" ? "lastSource" : "failed"
}

// a topic save that the api rejected because the plan already hit its limit of topics on a daily schedule.
export class DailyTopicLimitError extends Error {
	constructor(limit: number) {
		super(`Carl runs ${limit} ${limit === 1 ? "topic" : "topics"} on a daily schedule for your plan.`)
	}
}

// ask for sources this topic could follow, each already confirmed readable by the api
export async function fetchSourceSuggestions(
	payload: SuggestSourcesPayload,
): Promise<SuggestSourcesResponse["sources"]> {
	const response = await apiClient().api.topics["suggest-sources"].$post({ json: payload })
	if (!response.ok) {
		throw new Error(`source suggestions failed: ${response.status}`)
	}
	return (await readApiResponse(suggestSourcesResponse, response)).sources
}

// create a topic and return its id. throws an error on a rejected create, including a reached topic limit
export async function sendCreateTopic(payload: UpdateTopicPayload): Promise<string> {
	const response = await apiClient().api.topics.$post({ json: payload })
	if (!response.ok) {
		throw (await toTopicWriteError(response)) ?? new Error(`topic create failed: ${response.status}`)
	}
	return (await readApiResponse(topicCreateResponse, response)).id
}

/**
 * Returns the id of the Releases Topic, or null while there is none. Only an admin may ask. Throws an error on a failed
 * read.
 */
export async function fetchReleasesTopicId(): Promise<string | null> {
	const fetchReleasesTopicResponse = await apiClient().api.topics.releases.$get()
	if (!fetchReleasesTopicResponse.ok) {
		throw new Error(`releases topic read failed: ${fetchReleasesTopicResponse.status}`)
	}
	return (await readApiResponse(releasesTopicResponse, fetchReleasesTopicResponse)).topicId
}

/**
 * Creates the Releases Topic if there is none yet, and returns its id. Throws an error on a rejected create.
 */
export async function sendCreateReleasesTopic(releasesTopicPayload: CreateReleasesTopicPayload): Promise<string> {
	const createReleasesTopicResponse = await apiClient().api.topics.releases.$post({ json: releasesTopicPayload })
	if (!createReleasesTopicResponse.ok) {
		// prefer the reason that the server gives
		throw (
			(await toTopicWriteError(createReleasesTopicResponse)) ??
			new Error(`releases topic create failed: ${createReleasesTopicResponse.status}`)
		)
	}
	return (await readApiResponse(topicCreateResponse, createReleasesTopicResponse)).id
}

/**
 * Creates the Skill of a Finding's package, or finds the one that exists. Returns the Skill's id, or a draft for the
 * Skill form if a value is missing. Throws an error on a rejected create.
 */
export async function sendMakeSkill(findingId: string, makeSkillPayload: MakeSkillPayload): Promise<MakeSkillResponse> {
	const sendMakeSkillResponse = await apiClient().api["topic-findings"][":id"].skill.$post({
		param: { id: findingId },
		json: makeSkillPayload,
	})
	if (!sendMakeSkillResponse.ok) {
		// prefer the reason that the server gives
		throw (
			(await toTopicWriteError(sendMakeSkillResponse)) ??
			new Error(`skill create failed: ${sendMakeSkillResponse.status}`)
		)
	}
	return readApiResponse(makeSkillResponse, sendMakeSkillResponse)
}

// save the edit modal's changes to a topic. throws an error on a rejected save so the modal can surface it
export async function sendUpdateTopic(topicId: string, payload: UpdateTopicPayload): Promise<void> {
	const response = await apiClient().api.topics[":id"].$patch({ param: { id: topicId }, json: payload })
	if (!response.ok) {
		throw (await toTopicWriteError(response)) ?? new Error(`topic update failed: ${response.status}`)
	}
}

// how a rejected topic write explains itself, or null if the body included no explanation to show
async function toTopicWriteError(response: ApiResponse): Promise<Error | null> {
	const body = (await response.json().catch(() => null)) as { dailyTopicLimit?: number; error?: string } | null
	// the daily topic limit gets its own error
	if (typeof body?.dailyTopicLimit === "number") {
		return new DailyTopicLimitError(body.dailyTopicLimit)
	}
	return typeof body?.error === "string" ? new Error(body.error) : null
}

// sets where a public topic sits in the Home topics, with zero clearing it
export async function sendTopicHomeOrder(topicId: string, position: number): Promise<void> {
	const response = await apiClient().api.topics[":id"]["home-order"].$patch({
		param: { id: topicId },
		json: { position },
	})
	if (!response.ok) {
		throw new Error(`topic home order update failed: ${response.status}`)
	}
}

/**
 * Sets where a public topic sits among the topics its owner featured on their profile, with zero clearing it. Throws an
 * error on a rejected write.
 */
export async function sendTopicProfileOrder(topicId: string, position: number): Promise<void> {
	const response = await apiClient().api.topics[":id"]["profile-order"].$patch({
		param: { id: topicId },
		json: { position },
	})
	if (!response.ok) {
		throw new Error(`topic profile order update failed: ${response.status}`)
	}
}

// delete a topic and everything hanging off it. throws an error on a rejected delete
export async function sendDeleteTopic(topicId: string): Promise<void> {
	const response = await apiClient().api.topics[":id"].$delete({ param: { id: topicId } })
	if (!response.ok) {
		throw new Error(`topic delete failed: ${response.status}`)
	}
}

// activate, reactivate or deactivate the current user's subscription on a topic, and read the user's news again.
// deactivating keeps the row. a reactivation turns the email back on unless the email preference is kept
export async function sendTopicSubscription(
	topicId: string,
	isSubscribed: boolean,
	{ isEmailPreferenceKept }: { isEmailPreferenceKept?: boolean } = {},
): Promise<void> {
	const isSaved = await showFailedWrite({
		request: apiClient().api.topics[":id"].subscription.$post({
			param: { id: topicId },
			json: { isSubscribed, isEmailPreferenceKept },
		}),
		action: "update topic subscription",
	})
	if (isSaved) {
		notifyTopicUpdatesWrite()
	}
}

// permanently remove the current user's subscription row on a topic and read the user's news again
export async function sendDeleteSubscription(topicId: string): Promise<void> {
	const isSaved = await showFailedWrite({
		request: apiClient().api.topics[":id"].subscription.$delete({ param: { id: topicId } }),
		action: "delete topic subscription",
	})
	if (isSaved) {
		notifyTopicUpdatesWrite()
	}
}

// turn the current user's email preference for a topic subscription on or off
export async function sendSubscriptionEmail(
	topicId: string,
	isEmailEnabled: boolean,
	// whose subscription to write, for an admin acting on somebody else's
	subscriberUserId?: string,
): Promise<void> {
	await showFailedWrite({
		request: apiClient().api.topics[":id"]["subscription-email"].$post({
			param: { id: topicId },
			json: { isEmailEnabled, subscriberUserId },
		}),
		action: "update subscription email preference",
	})
}

// trigger a manual scan, returning the manual scans left today, "budget" if a spent budget rejects the scan, or
// "paused" if the manual scans cutoff does. throw an error for any other failure, with the api's own rejection reason
export async function sendManualScan(topicId: string): Promise<number | "budget" | "paused"> {
	const response = await apiClient().api.topics[":id"].scan.$post({ param: { id: topicId } })
	// a 402 means the key that the scan bills has spent its budget, or the user's spend is past the manual scans cutoff
	if (response.status === 402) {
		return (await readApiErrorMessage(response)) === MANUAL_SCAN_PAUSED_LABEL ? "paused" : "budget"
	}
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `scan request failed: ${response.status}`)
	}
	return (await readApiResponse(manualScanResponse, response)).remainingScans
}

// stop the topic's running scan
export async function sendStopScan(topicId: string): Promise<void> {
	const response = await apiClient().api.topics[":id"].scan.stop.$post({ param: { id: topicId } })
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `stop request failed: ${response.status}`)
	}
}

// upload one attachment file to a topic
export async function uploadTopicAttachment(topicId: string, file: File): Promise<void> {
	// send the file as the form's file field
	const form = new FormData()
	form.append("file", file)
	return uploadTopicAttachmentBody(topicId, form)
}

/**
 * Uploads an attachment encoded by a browser or native file picker.
 */
export async function uploadTopicAttachmentBody(topicId: string, body: FormData): Promise<void> {
	const response = await fetchApi(`/api/topics/${topicId}/attachments`, { method: "POST", body })

	// surface the rejection reason from the api, falling back to the status
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `upload failed: ${response.status}`)
	}
}

/**
 * Downloads an attachment with the current client's authenticated session.
 */
export async function fetchTopicAttachment(attachmentId: string): Promise<Uint8Array> {
	// preserve the configured native credentials and the server's download permission checks
	const response = await fetchApi(`/api/attachments/${encodeURIComponent(attachmentId)}/download`)
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? "That attachment could not be downloaded.")
	}
	return new Uint8Array(await response.arrayBuffer())
}

// replace an attachment's generated context, the text every later scan reads. throws an error on a rejected edit
export async function sendAttachmentContext(attachmentId: string, context: string): Promise<void> {
	const response = await apiClient().api.attachments[":id"].context.$patch({
		param: { id: attachmentId },
		json: { context },
	})
	if (!response.ok) {
		throw new Error(`attachment context update failed: ${response.status}`)
	}
}

// remove an attachment from a topic. throws an error on a rejected delete
export async function sendDeleteAttachment(attachmentId: string): Promise<void> {
	const response = await apiClient().api.attachments[":id"].$delete({ param: { id: attachmentId } })
	if (!response.ok) {
		throw new Error(`attachment delete failed: ${response.status}`)
	}
}

// how a user invite was rejected, for the field to show inline
export type UserInviteRejection = "unknown-username" | "not-accepting" | "limited" | "failed"

// create an invite that names a person, by username or email, for a topic or a team
export async function sendUserInvite(
	target: { topicId: string } | { teamId: string },
	address: { username: string } | { email: string },
): Promise<UserInviteRejection | null> {
	const response = await ("topicId" in target
		? apiClient().api.topics[":id"].invites.user.$post({ param: { id: target.topicId }, json: address })
		: apiClient().api.teams[":id"].invites.user.$post({ param: { id: target.teamId }, json: address }))
	if (response.ok) {
		return null
	}

	// the named rejections pass through for the field's copy, and anything else reads as a plain failure
	const rejection = await readApiErrorMessage(response)

	// a rejection with no body falls through to the status check
	if (rejection === "unknown-username" || rejection === "not-accepting") {
		return rejection
	}
	return response.status === 429 ? "limited" : "failed"
}
