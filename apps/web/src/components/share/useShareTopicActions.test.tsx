// tests for the share menu's invite. a browser with no share sheet copies the invite's url, and the copy starts within
// the press. a refused invite copies nothing, and a phone's share sheet gets the url
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import * as topicClient from "@carlnotes/client/topicClient"
import { act } from "react"
import * as clipboard from "@/lib/clipboard"
import { type HookTestHarness, renderTestHook } from "@/lib/hookTestHarness"
import { INVITE_LABEL } from "./ShareOptions"
import { type ShareTopicActions, useShareTopicActions } from "./useShareTopicActions"

// the invite that the api creates
const CREATED_INVITE = { id: "1", email: null, token: "invite-1", maxUses: 10, usedCount: 0, expiresAt: null }

// the share menu of a topic, and the calls it makes
let harness: HookTestHarness<ShareTopicActions>
let createInviteSpy: ReturnType<typeof spyOn<typeof topicClient, "sendCreateTopicInvite">>
let copySpy: ReturnType<typeof spyOn<typeof clipboard, "copyToClipboard">>

// a browser with no share sheet, whose clipboard takes every text that loads
beforeEach(async () => {
	harness = await renderTestHook(() =>
		useShareTopicActions({
			topicId: "topic-1",
			sharedName: "Espresso machines",
			sharedUrl: "https://carlnotes.com/topics/topic-1",
			onShared: () => {},
		}),
	)
	createInviteSpy = spyOn(topicClient, "sendCreateTopicInvite").mockResolvedValue(CREATED_INVITE)
	copySpy = spyOn(clipboard, "copyToClipboard").mockImplementation(async (textToCopy) => (await textToCopy) !== null)
})

afterEach(async () => {
	createInviteSpy.mockRestore()
	copySpy.mockRestore()
	await harness.close()
})

test("the copy of an invite starts before its token is created", async () => {
	// hold the token back until the copy has started
	const { promise: createdInvitePromise, resolve: resolveCreatedInvite } =
		Promise.withResolvers<typeof CREATED_INVITE>()
	createInviteSpy.mockReturnValue(createdInvitePromise)
	await act(async () => void harness.read().shareInvite())
	expect(copySpy).toHaveBeenCalledTimes(1)
	expect(harness.read().copiedLabel).toBeNull()

	// the created invite's url is the copied text
	await act(async () => resolveCreatedInvite(CREATED_INVITE))
	expect(await copySpy.mock.calls[0]?.[0]).toEndWith("/invite/invite-1")
	expect(harness.read().copiedLabel).toBe(INVITE_LABEL)
})

test("an invite over the day's limit copies nothing", async () => {
	createInviteSpy.mockResolvedValue("limited")
	await act(async () => harness.read().shareInvite())
	expect(await copySpy.mock.calls[0]?.[0]).toBeNull()
	expect(harness.read().copiedLabel).toBeNull()
})

test("a phone's share sheet gets the invite's url, and nothing is copied", async () => {
	const sharedUrls: unknown[] = []
	Object.defineProperty(navigator, "share", {
		configurable: true,
		value: async ({ url }: { url: string }) => sharedUrls.push(url),
	})
	window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia
	await act(async () => harness.read().shareInvite())
	expect(sharedUrls).toEqual([expect.stringMatching(/\/invite\/invite-1$/)])
	expect(copySpy).not.toHaveBeenCalled()
})
