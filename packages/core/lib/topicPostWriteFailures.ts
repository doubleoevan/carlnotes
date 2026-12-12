// what a refused Topic Post write shows both apps: a link Topic Post's rejection, any other failure, and a rejected
// body image upload

import { isModerationRejectionMessage } from "@carlnotes/contracts/moderation"
import type { LinkTopicPostRejection, TopicPostWriteFailure } from "@carlnotes/contracts/topicPosts"
import { IMAGE_UPLOAD_FAILED_TEXT, UNREADABLE_IMAGE_TEXT, UNSUPPORTED_IMAGE_TYPE_TEXT } from "./imageUpload"
import { TOPIC_POST_LABELS } from "./topicPosts"

// what a rejected write of a link Topic Post shows, by the api's rejection
const LINK_TOPIC_POST_REJECTION_TEXTS: Record<LinkTopicPostRejection, string> = {
	"unusable-link": TOPIC_POST_LABELS.unusableLinkError,
	"unsafe-page": TOPIC_POST_LABELS.unsafePageError,
	"unchecked-page": TOPIC_POST_LABELS.uncheckedPageError,
}

/**
 * Returns whether a write failed because the api refused its link: a link it cannot open, a page it will not share, or
 * a page it could not check.
 */
export function isLinkTopicPostRejection(topicPostWriteFailure: TopicPostWriteFailure): boolean {
	return topicPostWriteFailure.status === "failed" && isLinkTopicPostRejectionCode(topicPostWriteFailure.message)
}

/**
 * Words why a Topic Post write changed nothing, with the fallback a failure with no words of its own gets.
 */
export function toTopicPostFailureMessage(topicPostWriteFailure: TopicPostWriteFailure, fallback: string): string {
	switch (topicPostWriteFailure.status) {
		// a newer version
		case "conflict":
			return TOPIC_POST_LABELS.conflict

		// a Topic Post short of a title or of words, a link Topic Post's rejection, and any other failure by its own words,
		// such as a spent budget
		case "incomplete":
			return TOPIC_POST_LABELS.incompleteError
		case "failed":
			return toTopicPostWriteRejectionText(topicPostWriteFailure.message) ?? fallback
	}
}

// whether a failed write's message is one of a link Topic Post's rejection codes
function isLinkTopicPostRejectionCode(message: string | null): message is LinkTopicPostRejection {
	return message !== null && Object.hasOwn(LINK_TOPIC_POST_REJECTION_TEXTS, message)
}

// a rejection's line: a link Topic Post's rejection by its code, the day's limit, or the api's own words
function toTopicPostWriteRejectionText(message: string | null): string | null {
	if (message === TOPIC_POST_DAILY_LIMIT_REJECTION) {
		return TOPIC_POST_LABELS.dailyLimitError
	}
	return isLinkTopicPostRejectionCode(message) ? LINK_TOPIC_POST_REJECTION_TEXTS[message] : message
}

// the api's error for a Topic Post write past the day's limit
const TOPIC_POST_DAILY_LIMIT_REJECTION = "rate limited"

// what a rejected body image upload shows, by the api's rejection
const TOPIC_POST_BODY_IMAGE_REJECTIONS: Record<string, string> = {
	"too-large": "That image is over your plan's size limit.",
	"unsupported-type": UNSUPPORTED_IMAGE_TYPE_TEXT,
	unreadable: UNREADABLE_IMAGE_TEXT,
	"image-limit-reached": "This post holds as many images as your plan allows.",
	"moderation-unavailable": "Carl couldn't check that image just now. Try again in a moment.",
	"rate limited": "That's a lot of images at once. Give it a minute.",
}

/**
 * Returns what a rejected body image upload shows: the rule it broke, Carl's rejection of an image others may not see,
 * or the fallback text.
 */
export function toTopicPostBodyImageRejectionText(rejection: string): string {
	return (
		TOPIC_POST_BODY_IMAGE_REJECTIONS[rejection] ??
		(isModerationRejectionMessage(rejection) ? rejection : IMAGE_UPLOAD_FAILED_TEXT)
	)
}
