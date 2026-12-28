import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as topicUpdates from "@carlnotes/client/topicUpdatesClient"
import * as updates from "@carlnotes/client/updatesClient"
import { useTopicUpdatesRecap, useUpdatesRecap } from "@carlnotes/core/hooks/useUpdatesRecap"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

const recap = "AI recap from 2026-12-27 · Earlier news."
const cafeQuery = { place: "profile", targetId: "reader", window: "week", audience: "user" } as const

afterEach(() => {
	mock.restore()
})

test("Home and Café hide retained text during and after a failed permission check", async () => {
	const nextHomeRead = Promise.withResolvers<string | null>()
	const nextCafeRead = Promise.withResolvers<string | null>()
	const homeRead = spyOn(updates, "fetchUpdatesRecap")
		.mockResolvedValueOnce(recap)
		.mockReturnValue(nextHomeRead.promise)
	const cafeRead = spyOn(topicUpdates, "fetchTopicUpdatesRecap")
		.mockResolvedValueOnce(recap)
		.mockReturnValue(nextCafeRead.promise)
	const recapHooks = await renderTestHook(() => ({
		home: useUpdatesRecap("reader"),
		cafe: useTopicUpdatesRecap(cafeQuery, "reader"),
	}))

	try {
		await waitForHook(() => recapHooks.read().home === recap && recapHooks.read().cafe.data === recap)
		// refetch while React Query still holds the original authorized text.
		await act(async () => {
			void recapHooks.client.invalidateQueries()
		})
		await waitForHook(() => recapHooks.read().home === undefined && recapHooks.read().cafe.isPending)
		expect(recapHooks.read().cafe.data).toBeNull()

		// deny both reads and ensure neither cached value returns or retries.
		await act(async () => {
			nextHomeRead.reject(new Error("access removed"))
			nextCafeRead.reject(new Error("access removed"))
		})
		await waitForHook(() => recapHooks.read().home === null && !recapHooks.read().cafe.isPending)
		expect(recapHooks.read().cafe.data).toBeNull()
		expect(homeRead).toHaveBeenCalledTimes(2)
		expect(cafeRead).toHaveBeenCalledTimes(2)
	} finally {
		await recapHooks.close()
	}
})

test("a signed-out Home and an inactive Café return no text and start no request", async () => {
	const homeRead = spyOn(updates, "fetchUpdatesRecap").mockResolvedValue(recap)
	const cafeRead = spyOn(topicUpdates, "fetchTopicUpdatesRecap").mockResolvedValue(recap)
	const recapHooks = await renderTestHook(() => ({
		home: useUpdatesRecap(null),
		cafe: useTopicUpdatesRecap(null, null),
	}))
	try {
		expect(recapHooks.read()).toEqual({ home: null, cafe: { data: null, isPending: false } })
		expect(homeRead).not.toHaveBeenCalled()
		expect(cafeRead).not.toHaveBeenCalled()
	} finally {
		await recapHooks.close()
	}
})
