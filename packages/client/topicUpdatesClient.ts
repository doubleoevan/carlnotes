// Topic updates for Home, a profile, or a Team.

import type { ProfileAudience } from "@carlnotes/contracts/profiles"
import {
	type TopicUpdatesPageQuery,
	type TopicUpdatesRecapQuery,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
	topicUpdatesResponse,
} from "@carlnotes/contracts/topicUpdates"
import { updatesRecapResponse } from "@carlnotes/contracts/updates"
import { apiClient, readApiResponse } from "./apiClient"

// what runs after each of the signed-in user's own writes that their news shows
const topicUpdatesWriteListeners = new Set<() => void>()

/**
 * Adds what runs after each of the user's own writes that their news shows: a Comment, a reaction, a Topic Post's
 * publish or delete, and a follow or unfollow. Returns the function that removes it.
 */
export function addTopicUpdatesWriteListener(listener: () => void): () => void {
	topicUpdatesWriteListeners.add(listener)
	return () => {
		topicUpdatesWriteListeners.delete(listener)
	}
}

/**
 * Runs every news write listener, after one of the user's own writes that their news shows.
 */
export function notifyTopicUpdatesWrite(): void {
	for (const listener of topicUpdatesWriteListeners) {
		listener()
	}
}

/**
 * Fetches one page of the signed-in user's own news. A failed read throws an error.
 */
export async function fetchHomeTopicUpdates(
	query: TopicUpdatesPageQuery,
	signal?: AbortSignal,
): Promise<TopicUpdatesResponse> {
	const response = await apiClient().api.home["topic-updates"].$get(
		{ query: toTopicUpdatesQuery(query) },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`news read failed: ${response.status}`)
	}
	return readApiResponse(topicUpdatesResponse, response)
}

/**
 * Fetches one page of a profile's news. The person and an admin read it whole, and anyone else, or the visitor audience,
 * its public rows. A failed read throws an error.
 */
export async function fetchProfileTopicUpdates(
	profileUserId: string,
	{ audience, ...query }: TopicUpdatesPageQuery & { audience?: ProfileAudience },
	signal?: AbortSignal,
): Promise<TopicUpdatesResponse> {
	const response = await apiClient().api.profiles[":userId"]["topic-updates"].$get(
		{
			param: { userId: profileUserId },
			query: { ...toTopicUpdatesQuery(query), audience },
		},
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`profile news read failed: ${response.status}`)
	}
	return readApiResponse(topicUpdatesResponse, response)
}

/** Fetches a page of Topic updates scoped to one Team. */
export async function fetchTeamTopicUpdates(
	teamId: string,
	query: TopicUpdatesPageQuery,
	signal?: AbortSignal,
): Promise<TopicUpdatesResponse> {
	const response = await apiClient().api.teams[":teamId"]["topic-updates"].$get(
		{ param: { teamId }, query: toTopicUpdatesQuery(query) },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`Team updates read failed: ${response.status}`)
	}
	return readApiResponse(topicUpdatesResponse, response)
}

// a page's query as the url holds it, with the page number as text
function toTopicUpdatesQuery({ window, page, cursor }: TopicUpdatesPageQuery): {
	window: TopicUpdatesWindow
	page: string
	cursor?: string
} {
	return { window, page: String(page), cursor }
}

/** Fetches Carl's note for the visible Topic updates in this window. */
export async function fetchTopicUpdatesRecap(
	query: TopicUpdatesRecapQuery,
	signal?: AbortSignal,
): Promise<string | null> {
	const response = await apiClient().api["topic-updates"].recap.$get({ query }, { init: { signal } })
	if (!response.ok) {
		throw new Error(`Topic updates recap failed: ${response.status}`)
	}
	return (await readApiResponse(updatesRecapResponse, response)).recap
}
