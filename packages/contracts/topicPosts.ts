// a Topic Post: long-form writing on a Topic by its owner or a member of a team that holds it, a draft until it is
// published. customer copy calls a Topic's section of them Open Mic
import { z } from "zod"
import { optionalCardsPageNumber } from "./cardPages"
import { chatLinkPreview } from "./chat"
import { type TopicPostKind, topicImageOrigins, topicPostKinds, visibilities } from "./enums"
import { NOTE_HTML_MAX_CHARS } from "./notes"
import { podcastEpisodeTranscriptTurn } from "./podcast"
import { profileIdentity } from "./profiles"
import { commentThreadResponse, reactionSummary } from "./social"
import { CONTROL_CHARACTER_PATTERN } from "./socialText"
import { toEscapedHtmlText, toHtmlText } from "./text"
import { displayEnum } from "./tolerantReads"
import { imageRegenerationQuota, topicImageUrls } from "./topicImages"
import { topicCounts } from "./viewerCounts"

/** Maximum formatting depth preserved by the Topic Post editor and reader. */
export const MAX_TOPIC_POST_HTML_DEPTH = 64

// the title of the section that lists Topic Posts, on a Topic's page and on a profile's, and its title on an inspection
// Topic's page
export const OPEN_MIC_TITLE = "Open Mic 🎤"
export const CHANGELOG_TITLE = "Changelog 🚀"

// the longest title a Topic Post takes, and the fewest words a published one holds
export const TOPIC_POST_TITLE_MAX_CHARS = 120
export const TOPIC_POST_MIN_WORDS = 300

// the longest summary of a published Topic Post: Carl's Take
export const TOPIC_POST_SUMMARY_MAX_CHARS = 900

// the longest note a link Topic Post's author writes, counted over its text, and the longest article url it takes
export const TOPIC_POST_NOTE_MAX_CHARS = 500
export const TOPIC_POST_LINK_URL_MAX_CHARS = 2000

// the widest the Topic Post page's reading column draws, in css pixels. a body image's column copy is twice it
export const TOPIC_POST_COLUMN_WIDTH = 960

// the largest version a save names, the database's integer limit
const TOPIC_POST_VERSION_MAX = 2_147_483_647

/**
 * Counts the words of a text, which a Topic Post's 300 word minimum reads.
 */
export function toWordCount(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length
}

// where one block of a body ends
const BODY_BLOCK_END_PATTERN = /<\/(?:p|h[1-6]|li|blockquote|codeblock)>/

/**
 * Returns a body's blocks as plain text, in order, with no empty one.
 */
export function toBodyParagraphs(html: string): string[] {
	return html.split(BODY_BLOCK_END_PATTERN).map(toHtmlText).filter(Boolean)
}

// what a Topic Post holds that decides whether it may publish: a written Topic Post's words, or a link Topic Post's
// link and note
export type TopicPostCompleteness =
	| { kind: "written"; title: string; wordCount: number }
	| { kind: "link"; title: string; linkUrl: string | null; noteText: string }

/**
 * Returns whether a Topic Post is enough to publish, which an edit of a published Topic Post keeps: a title, and a
 * written Topic Post's 300 words or a link Topic Post's link with a note within 500 characters.
 */
export function isTopicPostComplete(topicPost: TopicPostCompleteness): boolean {
	// a Topic Post with no title never publishes
	if (topicPost.title.trim().length === 0) {
		return false
	}
	// a link Topic Post needs its link and a note within the limit, and a written Topic Post its words
	if (topicPost.kind === "link") {
		return Boolean(topicPost.linkUrl) && topicPost.noteText.trim().length <= TOPIC_POST_NOTE_MAX_CHARS
	}
	return topicPost.wordCount >= TOPIC_POST_MIN_WORDS
}

/**
 * Returns a link Topic Post's note as the paragraphs its body stores, one for each line with text.
 */
export function toTopicPostNoteHtml(noteText: string): string {
	// one escaped paragraph for each line with text
	const noteLines = noteText
		.split("\n")
		.map((noteLine) => noteLine.trim())
		.filter(Boolean)
	return noteLines.map((noteLine) => `<p>${toEscapedHtmlText(noteLine)}</p>`).join("")
}

/**
 * Returns a link Topic Post's note as its text, one line for each paragraph its body stores, which its 500 character
 * limit counts.
 */
export function toTopicPostNoteText(html: string): string {
	return toBodyParagraphs(html).join("\n")
}

/**
 * Returns what a stored Topic Post holds that decides whether it may publish, read from its kind, title, word count,
 * link, and body.
 */
