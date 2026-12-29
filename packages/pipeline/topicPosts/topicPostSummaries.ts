// a published Topic Post's stored summary: the read of what it is written from, and the write that keeps it

import type { TopicPostKind } from "@carlnotes/contracts/enums"
import { toLinkTopicPostUrl, toWordCount } from "@carlnotes/contracts/topicPosts"
import { db } from "@carlnotes/db"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { eq, sql } from "drizzle-orm"
import { loadLinkTopicPostArticleText } from "./linkTopicPostArticleText"
import { summarizeTopicPost, type TopicPostSummaryInput } from "./summarizeTopicPost"

/**
 * Writes a published Topic Post's summary from its words, or a link Topic Post's from its page's stored text or else
 * its link preview's text, billed to its author, and stores it while the Topic Post still has those words and that
 * link. A draft, a deleted Topic Post, and a link Topic Post with neither keep the summary they have.
 */
export async function writeStoredTopicPostSummary(topicPostId: string): Promise<void> {
	// the Topic Post's words and link, its Topic, and who pays for the call
	const [topicPostRow] = await db
		.select({
			title: topicPosts.title,
			html: topicPosts.html,
			kind: topicPosts.kind,
			linkUrl: topicPosts.linkUrl,
			authorUserId: topicPosts.authorUserId,
			publishedAt: topicPosts.publishedAt,
			topicName: topics.name,
			topicPrompt: topics.prompt,
		})
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(eq(topicPosts.id, topicPostId))
	if (!topicPostRow?.publishedAt) {
		return
	}

	// a link Topic Post with neither page text nor link preview text keeps the summary it has
	const summarizedTopicPost = await toSummarizedTopicPost(topicPostRow)
	if (!summarizedTopicPost) {
		return
	}
	const { topicPostSummaryInput, linkWordCount } = summarizedTopicPost

	// write the summary on the author's key
	const { summary, costDollars } = await summarizeTopicPost({
		...topicPostSummaryInput,
		litellmApiKey: await loadOrProvisionUserLiteLLMKey(topicPostRow.authorUserId),
	})

	// keep the summary only if an edit saved during the call left the words and the link alone, so an older summary
	// never replaces a newer one. a summary that still repeated the page keeps the one stored
	const { title, html, linkUrl } = topicPostRow
	const isSameLinkUrl = sql`${topicPosts.linkUrl} is not distinct from ${linkUrl}`
	const isSameText = sql`${topicPosts.title} = ${title} and ${topicPosts.html} = ${html} and ${isSameLinkUrl}`
	const [summarizedRow] = await db
		.update(topicPosts)
		.set({
			...(summary === null
				? {}
				: { summary: sql`case when ${isSameText} then ${summary} else ${topicPosts.summary} end` }),
			// a link Topic Post keeps the word count of its page's text while its link is the same
			...(linkWordCount === null
				? {}
				: {
						linkWordCount: sql`case when ${isSameLinkUrl} then ${linkWordCount} else ${topicPosts.linkWordCount} end`,
					}),
			// the call's cost adds to what every summary of the Topic Post cost together either way
			cost: sql`${topicPosts.cost} + ${costDollars}`,
		})
		.where(eq(topicPosts.id, topicPostId))
		.returning({ topicId: topicPosts.topicId })

	// the visitor pages that show the post's summary leave the cache
	if (summarizedRow) {
		await clearVisitorPagesOfTopic(summarizedRow.topicId)
	}
}

// the Topic Post's words, its link, and its Topic, as the summary reads them
type SummarizedTopicPostRow = {
	title: string
	html: string
	kind: TopicPostKind
	linkUrl: string | null
	topicName: string
	topicPrompt: string
}

// what the summary is written from, and the word count of a link Topic Post's page text
type SummarizedTopicPost = { topicPostSummaryInput: TopicPostSummaryInput; linkWordCount: number | null }

// what the summary is written from: a written Topic Post's words, or a link Topic Post's with its page's stored text,
// or else its link preview's text, and its Topic. a link Topic Post with neither returns null
async function toSummarizedTopicPost(topicPostRow: SummarizedTopicPostRow): Promise<SummarizedTopicPost | null> {
	// a written Topic Post's summary reads its words alone
	const { title, html, topicName, topicPrompt } = topicPostRow
	const linkUrl = toLinkTopicPostUrl(topicPostRow)
	if (!linkUrl) {
		return { topicPostSummaryInput: { title, html }, linkWordCount: null }
	}

	// a link Topic Post's reads its article's text, whose words are counted only if it is the page's own
	const articleText = await loadLinkTopicPostArticleText({ linkUrl })
	if (!articleText) {
		return null
	}
	const pageText = articleText.text
	return {
		topicPostSummaryInput: {
			kind: "link",
			title,
			html,
			linkUrl,
			pageText,
			isLinkPreview: articleText.kind === "linkPreview",
			topicName,
			topicPrompt,
		},
		linkWordCount: articleText.kind === "page" ? toWordCount(pageText) : null,
	}
}
