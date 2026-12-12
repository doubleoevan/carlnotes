// Carl reads for a few minutes after a publish or a changed link, the page's reads back off while he reads, and the
// author's take reads as its heading
import { expect, test } from "bun:test"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { isCarlReading, toAuthorTakeLabel, toCarlReadingPollDelayMs } from "./topicPostTakes"

// a Topic Post published at noon with no summary yet
const PUBLISHED_AT = "2026-12-01T12:00:00.000Z"
const PUBLISHED_MS = Date.parse(PUBLISHED_AT)
const UNREAD_TOPIC_POST = { summary: null, publishedAt: PUBLISHED_AT, editedAt: null }

test("Carl reads for five minutes after a publish, and never over a summary or a draft", () => {
	expect(isCarlReading(UNREAD_TOPIC_POST, PUBLISHED_MS + 4 * MINUTE_MS)).toBe(true)
	expect(isCarlReading(UNREAD_TOPIC_POST, PUBLISHED_MS + 6 * MINUTE_MS)).toBe(false)
	expect(isCarlReading({ ...UNREAD_TOPIC_POST, summary: "Carl's words" }, PUBLISHED_MS)).toBe(false)
	expect(isCarlReading({ ...UNREAD_TOPIC_POST, publishedAt: null }, PUBLISHED_MS)).toBe(false)

	// a device clock a minute behind still shows Carl reading, and one a day behind does not
	expect(isCarlReading(UNREAD_TOPIC_POST, PUBLISHED_MS - MINUTE_MS)).toBe(true)
	expect(isCarlReading(UNREAD_TOPIC_POST, PUBLISHED_MS - 24 * 60 * MINUTE_MS)).toBe(false)
})

test("a published Topic Post whose link changed shows Carl reading again for five minutes after the edit", () => {
	const editedAt = new Date(PUBLISHED_MS + 60 * MINUTE_MS).toISOString()
	const editedTopicPost = { ...UNREAD_TOPIC_POST, editedAt }
	expect(isCarlReading(editedTopicPost, PUBLISHED_MS + 63 * MINUTE_MS)).toBe(true)
	expect(isCarlReading(editedTopicPost, PUBLISHED_MS + 66 * MINUTE_MS)).toBe(false)
})

test("the reads while Carl reads wait 5 seconds, then 10, then 20 from then on", () => {
	const pollDelays = [0, 1, 2, 3, 9].map(toCarlReadingPollDelayMs)
	expect(pollDelays).toEqual([5000, 10_000, 20_000, 20_000, 20_000])
})

test("the author's take reads as their name's Take", () => {
	expect(toAuthorTakeLabel("lin")).toBe("lin's Take")
})