export function toTopicPostCompleteness(topicPost: {
	kind: TopicPostKind
	title: string
	wordCount: number
	linkUrl: string | null
	html: string
}): TopicPostCompleteness {
	// a link Topic Post is read by its note, and a written Topic Post by its word count
	const { kind, title, wordCount, linkUrl, html } = topicPost
	return kind === "link" ? { kind, title, linkUrl, noteText: toTopicPostNoteText(html) } : { kind, title, wordCount }
}

/**
 * Returns whether a Topic Post is a link Topic Post. A Topic Post of an unknown or absent kind reads as written.
 */
export function isLinkTopicPost(topicPost: { kind?: string | null }): boolean {
	return topicPost.kind === "link"
}

/**
 * Returns a link Topic Post's link, or null for a written Topic Post and a link Topic Post with no link saved yet.
 */
export function toLinkTopicPostUrl(topicPost: { kind?: string | null; linkUrl?: string | null }): string | null {
	return isLinkTopicPost(topicPost) && topicPost.linkUrl ? topicPost.linkUrl : null
}

// the codes a link Topic Post's write is refused with: a link that cannot be opened, a page that is unsafe to share,
// and a page whose safety check failed
export type LinkTopicPostRejection = "unusable-link" | "unsafe-page" | "unchecked-page"

/**
 * Returns the http or https url a link field holds, trimmed, or null for a value that does not read as one yet.
 */
export function toLinkFieldUrl(linkFieldText: string): string | null {
	// an http or https url written with its two slashes, which a browser never reads as a path on this site
	const linkFieldUrl = linkFieldText.trim()
	if (!/^https?:\/\//i.test(linkFieldUrl)) {
		return null
	}

	// null for a value the URL parser rejects
	try {
		new URL(linkFieldUrl)
		return linkFieldUrl
	} catch {
		return null
	}
}

// one Topic Post as its card shows it: its Topic, its title, who wrote it, when it was published, its word count, its
// image, its summary, how many reactions it has, and its page's path. a draft has no published time and only its
// author reads it
export const topicPostCard = z.object({
	id: z.string(),
	topicId: z.string(),
	topicName: z.string(),
	title: z.string(),
	// written or link, a link Topic Post's article url, and the count of the words in the article, null until Carl reads
	// it. absent from an api older than the fields, which reads as written
	kind: displayEnum(topicPostKinds).optional(),
	linkUrl: z.string().nullable().optional(),
	linkWordCount: z.number().nullable().optional(),
	author: profileIdentity,
	publishedAt: z.string().nullable(),
	wordCount: z.number(),
	// null until the post's image is drawn
	image: topicImageUrls.nullable(),
	// the summary a model writes on publishing, null until it is written
	summary: z.string().nullable(),
	reactionCount: z.number(),
	path: z.string(),
})

export type TopicPostCard = z.infer<typeof topicPostCard>

// a Topic Post as a row of the admin's home rank dialog: its title and its Topic's name
const homeTopicPost = z.object({ id: z.string(), title: z.string(), topicName: z.string() })

// the Topic Posts an admin orders on the home: the featured ones in their order, and the newest published ones of
// public topics, which an admin may feature
export const homeTopicPostsResponse = z.object({
	featuredTopicPosts: z.array(homeTopicPost),
	candidateTopicPosts: z.array(homeTopicPost),
})

export type HomeTopicPostsResponse = z.infer<typeof homeTopicPostsResponse>

// a Topic's Topic Posts: the caller's own drafts first, then the published ones newest first, and whether the caller
// may write one. a read that asks for one page holds that page and how many the whole list holds
export const topicPostsResponse = z.object({
	topicPosts: z.array(topicPostCard),
	canPublish: z.boolean(),
	totalCount: z.number().int().nonnegative().optional(),
})

// the query of a Topic's Topic Posts: one zero-based page, or every post if it names none
export const topicPostsQuery = z.object({ page: optionalCardsPageNumber })

// one page of a person's, a team's, or the home's Topic Posts as cards, and how many the whole list holds
export const topicPostCardsPage = z.object({
	topicPosts: z.array(topicPostCard),
	totalCount: z.number().int().nonnegative(),
})

export type TopicPostCardsPage = z.infer<typeof topicPostCardsPage>

export type TopicPostsResponse = z.infer<typeof topicPostsResponse>

