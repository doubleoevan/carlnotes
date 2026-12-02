// Wire adapters for the two Topic updates reads released with the 0.1.0 mobile client.
import {
	type profileTopicUpdatesQuery,
	type TopicUpdatesResponse,
	type topicUpdatesQuery,
	topicUpdatesResponse,
} from "@carlnotes/contracts/topicUpdates"
import type { z } from "zod"
import { apiClient, readApiResponse } from "./apiClient"

/** Reads the user's updates at the original home URL. */
export async function fetchNews(
	query: z.input<typeof topicUpdatesQuery>,
	signal?: AbortSignal,
): Promise<TopicUpdatesResponse> {
	const response = await apiClient().api.news.$get(
		{ query: { ...query, page: String(query.page ?? 1) } },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Updates read failed")
	}
	return readApiResponse(topicUpdatesResponse, response)
}

/** Reads a public or member profile through the URL used by released builds. */
export async function fetchProfileNews(
	userId: string,
	query: z.input<typeof profileTopicUpdatesQuery>,
): Promise<TopicUpdatesResponse> {
	const response = await apiClient().api.profiles[":userId"].news.$get({
		param: { userId },
		query: { ...query, page: String(query.page ?? 1) },
	})
	if (!response.ok) {
		throw new Error("Updates read failed")
	}
	return readApiResponse(topicUpdatesResponse, response)
}
