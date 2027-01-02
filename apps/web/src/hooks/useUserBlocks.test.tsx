import { expect, spyOn, test } from "bun:test"
import * as client from "@carlnotes/client/userBlockClient"
import { useUserBlocks } from "@carlnotes/core/hooks/useUserBlocks"
import { BLOCKED_USER_FIXTURES } from "@carlnotes/core/lib/userBlocksStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

test("a failed continuation keeps earlier rows and retry never restores an unblocked person", async () => {
	const read = spyOn(client, "fetchUserBlocks")
		.mockResolvedValueOnce({ blockedUsers: BLOCKED_USER_FIXTURES.slice(0, 1), nextCursor: "next" })
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValueOnce({ blockedUsers: BLOCKED_USER_FIXTURES.slice(1), nextCursor: null })
	const unblock = spyOn(client, "sendUserUnblock").mockResolvedValue()
	const hook = await renderTestHook(useUserBlocks)
	try {
		await waitForHook(() => hook.read().hasMore)
		await act(async () => hook.read().loadPage())
		await waitForHook(() => hook.read().hasError)
		expect(hook.read().userBlocks).toEqual(BLOCKED_USER_FIXTURES.slice(0, 1))
		await act(async () => {
			await hook.read().unblock("user-carlos")
		})
		await act(async () => hook.read().loadPage())
		await waitForHook(() => !hook.read().hasMore)
		expect(hook.read().userBlocks).toEqual(BLOCKED_USER_FIXTURES.slice(1))
		expect(read.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, "next", "next"])
	} finally {
		await hook.close()
		read.mockRestore()
		unblock.mockRestore()
	}
})
