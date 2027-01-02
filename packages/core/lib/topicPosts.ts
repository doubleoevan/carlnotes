// a Topic Post's copy and the values both apps read from it: the editor's labels, the word count, the date line, and
// what its share options share

import type { Visibility } from "@carlnotes/contracts/enums"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { READING_WORDS_PER_MINUTE, toCountLabel, toDotSeparatedText, toHtmlText } from "@carlnotes/contracts/text"
import { toTopicPostBodyImageIds } from "@carlnotes/contracts/topicPostBodyImages"
import {
	EMPTY_TOPIC_POSTS_TEXT,
	isLinkTopicPost,
	TOPIC_POST_MIN_WORDS,
	type TopicPostCard,
	type TopicPostResponse,
	toLinkTopicPostUrl,
	toWordCount,
} from "@carlnotes/contracts/topicPosts"
import type { EditableImage } from "../components/TopicImageEditor"
import { toCountDetails } from "./detailsLine"
import { REGENERATE_LABEL } from "./labels"

// what the editor, the page, and the section say
export const TOPIC_POST_LABELS = {
	newPost: "Post",
	newTopicPost: "New post",
	draft: "Draft",
	untitled: "Untitled post",
	empty: EMPTY_TOPIC_POSTS_TEXT,
	writtenBy: "Written by",
	edited: "Edited",
	titleLabel: "Post title",
	titlePlaceholder: "Title",
	bodyPlaceholder: "The mic is yours…",
	publish: "Publish",
	publishing: "Publishing…",
	done: "Done",
	edit: "Edit post",
	delete: "Delete post",
	missing: "Carl couldn't find this post. He checked under the mic stand.",
	info: "About this post",
	infoUnavailable: "Carl couldn't open this post's note.",
	topic: "Topic",
	share: "Share",
	shareTitle: "Share post",
	notes: "Carl's Notes",
	carlsTake: "Carl's Take",
	carlIsReading: "Carl is reading…",
	noTake: "Carl has no take on this post yet.",
	regenerateTake: REGENERATE_LABEL,
	regenerateTakeError: "Carl couldn't write his take again. Try once more.",
	noNotes: "No notes yet.",
	loading: "Warming up the mic…",
	loadError: "Carl couldn't open that post. Try again in a moment.",
	createError: "Carl couldn't start that post. Try again in a moment.",
	saveError: "That post didn't save. Carl kept your words — try again in a moment.",
	publishError: "That post didn't publish. Carl kept your draft — try again in a moment.",
	incompleteError: `A post needs a title and ${TOPIC_POST_MIN_WORDS} words before it goes out.`,
	deleteError: "Carl couldn't toss that post. Try again in a moment.",
	conflict: "This post changed in another tab or on another device. Try again in a moment.",
	addImage: "Add image",
	imageUploading: "Uploading image…",
	imageAlt: "Alt text",
	imageAltPlaceholder: "Describe the image",
	codeBlockLanguage: "Code language",
	// a link Topic Post's byline, editor, page, and author's count
	postedBy: "Posted by",
	linkLabel: "Share an article",
	linkPlaceholder: "Paste a link",
	clearLink: "Clear link",
	notePlaceholder: "Your take (optional)",
	noteHeading: "Your take",
	linkClicks: "Link clicks",
	unusableLinkError: "Carl can't open this link.",
	unsafePageError: "Carl can't share this page.",
	dailyLimitError: "That's a lot of posts for one day. Try again tomorrow.",
	uncheckedPageError: "Carl couldn't check this page just now. Try again in a minute.",
	// a new draft's two forms
	linkFormHeading: "Share a post",
	formChoiceOr: "or",
	writtenFormHeading: "Write your own",
}

/**
 * Returns a link Topic Post's article domain with its arrow, as its details line shows it until Carl reads the article.
 */
export function toLinkTopicPostDetailsText(domain: string): string {
	// the arrow with the text presentation selector, which keeps iOS from drawing it as an emoji
	return `${domain} \u2197\uFE0E`
}

/**
 * Returns the label before a Topic Post's author: Posted by for a link Topic Post, and Written by for a written one.
 */
export function toTopicPostBylineLabel(topicPost: { kind?: string | null }): string {
	return isLinkTopicPost(topicPost) ? TOPIC_POST_LABELS.postedBy : TOPIC_POST_LABELS.writtenBy
}

// both apps confirm a delete of the post and its thread
export const TOPIC_POST_DELETE = { title: "Delete this post?", confirmLabel: "Delete post", cancelLabel: "Keep it" }

/**
 * Names the Topic Post and the thread that a delete permanently removes.
 */
export function toTopicPostDeleteDescription(title: string): string {
	return `"${title || "This draft"}" and its hot takes go in the compost. Carl can't fish them back out.`
}

