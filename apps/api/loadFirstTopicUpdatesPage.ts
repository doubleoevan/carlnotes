// Home and profile pages include the first page of Topic updates for the selected window.
import {
	DEFAULT_TOPIC_UPDATES_WINDOW,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
} from "@carlnotes/contracts/topicUpdates"
import { reportError } from "@carlnotes/server/monitoring"
import { readCachedTopicUpdates } from "./news/topicUpdatesCaches"

// The profile, audience and selected window of the enclosing page read.
type LoadFirstTopicUpdatesPageOptions = {
	profileUserId: string
	userId: string | null
	window?: TopicUpdatesWindow
	place?: "home"
}

/**
 * Loads the first page of Topic updates. A failed read returns null so the enclosing page can still render.
 */
export async function loadFirstTopicUpdatesPage({
	profileUserId,
	userId,
	window = DEFAULT_TOPIC_UPDATES_WINDOW,
	place,
}: LoadFirstTopicUpdatesPageOptions): Promise<TopicUpdatesResponse | null> {
	// Report a failed first page while preserving the enclosing page read.
	try {
		return await readCachedTopicUpdates({ profileUserId, userId, window, ...(place ? { place } : {}), page: 1 })
	} catch (error) {
		console.error(`could not read the news of ${profileUserId} for a page read`, error)
		reportError(error, "api-route", { userId: userId ?? "visitor" })
		return null
	}
}
