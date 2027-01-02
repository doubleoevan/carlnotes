import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as client from "@carlnotes/client/topicClient"
import { sendInspectionInvites, sendPendingUsernameInvites } from "./saveTopic"

afterEach(() => mock.restore())

test("send four invites at a time and keep each result in username order", async () => {
	// Delay the first response until the remaining slots have finished.
	const first = Promise.withResolvers<null>()
	const send = spyOn(client, "sendUserInvite")
		.mockResolvedValue(null)
		.mockReturnValueOnce(first.promise)
		.mockResolvedValueOnce("unknown-username")
	// Collect feedback in the order shown in the editor.
	const messages: string[] = []
	const show = (message: string) => messages.push(message)
	const pending = sendPendingUsernameInvites("topic", ["a", "b", "c", "d", "e"], show, show)
	await Bun.sleep(0)
	// Never begin the next batch or report a later result early.
	expect(send).toHaveBeenCalledTimes(4)
	expect(messages).toEqual([])
	first.resolve(null)
	await pending
	expect(send).toHaveBeenCalledTimes(5)
	expect(messages.map((message) => message.match(/@\w+/)?.[0])).toEqual(["@a", "@b", "@c", "@d", "@e"])
	expect(messages[1]).toContain("didn't go through")
})

test("send Inspection emails serially and warn for every failure across username batches", async () => {
	// Hold the second email until the first one finishes.
	const first = Promise.withResolvers<null>()
	const second = Promise.withResolvers<null>()
	const send = spyOn(client, "sendUserInvite")
		.mockResolvedValue(null)
		.mockReturnValueOnce(first.promise)
		.mockReturnValueOnce(second.promise)
		.mockRejectedValueOnce(new Error("offline"))
	const warnings: string[] = []
	// Start the share operation with two emails and two username batches.
	const pending = sendInspectionInvites(
		"topic",
		{ emailInvites: ["a@example.org", "b@example.org"], usernameInvites: ["a", "b", "c", "d", "e"] },
		(message) => warnings.push(message),
	)

	// Start the next request only when the previous one settles.
	expect(send).toHaveBeenCalledTimes(1)
	first.reject(new Error("offline"))
	await Bun.sleep(0)
	expect(send).toHaveBeenCalledTimes(2)
	second.resolve(null)
	await pending

	// Continue through the last batch even after transport errors.
	expect(send.mock.calls.map(([, address]) => address)).toEqual([
		{ email: "a@example.org" },
		{ email: "b@example.org" },
		...["a", "b", "c", "d", "e"].map((username) => ({ username })),
	])
	expect(warnings).toEqual(["The invite to a@example.org didn't go through.", "The invite to @a didn't go through."])
})

test("rethrow only after settling the current group and never start later groups", async () => {
	// Record the other rejected username even when the first request throws.
	const send = spyOn(client, "sendUserInvite")
		.mockResolvedValue(null)
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValueOnce("not-accepting")
	// Wait for failed requests to settle before saving the Team choice.
	const warnings: string[] = []
	await expect(
		sendPendingUsernameInvites("topic", ["a", "b", "c", "d", "e"], (message) => warnings.push(message)),
	).rejects.toThrow("offline")
	expect(send).toHaveBeenCalledTimes(4)
	expect(warnings).toHaveLength(2)
	expect(warnings[1]).toContain("@b")
})
