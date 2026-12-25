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

test("moderation keeps the earliest violation and starts no later piece", async () => {
	// finish the earlier violation last
	const check = spyOn(moderation, "toObjectionableCategory").mockImplementation(async ({ text }) => {
		if (text.startsWith("a")) {
			await Bun.sleep(5)
			return "hate"
		}
		return "harassment"
	})
	try {
		// the first piece's violation wins, and only the eight pieces started together are checked
		const text = "a".repeat(MODERATION_TEXT_MAX_CHARS) + "b".repeat(16 * MODERATION_TEXT_MAX_CHARS)
		expect(await toObjectionableTopicPostCategory([text], "post")).toBe("hate")
		expect(check).toHaveBeenCalledTimes(8)
	} finally {
		check.mockRestore()
	}
})

test("an image with no alt text and an empty paragraph add no text", () => {
	expect(toTopicPostModerationTexts('<p><img src="/a.webp" alt="" /></p><p></p><p>word</p>')).toEqual(["word"])
})

test("moderation waits for the running checks and throws an earlier failure", async () => {
	// the first piece fails at once, and the pieces running beside it finish later
	let finished = 0

	// a check of an "a" piece fails at once
	const check = spyOn(moderation, "toObjectionableCategory").mockImplementation(async ({ text }) => {
		if (text.startsWith("a")) {
			throw new Error("failed check")
		}

		// a "b" piece violates after a short wait
		await Bun.sleep(3)
		finished++
		return "hate"
	})
	try {
		// the failure is thrown after the seven running checks finish, and no later piece starts
		const text = "a".repeat(MODERATION_TEXT_MAX_CHARS) + "b".repeat(12 * MODERATION_TEXT_MAX_CHARS)
		await expect(toObjectionableTopicPostCategory([text], "post")).rejects.toThrow("failed check")
		expect(finished).toBe(7)
		expect(check).toHaveBeenCalledTimes(8)
	} finally {
		check.mockRestore()
	}
})

test("moderation keeps at most eight checks running, starts each piece as a slot frees, and starts nothing after a violation", async () => {
	// a slow piece (s) holds one slot until the test releases it, the quick (q) pieces move through the others, and a
	// violation (v) is quickest
	let runningCount = 0
	let maxRunningCount = 0
	let releaseSlowPiece = (): void => {}
	const slowPiece = new Promise<void>((resolve) => {
		releaseSlowPiece = resolve
	})

	// each check counts the checks running beside it
	const toObjectionableCategorySpy = spyOn(moderation, "toObjectionableCategory").mockImplementation(
		async ({ text }) => {
			runningCount++
			maxRunningCount = Math.max(maxRunningCount, runningCount)
			await (text.startsWith("s") ? slowPiece : Bun.sleep(text.startsWith("q") ? 10 : 1))
			runningCount--
			return text.startsWith("v") ? "hate" : null
		},
	)
	try {
		// sixteen clean pieces with the slow one first. the quick ones start as the other seven slots free
		const toPieceText = (pieceLetters: string): string =>
			[...pieceLetters].map((pieceLetter) => pieceLetter.repeat(MODERATION_TEXT_MAX_CHARS)).join("")
		const categoryCheck = toObjectionableTopicPostCategory([toPieceText("sqqqqqqqqqqqqqqq")], "post")
		for (let pollAttempt = 0; pollAttempt < 200 && toObjectionableCategorySpy.mock.calls.length < 16; pollAttempt++) {
			await Bun.sleep(1)
		}

		// every piece started while the slow one still held its slot, never more than eight at once
		expect(toObjectionableCategorySpy).toHaveBeenCalledTimes(16)
		releaseSlowPiece()
		expect(await categoryCheck).toBeNull()
		expect(maxRunningCount).toBe(8)

		// a violation in the second piece starts no piece past the ones already running
		toObjectionableCategorySpy.mockClear()
		expect(await toObjectionableTopicPostCategory([toPieceText("qvqqqqqqqqqqqqqqqqqq")], "post")).toBe("hate")
		expect(toObjectionableCategorySpy).toHaveBeenCalledTimes(8)
	} finally {
		toObjectionableCategorySpy.mockRestore()
	}
})