/**
 * Returns a Topic Post's title, or the line a draft with no title yet shows.
 */
export function toTopicPostTitle({ title }: Pick<TopicPostCard, "title">): string {
	return title || TOPIC_POST_LABELS.untitled
}

/**
 * Counts the words of a body's readable text, as the server counts them at a save.
 */
export function toTopicPostWordCount(html: string): number {
	return toWordCount(toHtmlText(html))
}

/**
 * Labels a body's word count: against the minimum until the body reaches it, and alone after.
 */
export function toTopicPostWordCountLabel(wordCount: number): string {
	return wordCount < TOPIC_POST_MIN_WORDS
		? `${wordCount} of ${TOPIC_POST_MIN_WORDS} words`
		: toCountLabel(wordCount, "word")
}

// when a Topic Post was published, in the local time zone, such as Nov 10, 2026. a draft reads Draft
function toTopicPostDateLabel({ publishedAt }: Pick<TopicPostCard, "publishedAt">): string {
	return publishedAt
		? new Date(publishedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
		: TOPIC_POST_LABELS.draft
}

// how long a Topic Post takes to read, such as "3 min read". the label is at least one minute
function toTopicPostReadingTimeLabel(wordCount: number): string {
	return `${Math.max(1, Math.round(wordCount / READING_WORDS_PER_MINUTE))} min read`
}

// what a Topic Post's details read: when it was published and its length
type TopicPostDetailsFields = Pick<TopicPostCard, "publishedAt" | "wordCount" | "kind" | "linkUrl" | "linkWordCount">

/**
 * Returns a Topic Post's details in order, for the details line under its page's byline: when it was published, how
 * long a published Topic Post takes to read or the domain a link Topic Post shares, and how many comments and replies
 * its thread holds if a count above zero is given.
 */
export function toTopicPostDetails(topicPost: TopicPostDetailsFields, commentCount?: number | null): string[] {
	return [
		toTopicPostDateLabel(topicPost),
		...(topicPost.publishedAt ? [toTopicPostLengthDetail(topicPost)] : []),
		...toCountDetails([{ count: commentCount, noun: "hot take" }]),
	]
}

/**
 * Returns the status its author reads beside a Topic Post's Publish: Draft before its publish, Edited while its edit
 * waits to publish, or null.
 */
export function toTopicPostStatusLabel(topicPost: Pick<TopicPostResponse, "publishedAt" | "editedAt">): string | null {
	if (!topicPost.publishedAt) {
		return TOPIC_POST_LABELS.draft
	}
	return topicPost.editedAt ? TOPIC_POST_LABELS.edited : null
}

/**
 * Returns whether a Topic Post's page offers its author Publish: on a draft and on an edit that waits to publish.
 */
export function isTopicPostPublishShown(
	topicPost: Pick<TopicPostResponse, "publishedAt" | "editedAt" | "isAuthor">,
): boolean {
	return topicPost.isAuthor && (!topicPost.publishedAt || topicPost.editedAt !== null)
}

// a written Topic Post's reading time, a link Topic Post's article's reading time, or the article's domain with its
// arrow until Carl reads the article
function toTopicPostLengthDetail(topicPost: TopicPostDetailsFields): string {
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl) {
		return toTopicPostReadingTimeLabel(topicPost.wordCount)
	}
	// a link Topic Post's article by its reading time once Carl read it, or by its domain until then
	return topicPost.linkWordCount
		? toTopicPostReadingTimeLabel(topicPost.linkWordCount)
		: toLinkTopicPostDetailsText(toHostWithoutWww(linkUrl))
}

/**
 * Returns a Topic Post's details as its card's one line, joined by middle dots.
 */
export function toTopicPostDetailsText(topicPost: TopicPostDetailsFields): string {
	return toDotSeparatedText(toTopicPostDetails(topicPost))
}

/**
 * Returns whether a Topic Post is a draft with nothing in it yet: no title, no link, and no words.
 */
export function isEmptyTopicPostDraft(
	topicPost: Pick<TopicPostResponse, "publishedAt" | "title" | "linkUrl" | "wordCount">,
): boolean {
	return !topicPost.publishedAt && !topicPost.linkUrl && topicPost.title.trim() === "" && topicPost.wordCount === 0
}

/**
 * Returns whether a Topic Post shows its author its editor: while the author edits it, and on a draft's first open
 * until its Done. null means the author has not opened or closed the editor yet.
 */
export function isTopicPostEditorShown(
	topicPost: Pick<TopicPostCard, "publishedAt"> & { isAuthor: boolean },
	isEditing: boolean | null,
): boolean {
	return topicPost.isAuthor && (isEditing ?? !topicPost.publishedAt)
}

/**
 * Whether a Topic Post can be featured: a published one of a public topic. Its author features it on their own profile from
 * its page, and an admin features it on the home.
 */
