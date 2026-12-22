// A Play press prepares the recent updates video. Polls and media reads only observe its authorized window.
import {
	type RecentUpdatesVideoQuery,
	recentUpdatesVideoMediaResponse,
	recentUpdatesVideoResponse,
} from "@carlnotes/contracts/recentUpdatesVideo"
import { fetchApi, readApiResponse } from "./apiClient"

/** Starts the bookends on a press, or polls the job already started by that press. */
export async function fetchRecentUpdatesVideo(query: RecentUpdatesVideoQuery, prepare: boolean, signal?: AbortSignal) {
	const path = "/api/recent-updates-video"
	const response = prepare
		? await fetchApi(path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(query),
				signal,
			})
		: await fetchApi(`${path}?${new URLSearchParams(query)}`, { signal })
	// treat a missing recap as empty
	if (response.status === 404) {
		return { status: "empty" as const, chapters: [], intro: null, outro: null }
	}
	// reject other failures before parsing the recap
	if (!response.ok) {
		throw new Error("Unable to load the Brews News reel")
	}
	return readApiResponse(recentUpdatesVideoResponse, response)
}

/** Resolves an authorized storage URL without forwarding CarlNotes credentials to the storage origin. */
export async function fetchRecentUpdatesVideoMediaUrl(path: string, signal: AbortSignal) {
	const response = await fetchApi(path, { headers: { Accept: "application/json" }, signal })
	if (!response.ok) {
		throw new Error("This recording is unavailable")
	}
	const file = await readApiResponse(recentUpdatesVideoMediaResponse, response)
	return "videoUrl" in file ? file.videoUrl : file.audioUrl
}

/** Counts an actual chapter start through the episode listener counter. */
export async function sendRecentUpdatesVideoPlayed(query: RecentUpdatesVideoQuery, chapterId: string): Promise<void> {
	const response = await fetchApi(`/api/recent-updates-video/media/${encodeURIComponent(chapterId)}/played`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(query),
	})
	if (!response.ok) {
		throw new Error(`Could not count the chapter start (HTTP ${response.status})`)
	}
}
