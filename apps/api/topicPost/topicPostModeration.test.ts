// tests for a Topic Post's moderation texts
import { expect, spyOn, test } from "bun:test"
import { MODERATION_TEXT_MAX_CHARS } from "@carlnotes/models/moderation"
import * as moderation from "../moderation"
import { toObjectionableTopicPostCategory, toTopicPostModerationTexts } from "./topicPostModeration"

test("a body's moderation texts are each paragraph's text and each image's alt text, decoded, after its paragraph", () => {
	const html =
		'<h2>Beans</h2><p>Light <b>roast</b></p><p><img src="/a.webp" alt="A &quot;latte&quot;" /></p><ul><li>one</li></ul>'
	expect(toTopicPostModerationTexts(html)).toEqual(["Beans", "Light roast", 'A "latte"', "one"])
})

test("moderation keeps the earliest violation and skips the next batch", async () => {
	// finish the earlier violation last
	const check = spyOn(moderation, "toObjectionableCategory").mockImplementation(async ({ text }) => {
		if (text.startsWith("a")) {
			await Bun.sleep(5)
			return "hate"
		}
		return "harassment"
	})
	try {
		const text = "a".repeat(MODERATION_TEXT_MAX_CHARS) + "b".repeat(8 * MODERATION_TEXT_MAX_CHARS)
		expect(await toObjectionableTopicPostCategory([text], "post")).toBe("hate")
		expect(check).toHaveBeenCalledTimes(4)
	} finally {
		check.mockRestore()
	}
})

test("an image with no alt text and an empty paragraph add no text", () => {
	expect(toTopicPostModerationTexts('<p><img src="/a.webp" alt="" /></p><p></p><p>word</p>')).toEqual(["word"])
})

test("moderation waits for the active batch and propagates an earlier failure", async () => {
	let finished = 0
	const check = spyOn(moderation, "toObjectionableCategory").mockImplementation(async ({ text }) => {
		if (text.startsWith("a")) {
			throw new Error("failed check")
		}
		await Bun.sleep(3)
		finished++
		return "hate"
	})
	try {
		const text = "a".repeat(MODERATION_TEXT_MAX_CHARS) + "b".repeat(6 * MODERATION_TEXT_MAX_CHARS)
		await expect(toObjectionableTopicPostCategory([text], "post")).rejects.toThrow("failed check")
		expect(finished).toBe(3)
		expect(check).toHaveBeenCalledTimes(4)
	} finally {
		check.mockRestore()
	}
})
