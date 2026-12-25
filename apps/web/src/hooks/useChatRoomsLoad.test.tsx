// the chat panel's read of the chat rooms: a page on an older topic reads the list again with that topic's chat rooms
import { afterEach, expect, test } from "bun:test"
import { reloadChatRooms } from "@carlnotes/core/hooks/useUpdateBadges"
import { UPDATE_STORY_TOPIC_CHAT_ROOM } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { activateChatAccount } from "@carlnotes/core/stores/chatConversationStore"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { useChatRoomsLoad } from "./useChatRoomsLoad"

// put the fetch and the signed-out account back after each test
const originalFetch = globalThis.fetch
afterEach(() => {
	globalThis.fetch = originalFetch
	activateChatAccount(null)
})

test("a second older topic opened before the first one's read ends still loads its chat rooms", async () => {
	// the list lacks both older topics, and the read for the first one waits
	const firstTopicResponse = Promise.withResolvers<Response>()
	const requestedUrls: string[] = []
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const requestedUrl = input instanceof Request ? input.url : String(input)
		requestedUrls.push(requestedUrl)
		return requestedUrl.includes("topic-first")
			? firstTopicResponse.promise
			: Response.json({ rooms: [UPDATE_STORY_TOPIC_CHAT_ROOM], nextCursor: "older" })
	}) as unknown as typeof fetch
	const hook = await renderTestHook(() => useChatRoomsLoad("reader", null))
	await act(async () => hook.read().updateChatRooms())
	await waitForHook(() => hook.read().hasLoadedChatRooms)

	// open the first older topic, then the second one while the first read waits
	await hook.render(() => useChatRoomsLoad("reader", "topic-first"))
	expect(hook.read().hasLoadedChatRooms).toBe(false)
	await hook.render(() => useChatRoomsLoad("reader", "topic-second"))
	await waitForHook(() => hook.read().hasLoadedChatRooms)

	// each topic was asked for, and the late first read changes nothing
	expect(requestedUrls.at(-1)).toContain("topic-second")
	await act(async () => firstTopicResponse.resolve(Response.json({ rooms: [], nextCursor: null })))
	expect(hook.read().hasLoadedChatRooms).toBe(true)
	await hook.close()
})
