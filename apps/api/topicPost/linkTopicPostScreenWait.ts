// the page screen of a publish whose client polls: the screen runs behind the response, and Redis holds its result for
// the next poll

import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { deleteRedisKeys, readRedisJson, saveRedisJson, saveRedisJsonIfAbsent } from "@carlnotes/db/redis"
import {
	type LinkTopicPostPageScreen,
	type ScreenLinkTopicPostPageOptions,
	screenLinkTopicPostPage,
} from "@carlnotes/pipeline/topicPosts/linkTopicPostScreen"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { trackBackgroundWork } from "../backgroundWork"
import { loadOrFetchLinkPreview } from "../chat/linkPreviews"

// how long one request waits for the screen, and how often it looks for the result
const SCREEN_WAIT_MS = 3_000
const SCREEN_CHECK_INTERVAL_MS = 250

// how long a screen under way is stored, longer than its page fetch and its judgment take, and how long a result waits
// for the poll that reads it
const PENDING_SCREEN_LIFETIME_MS = 2 * MINUTE_MS
const SCREEN_RESULT_LIFETIME_MS = 2 * MINUTE_MS

/**
 * The Topic Post that a publish screens, with the author, the Topic, and the link of its screen.
 */
export type LinkTopicPostScreenOptions = ScreenLinkTopicPostPageOptions & { topicPostId: string }

// a screen under way with the id of the request that started it, or its result
type StoredLinkTopicPostScreen = { screenId: string; pageScreen: LinkTopicPostPageScreen | null }

/**
 * Returns whether a publish's page screen is under way or has a result that no request has read, so the publish has
 * already counted against the day.
 */
export async function isLinkTopicPostScreenStored(screenOptions: LinkTopicPostScreenOptions): Promise<boolean> {
	return (await readRedisJson<StoredLinkTopicPostScreen>(toScreenKey(screenOptions))) !== null
}

/**
 * Starts or joins a publish's page screen and waits a few seconds for its result. Returns "pending" to a poll that the
 * screen outlasts, and "unchecked" to a client's last request. If Redis cannot be reached the request waits for the
 * whole screen.
 */
export async function waitForLinkTopicPostScreen(
	screenOptions: LinkTopicPostScreenOptions,
	pendingWait: PendingWait,
): Promise<LinkTopicPostPageScreen | "pending"> {
	// store the screen as under way unless one is stored, then read which request started it
	const screenKey = toScreenKey(screenOptions)
	const screenId = crypto.randomUUID()
	const pendingScreen: StoredLinkTopicPostScreen = { screenId, pageScreen: null }
	await saveRedisJsonIfAbsent({ key: screenKey, value: pendingScreen, ttlMs: PENDING_SCREEN_LIFETIME_MS })

	// screen in this request without Redis, or start the screen in the background if this request stored it
	let storedScreen = await readRedisJson<StoredLinkTopicPostScreen>(screenKey)
	if (!storedScreen) {
		return screenLinkTopicPostPage(screenOptions)
	}
	if (storedScreen.screenId === screenId) {
		trackBackgroundWork(runLinkTopicPostScreen({ screenOptions, screenKey, screenId }))
	}

	// look for the result until the wait ends. the request that reads the result deletes it, so the next publish of the
	// same link screens the page again
	const waitEndsAt = Date.now() + SCREEN_WAIT_MS
	while (storedScreen && !storedScreen.pageScreen && Date.now() < waitEndsAt) {
		await Bun.sleep(SCREEN_CHECK_INTERVAL_MS)
		storedScreen = await readRedisJson<StoredLinkTopicPostScreen>(screenKey)
	}

	// return the result, or how the wait ended without one
	if (storedScreen?.pageScreen) {
		await deleteRedisKeys(screenKey)
		return storedScreen.pageScreen
	}
	return pendingWait === "poll" ? "pending" : "unchecked"
}

// what to screen, the key its result is stored under, and the id of the request that started it
type RunLinkTopicPostScreenOptions = { screenOptions: LinkTopicPostScreenOptions; screenKey: string; screenId: string }

// screen the page and store the result. fetch the card of a page that may publish too. a screen that throws an error
// leaves the page unchecked
async function runLinkTopicPostScreen({
	screenOptions,
	screenKey,
	screenId,
}: RunLinkTopicPostScreenOptions): Promise<void> {
	// screen the page, and fetch the card of one that may publish
	let pageScreen: LinkTopicPostPageScreen = "unchecked"
	try {
		pageScreen = await screenLinkTopicPostPage(screenOptions)
		if (pageScreen === "read" || pageScreen === "unread") {
			await loadOrFetchLinkPreview(screenOptions.linkUrl).catch(() => undefined)
		}
	} catch (error) {
		// the page stays unchecked
		reportErrorName(error, "score", { step: "link-topic-post-screen" })
	}

	// store the result for the publish that polls for it
	const finishedScreen: StoredLinkTopicPostScreen = { screenId, pageScreen }
	await saveRedisJson({ key: screenKey, value: finishedScreen, ttlMs: SCREEN_RESULT_LIFETIME_MS })
}

// the key of one Topic Post's screen of a link by its author, with the link hashed so no url is a key
function toScreenKey({ userId, topicPostId, linkUrl }: LinkTopicPostScreenOptions): string {
	const linkHash = new Bun.CryptoHasher("sha256").update(linkUrl).digest("hex")
	return `link-topic-post-screen:${userId}:${topicPostId}:${linkHash}`
}