export function isTopicPostFeaturable(topicPost: Pick<TopicPostResponse, "publishedAt" | "isTopicPublic">): boolean {
	return Boolean(topicPost.publishedAt) && topicPost.isTopicPublic
}

// the Topic Post a topic's share options share in the topic's place: its page, its card, and an invite that opens it
export type SharedTopicPost = { id: string; title: string; path: string }

// the topic and the Topic Post of it that a post's share options take
export type TopicPostShare = {
	topic: { id: string; name: string; visibility: Visibility; isTopicOwner: boolean }
	topicPost: SharedTopicPost
}

/**
 * Returns what a published Topic Post's share options take: its topic, as the topic's own share options read it, and
 * the post they share in the topic's place.
 */
export function toTopicPostShare(topicPost: TopicPostResponse): TopicPostShare {
	// an api older than the visibility field tells only public from not, which shares a post as a private topic's
	const visibility = topicPost.topicVisibility ?? (topicPost.isTopicPublic ? "public" : "private")
	return {
		topic: { id: topicPost.topicId, name: topicPost.topicName, visibility, isTopicOwner: topicPost.isTopicOwner },
		topicPost: { id: topicPost.id, title: toTopicPostTitle(topicPost), path: topicPost.path },
	}
}

/**
 * Returns a Topic Post's image as the image block edits it, from its page.
 */
export function toTopicPostEditableImage(topicPost: TopicPostResponse): EditableImage {
	return {
		kind: "topicPost",
		id: topicPost.id,
		name: toTopicPostTitle(topicPost),
		image: topicPost.image,
		imageOrigin: topicPost.imageOrigin,
		imagePrompt: topicPost.imagePrompt,
		isImageUnchecked: topicPost.isImageUnchecked,
		imageRegenerationQuota: topicPost.imageRegenerationQuota,
	}
}

/**
 * Returns what a report of a Topic Post's image names: the post, read as the image of its title.
 */
export function toTopicPostImageReport(topicPost: Pick<TopicPostResponse, "id" | "title">): {
	subjectKind: "topicPostImage"
	subjectId: string
	subjectLabel: string
} {
	return { subjectKind: "topicPostImage", subjectId: topicPost.id, subjectLabel: `the image of ${topicPost.title}` }
}

// what a report of one body image names, and the label of the actions menu option that opens it on the phone
export type TopicPostBodyImageReport = {
	imageId: string
	subjectKind: "topicPostBodyImage"
	subjectId: string
	subjectLabel: string
	optionLabel: string
}

/**
 * Returns what a report of each body image in a published Topic Post names, in body order: the image as
 * `<topicPostId>/<imageId>`, read as its place in the post. A visitor, the post's author, and a draft have none.
 */
export function toTopicPostBodyImageReports(
	topicPost: Pick<TopicPostResponse, "id" | "title" | "html" | "publishedAt" | "isAuthor">,
	isSignedIn: boolean,
): TopicPostBodyImageReport[] {
	if (!isSignedIn || !topicPost.publishedAt || topicPost.isAuthor) {
		return []
	}
	return toTopicPostBodyImageIds(topicPost.html, topicPost.id).map((imageId, i) => ({
		imageId,
		subjectKind: "topicPostBodyImage",
		subjectId: `${topicPost.id}/${imageId}`,
		subjectLabel: `image ${i + 1} of ${toTopicPostTitle(topicPost)}`,
		optionLabel: `Report image ${i + 1} in post`,
	}))
}

// the page's url path, the post id the url names, and the post that loaded
type IsTopicPostUrlStaleOptions = {
	pathname: string
	topicPostId: string
	topicPost: Pick<TopicPostResponse, "id" | "path">
}

/**
 * Returns whether a Topic Post page's url should move to the post's current path, whose slug follows its title: the
 * url still names this post, the post it names has loaded, and its path differs. A url that already left for another
 * page is never stale, so a navigation away is not undone while the next page loads.
 */
export function isTopicPostUrlStale({ pathname, topicPostId, topicPost }: IsTopicPostUrlStaleOptions): boolean {
	const isPostUrl = pathname.includes(`/posts/${topicPostId}`)
	return isPostUrl && topicPost.id === topicPostId && topicPost.path !== pathname
}

// a Topic Post's title, its page's path, its summary, and the site origin its link starts with
type TopicPostNotesMarkdownOptions = { title: string; path: string; summary: string | null; origin?: string }

/**
 * Returns a Topic Post's summary as Markdown for an AI: the post's title linked to its page, then the summary once
 * it is written.
 */
export function toTopicPostNotesMarkdown({ title, path, summary, origin = "" }: TopicPostNotesMarkdownOptions): string {
	return [`# [${title}](${origin}${path})`, summary].filter(Boolean).join("\n\n")
}
