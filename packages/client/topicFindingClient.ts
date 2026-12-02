import { type ChatLinkPreview, topicFindingLinkPreviewResponse } from "@carlnotes/contracts/chat"
import { findingRatingNoteResponse } from "@carlnotes/contracts/payloads"
import { apiClient, readApiResponse } from "./apiClient"
import { showFailedWrite } from "./clientWrite"

// feedback callers can retain unsent words after a rejected write
type SendFindingFeedbackOptions = { findingId: string; feedback: string; shouldThrowOnError?: boolean }

/**
 * Records a user's exact words about a finding.
 */
export async function sendFindingFeedback({
	findingId,
	feedback,
	shouldThrowOnError,
}: SendFindingFeedbackOptions): Promise<void> {
	const request = apiClient().api["topic-findings"][":id"].feedback.$post({
		param: { id: findingId },
		json: { feedback },
	})
	await showFailedWrite({ request, action: "finding feedback", isBackground: true, shouldThrowOnError })
}

/**
 * Returns a Finding's link preview, or null for a missing preview or unsuccessful response.
 */
export async function fetchTopicFindingLinkPreview(findingId: string): Promise<ChatLinkPreview | null> {
	// return no preview when the request is rejected
	const response = await apiClient().api["topic-findings"][":id"]["link-preview"].$get({ param: { id: findingId } })
	if (!response.ok) {
		return null
	}
	const { linkPreview } = await readApiResponse(topicFindingLinkPreviewResponse, response)
	return linkPreview
}

// a finding write may reject after reporting its failure
type FindingWriteOptions = { findingId: string; shouldThrowOnError?: boolean }
export type SendTopicFindingRatingOptions = FindingWriteOptions & { rating: "up" | "down" | null; note?: string }
export type SendTopicFindingConsumedOptions = FindingWriteOptions & { isConsumed: boolean; cause?: "playback" }
export type SendTopicFindingBookmarkOptions = FindingWriteOptions & { isBookmarked: boolean }
export type SendTopicFindingOpenedOptions = FindingWriteOptions

/**
 * Sets or clears a finding's rating.
 */
export async function sendTopicFindingRating({
	findingId,
	rating,
	note,
	shouldThrowOnError,
}: SendTopicFindingRatingOptions): Promise<void> {
	await showFailedWrite({
		request: apiClient().api["topic-findings"][":id"].rating.$post({
			param: { id: findingId },
			json: { rating, note },
		}),
		action: "rate topic finding",
		shouldThrowOnError,
	})
}

/** Reads the calling rater's saved note. */
export async function fetchTopicFindingRatingNote(findingId: string, signal?: AbortSignal): Promise<string | null> {
	const response = await apiClient().api["topic-findings"][":id"].rating.$get(
		{ param: { id: findingId } },
		{ init: { signal } },
	)
	return (await readApiResponse(findingRatingNoteResponse, response)).note
}

/**
 * Marks a finding consumed or unread for the current user.
 */
export async function sendTopicFindingConsumed({
	findingId,
	isConsumed,
	cause,
	shouldThrowOnError,
}: SendTopicFindingConsumedOptions): Promise<void> {
	await showFailedWrite({
		request: apiClient().api["topic-findings"][":id"].consume.$post({
			param: { id: findingId },
			json: { isConsumed, cause },
		}),
		action: "mark topic finding consumed",
		shouldThrowOnError,
	})
}

/**
 * Sets the current user's bookmark on a finding.
 */
export async function sendTopicFindingBookmark({
	findingId,
	isBookmarked,
	shouldThrowOnError,
}: SendTopicFindingBookmarkOptions): Promise<void> {
	await showFailedWrite({
		request: apiClient().api["topic-findings"][":id"].bookmark.$post({
			param: { id: findingId },
			json: { isBookmarked },
		}),
		action: "bookmark topic finding",
		shouldThrowOnError,
	})
}

/**
 * Records a finding open and marks it consumed, reporting failures only in the log.
 */
export async function sendTopicFindingOpened({
	findingId,
	shouldThrowOnError,
}: SendTopicFindingOpenedOptions): Promise<void> {
	await showFailedWrite({
		request: apiClient().api["topic-findings"][":id"].view.$post({ param: { id: findingId } }),
		action: "record topic finding view",
		isBackground: true,
		shouldThrowOnError,
	})
}
