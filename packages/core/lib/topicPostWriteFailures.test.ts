// what a refused Topic Post write says, which of its refusals reject the link, and a rejected body image's line

import { expect, test } from "bun:test"
import { SPENT_BUDGET_LINE } from "@carlnotes/contracts/chat"
import { TOPIC_POST_LABELS } from "./topicPosts"
import {
	isLinkTopicPostRejection,
	toTopicPostBodyImageRejectionText,
	toTopicPostFailureMessage,
} from "./topicPostWriteFailures"

test("a failed write says why, and a failure with no words of its own gets the fallback", () => {
	expect(toTopicPostFailureMessage({ status: "conflict", version: 3 }, "fallback")).toBe(TOPIC_POST_LABELS.conflict)
	expect(toTopicPostFailureMessage({ status: "incomplete" }, "fallback")).toBe(TOPIC_POST_LABELS.incompleteError)
	expect(toTopicPostFailureMessage({ status: "failed", message: "Carl's words" }, "fallback")).toBe("Carl's words")
	expect(toTopicPostFailureMessage({ status: "failed", message: null }, "fallback")).toBe("fallback")
})

test("a link Topic Post's rejections and the day's limit each read as Carl's line, and a spent budget keeps its own words", () => {
	// each rejection code reads as its line
	expect(toTopicPostFailureMessage({ status: "failed", message: "unusable-link" }, "fallback")).toBe(
		"Carl can't open this link.",
	)
	expect(toTopicPostFailureMessage({ status: "failed", message: "unsafe-page" }, "fallback")).toBe(
		"Carl can't share this page.",
	)
	expect(toTopicPostFailureMessage({ status: "failed", message: "unchecked-page" }, "fallback")).toBe(
		"Carl couldn't check this page just now. Try again in a minute.",
	)

	// a publish refused for a spent budget shows the api's spent budget line
	expect(toTopicPostFailureMessage({ status: "failed", message: SPENT_BUDGET_LINE }, "fallback")).toBe(
		SPENT_BUDGET_LINE,
	)

	// a write past the day's limit reads as Carl's line, never the api's code
	expect(toTopicPostFailureMessage({ status: "failed", message: "rate limited" }, "fallback")).toBe(
		"That's a lot of posts for one day. Try again tomorrow.",
	)
})

test("only a link rejection puts back the saved link", () => {
	expect(isLinkTopicPostRejection({ status: "failed", message: "unusable-link" })).toBe(true)
	expect(isLinkTopicPostRejection({ status: "failed", message: "unsafe-page" })).toBe(true)
	expect(isLinkTopicPostRejection({ status: "failed", message: "unchecked-page" })).toBe(true)
	expect(isLinkTopicPostRejection({ status: "failed", message: "Carl's words" })).toBe(false)
	expect(isLinkTopicPostRejection({ status: "failed", message: null })).toBe(false)
	expect(isLinkTopicPostRejection({ status: "incomplete" })).toBe(false)
})

test("a rejected body image reads as the rule it broke, or the fallback", () => {
	expect(toTopicPostBodyImageRejectionText("too-large")).toBe("That image is over your plan's size limit.")
	expect(toTopicPostBodyImageRejectionText("something else")).not.toBe("something else")
})
