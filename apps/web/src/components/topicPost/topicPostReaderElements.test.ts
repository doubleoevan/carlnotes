import { expect, test } from "bun:test"
import { MAX_TOPIC_POST_HTML_DEPTH } from "@carlnotes/contracts/topicPosts"
import { toTopicPostReaderElements } from "./topicPostReaderElements"

test("legacy Topic Posts beyond the supported formatting depth keep their readable text", () => {
	const body = (depth: number, text = "Coffee tasting") =>
		"<blockquote>".repeat(depth) + text + "</blockquote>".repeat(depth)
	expect(Array.isArray(toTopicPostReaderElements(body(MAX_TOPIC_POST_HTML_DEPTH)))).toBe(true)
	expect(toTopicPostReaderElements(body(MAX_TOPIC_POST_HTML_DEPTH + 1))).toBe("Coffee tasting")
	expect(toTopicPostReaderElements(body(MAX_TOPIC_POST_HTML_DEPTH + 1, "<p>AT&amp;<b>T</b></p><p>Next</p>"))).toMatch(
		/^AT&T\s+Next$/,
	)
})