// one Topic Post's page: its card, its body at a version, its reactions, and what the caller may do with it
export const topicPostResponse = topicPostCard.extend({
	html: z.string(),
	version: z.number(),
	// when its author last saved an edit that its readers don't see yet, for its author alone. null without one
	editedAt: z.string().nullable(),
	// whether its Topic is public, which its share and its page's indexing read
	isTopicPublic: z.boolean(),
	// its Topic's visibility, which its share options read. absent from an api older than the field
	topicVisibility: z.enum(visibilities).optional(),
	// its Topic's image, which its info popup shows beside the Topic's name. null for a Topic with no image yet
	topicImage: topicImageUrls.nullable(),
	// its Topic's viewers and followers, as the Topic's own page counts them, which its info popup shows under the
	// Topic's name. absent from an api older than the field
	topicCounts: topicCounts.optional(),
	// its own viewers as last saved, which its viewer count line shows until its first poll a minute later. absent from
	// an api older than the field
	viewerCount: z.number().optional(),
	reactions: reactionSummary,
	// the first page of a published post's comment thread. absent on a write's response
	commentThread: commentThreadResponse.optional(),
	// whether the caller owns its Topic, wrote it, may delete it, and may publish on its Topic
	isTopicOwner: z.boolean(),
	isAuthor: z.boolean(),
	// the same as isAuthor
	isEditable: z.boolean(),
	canDelete: z.boolean(),
	canPublish: z.boolean(),
	// whether the caller may change its image, and for whoever may, their regenerations this month against the plan's
	// limit, null for an admin, whether the image was generated or uploaded, and the image prompt it was drawn from
	// the newest discussion of it that has audio, by its id, its length, and when it was recorded, and whether a newer
	// one is recording. null for a post with neither
	discussion: z
		.object({
			id: z.string().nullable(),
			durationSeconds: z.number().nullable(),
			publishedAt: z.string().nullable(),
			isRecording: z.boolean(),
			// that recording's script as a transcript reads it, each turn under its speaker's name. absent for a
			// discussion with no recording, and from an api older than the field
			transcript: z.array(podcastEpisodeTranscriptTurn).optional(),
		})
		.nullable(),
	// the caller's discussion regenerations this month against the plan's limit, for whoever may publish on its Topic.
	// null for anyone else
	discussionRegenerationQuota: imageRegenerationQuota.nullable(),
	canEditImage: z.boolean(),
	imageRegenerationQuota: imageRegenerationQuota.nullable(),
	imageOrigin: z.enum(topicImageOrigins).nullable(),
	imagePrompt: z.string().nullable(),
	// whether the image is the caller's own upload, shown to them alone until its image moderation can run. absent
	// for any other image, and from an api older than the field
	isImageUnchecked: z.boolean().optional(),
	// a published link Topic Post's link card, the url alone if its page gave no preview. absent for a written Topic
	// Post, and from an api older than the field
	linkPreview: chatLinkPreview.nullable().optional(),
	// the unique people who opened a link Topic Post's article, for its author alone
	linkClickCount: z.number().optional(),
})

export type TopicPostResponse = z.infer<typeof topicPostResponse>

// a save of a Topic Post's title, body, kind, and link at its editor's version. no kind keeps the stored kind and link
// a title with a control character, a link Topic Post with no link, and a written Topic Post with one are rejected
export const topicPostSavePayload = z
	.object({
		kind: z.enum(topicPostKinds).optional(),
		linkUrl: z.string().trim().min(1).max(TOPIC_POST_LINK_URL_MAX_CHARS).nullable().optional(),
		title: z
			.string()
			.trim()
			.max(TOPIC_POST_TITLE_MAX_CHARS)
			.refine((title) => !CONTROL_CHARACTER_PATTERN.test(title)),
		html: z.string().max(NOTE_HTML_MAX_CHARS),
		version: z.number().int().positive().max(TOPIC_POST_VERSION_MAX),
	})
	.refine((topicPostSave) =>
		topicPostSave.kind === undefined
			? topicPostSave.linkUrl === undefined
			: (topicPostSave.kind === "link") === Boolean(topicPostSave.linkUrl),
	)

export type TopicPostSavePayload = z.infer<typeof topicPostSavePayload>

// what a save returns: the stored version
export const topicPostSaveResponse = z.object({ version: z.number() })

// what a save or a publish lost to a newer version returns: the stored version
export const topicPostConflictResponse = z.object({ error: z.string(), version: z.number().optional() })

// why a Topic Post write changed nothing: a newer version holds the post, it is short of a title or of its words, or
// the write failed, with Carl's words if the text was rejected
export type TopicPostWriteFailure =
	| { status: "conflict"; version: number | null }
	| { status: "incomplete" }
	| { status: "failed"; message: string | null }

// how a save ends for its editor, and how a draft's create or a publish ends
export type TopicPostSaveResult = { status: "saved"; version: number } | TopicPostWriteFailure
export type TopicPostWriteResult = { status: "saved"; topicPost: TopicPostResponse } | TopicPostWriteFailure
