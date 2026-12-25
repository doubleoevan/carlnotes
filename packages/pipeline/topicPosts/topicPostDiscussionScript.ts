// a Topic Post Discussion's script: the prompt, the model call that writes a draft, the checks a draft passes in code,
// and the retry that writes drafts until one passes. a link Topic Post's script comments on the article it shares
// with its own prompt, and a turn that reads the article aloud is rejected

import { type PodcastEpisodeTurn, podcastEpisodeTurnPayload } from "@carlnotes/contracts/payloads"
import { toTranscriptText } from "@carlnotes/contracts/podcastEpisodes"
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { toSharedCommentLine } from "@carlnotes/contracts/socialText"
import { toHtmlText, toOneLineText } from "@carlnotes/contracts/text"
import { toWordCount } from "@carlnotes/contracts/topicPosts"
import { premiumModelCost } from "@carlnotes/models/budget"
import { LOW_REASONING_PROVIDER_OPTIONS, scoreModel } from "@carlnotes/models/models"
import { loadCurrentDayContext } from "@carlnotes/models/prompts/currentDayContext"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { toTopicMemoryPromptTemplate } from "@carlnotes/models/prompts/topicMemoryBackground"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, Output } from "ai"
import { z } from "zod"
import { throwScriptDraftError, writeCheckedScriptDraft } from "../podcast/generatePodcastEpisodeScript"
import { toPodcastEpisodeHostsBlock } from "../podcast/podcastEpisodeHosts"
import { isUsernameSpoken, RejectedScriptError } from "../podcast/podcastEpisodeScript"
import { findRepeatedPageText, type PageTextIndex, toPageTextIndex } from "./pageTextRuns"

// how many words the hosts speak in a minute, and the longest a discussion runs, which is under a Podcast Episode's
// shortest length
const WORDS_PER_MINUTE = 150
const MAX_DISCUSSION_MINUTES = 7

// a written Topic Post's discussion holds half as many words as the Topic Post, between two and four minutes
const TOPIC_POST_WORDS_PER_DISCUSSION_WORD = 2
const MIN_TOPIC_POST_DISCUSSION_WORDS = 300
const MAX_TOPIC_POST_DISCUSSION_WORDS = 600

// a link Topic Post's discussion holds two minutes whatever its article's length
const LINK_TOPIC_POST_DISCUSSION_WORDS = 2 * WORDS_PER_MINUTE

// the words each read Comment's exchange adds, which is half a minute, and the share of the most words a prompt
// asks for at the least
const COMMENT_EXCHANGE_WORDS = 75
const MIN_DISCUSSION_WORD_SHARE = 0.75

// the most words any discussion may hold, which is seven minutes at the hosts' speaking rate
export const MAX_DISCUSSION_WORDS = MAX_DISCUSSION_MINUTES * WORDS_PER_MINUTE

// how much of a post's text, and how many Comments, one prompt holds
export const MAX_DISCUSSION_TOPIC_POST_CHARS = 16_000
export const MAX_DISCUSSION_COMMENTS = 6

// what a prompt says in place of an input it has none of
const NO_INPUT = "none"

// what the hosts call an author whose username is not said aloud
export const UNNAMED_AUTHOR = "the author"

// what one discussion call writes: the one or two points it chose first, which keep the turns on them, and the turns
// the two hosts say
export const topicPostDiscussionPayload = z.object({
	points: z
		.array(z.string())
		.min(1)
		.max(2)
		.describe("the one or two points the conversation spends its time on, chosen before the turns, in your own words"),
	turns: z.array(podcastEpisodeTurnPayload).min(2),
})

// what one link discussion call writes: its points, then the rest of the article that no turn mentions, then the turns
const linkTopicPostDiscussionPayload = z.object({
	points: topicPostDiscussionPayload.shape.points,
	leftOut: z
		.array(z.string())
		.describe("every other section, finding, and number of the article, a few words each, that no turn mentions"),
	turns: topicPostDiscussionPayload.shape.turns,
})

// a Comment the hosts may read: its commenter's username and what they wrote
export type DiscussionComment = { username: string; body: string }

// the article a link Topic Post shares: its link, and its page's stored text, or its link preview's title and
// description for a page that was not read, or null for a page with neither
export type DiscussionLinkPage = { linkUrl: string; pageText: string | null }

// what a discussion is written from: the post's title and stored body, its author's username or null for an author
// the hosts do not name, the Comments to read, the starter's note, and the litellm key to bill. a link Topic Post's
// body is its author's note, and its article comes with it
export type TopicPostDiscussionInput = {
	title: string
	html: string
	authorUsername: string | null
	comments: DiscussionComment[]
	// prompt context is optional for private or empty Journals
	hint?: string
	topicMemoryPrompt?: string
	litellmApiKey?: string
	linkPage?: DiscussionLinkPage
}

/**
 * Builds the discussion prompt, with the post, its title, its author, the Comments, the note, and the last draft's
 * rejection each fenced as untrusted, and the post limited in length.
 */
export async function buildTopicPostDiscussionPrompt(
	topicPostDiscussionInput: TopicPostDiscussionInput,
	rejectionReason?: string,
): Promise<BuiltPrompt> {
	const { title, html, authorUsername, comments, hint, topicMemoryPrompt, linkPage } = topicPostDiscussionInput

	// the length the prompt asks for, from the whole Topic Post or article and the Comments the hosts read
	const topicPostText = toHtmlText(html)
	const { minWordCount, maxWordCount } = toDiscussionWordCounts(topicPostDiscussionInput)
	const promptName = linkPage ? "write-link-topic-post-discussion" : "write-topic-post-discussion"
	const [{ template, registryPrompt }, currentDayBlock, discussionBlocks] = await Promise.all([
		fetchPromptTemplate(promptName),
		loadCurrentDayContext(),
		loadTopicPostDiscussionBlocks({ subjectNoun: linkPage ? "article" : "post", minWordCount, maxWordCount }),
	])

	// the inputs both prompts share, and a link Topic Post's article, site, and note in place of a written Topic Post's
	// text
	const sharedVariables = {
		title: toOneLineText(title),
		author: authorUsername ?? UNNAMED_AUTHOR,
		commentsBlock: comments.length > 0 ? comments.map(toSharedCommentLine).join("\n") : NO_INPUT,
		hint: hint?.trim() || NO_INPUT,
		rejectionReason: rejectionReason ?? NO_INPUT,
	}
	const topicPostKindVariables: Record<string, string> = linkPage
		? {
				domain: toHostWithoutWww(linkPage.linkUrl),
				page: toDiscussionPageText(linkPage) ?? NO_INPUT,
				note: topicPostText || NO_INPUT,
			}
		: { post: topicPostText.slice(0, MAX_DISCUSSION_TOPIC_POST_CHARS) }
	const prompt = writePrompt(
		toTopicMemoryPromptTemplate(template, topicMemoryPrompt ?? ""),
		{ ...sharedVariables, ...topicPostKindVariables },
		{
			...discussionBlocks,
			hostsBlock: await toPodcastEpisodeHostsBlock(),
			currentDayBlock,
			topicMemoryBlock: topicMemoryPrompt ?? "",
		},
	)
	return { prompt, name: promptName, registryPrompt }
}

// the noun both discussion prompts call the Topic Post by, and the fewest and the most words a discussion asks for
type LoadTopicPostDiscussionBlocksOptions = { subjectNoun: string; minWordCount: number; maxWordCount: number }

// the opening, the numbers rule, the hosts' opinions, the comments and note bullets, and the length line both
// discussion prompts share, each written before it is spliced
async function loadTopicPostDiscussionBlocks({
	subjectNoun,
	minWordCount,
	maxWordCount,
}: LoadTopicPostDiscussionBlocksOptions): Promise<Record<string, string>> {
	const discussionLengthVariables = { minWords: String(minWordCount), maxWords: String(maxWordCount) }
	const [openingBlock, numbersBlock, opinionsBlock, commentsAndNoteBlock, discussionInstructionsBlock, lengthBlock] =
		await Promise.all([
			loadPromptFragment("topic-post-discussion-opening", { subjectNoun }),
			loadPromptFragment("topic-post-discussion-numbers", { subjectNoun }),
			loadPromptFragment("topic-post-discussion-opinions"),
			loadPromptFragment("topic-post-discussion-comments-and-note"),
			loadPromptFragment("topic-post-discussion-instructions"),
			loadPromptFragment("topic-post-discussion-length", discussionLengthVariables),
		])
	return { openingBlock, numbersBlock, opinionsBlock, commentsAndNoteBlock, discussionInstructionsBlock, lengthBlock }
}

/**
 * Writes a discussion's turns on the given key, draft by draft until one passes its checks. Returns the turns with
 * what every draft cost together. Throws a RejectedScriptError if the last draft fails a check.
 */
export async function writeTopicPostDiscussion(
	topicPostDiscussionInput: TopicPostDiscussionInput,
): Promise<{ turns: PodcastEpisodeTurn[]; costDollars: number }> {
	// each draft's cost counts, whether or not the draft passes
	let costDollars = 0
	const usernames = topicPostDiscussionInput.comments.map((discussionComment) => discussionComment.username)
	const { maxWordCount } = toDiscussionWordCounts(topicPostDiscussionInput)

	// the index of the part of a link Topic Post's page the prompt reads, built once for every draft's check
	const { title, linkPage } = topicPostDiscussionInput
	const discussionPageText = linkPage ? toDiscussionPageText(linkPage) : null
	const pageTextIndex = discussionPageText ? toPageTextIndex({ pageText: discussionPageText, title }) : null
	const turns = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
		// write one draft, with why the draft before it was rejected
		const discussionPrompt = await buildTopicPostDiscussionPrompt(topicPostDiscussionInput, rejectionReason)
		const { output: discussionDraft, usage } = await generateText({
			model: scoreModel(topicPostDiscussionInput.litellmApiKey),
			output: Output.object({
				schema: linkPage ? linkTopicPostDiscussionPayload : topicPostDiscussionPayload,
			}),
			prompt: discussionPrompt.prompt,
			providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
			...promptTelemetry(discussionPrompt),
		}).catch(throwScriptDraftError)
		costDollars += premiumModelCost(usage)
		return toCheckedDiscussionTurns({
			turns: discussionDraft.turns,
			usernames,
			maxWordCount,
			isLastScriptDraft,
			pageTextIndex,
		})
	})
	return { turns, costDollars }
}

// the part of a link Topic Post's page that its prompt reads, or null for a page with no text
function toDiscussionPageText(linkPage: DiscussionLinkPage): string | null {
	return linkPage.pageText?.slice(0, MAX_DISCUSSION_TOPIC_POST_CHARS) || null
}

// a draft's turns, the usernames of the Comments it was given to read, the most words its prompt asked for, whether it
// is the call's last draft, and the index of a link Topic Post's page, or null for a Topic Post with no page text
type ToCheckedDiscussionTurnsOptions = {
	turns: PodcastEpisodeTurn[]
	usernames: string[]
	maxWordCount: number
	isLastScriptDraft: boolean
	pageTextIndex: PageTextIndex | null
}

/**
 * Returns a draft's turns if both hosts speak, the script stays inside seven minutes, no turn repeats 10 words in a
 * row of a link Topic Post's page outside its title or one of its sentences with a word or two changed, and every
 * Comment it was given is credited by its commenter's username as a whole word. Throws a RejectedScriptError that says
 * what failed. A last draft that leaves a Comment uncredited passes, and a last draft that still reads the page aloud
 * fails.
 */
export function toCheckedDiscussionTurns({
	turns,
	usernames,
	maxWordCount,
	isLastScriptDraft,
	pageTextIndex,
}: ToCheckedDiscussionTurnsOptions): PodcastEpisodeTurn[] {
	// both hosts speak
	const speakers = new Set(turns.map((turn) => turn.speaker))
	if (speakers.size < 2) {
		throw new RejectedScriptError("only one host speaks. both hosts must speak")
	}

	// the script stays inside seven minutes at the hosts' speaking rate
	const spokenText = turns.map((turn) => toTranscriptText(turn.text)).join(" ")
	const wordCount = toWordCount(spokenText)
	if (wordCount > MAX_DISCUSSION_WORDS) {
		throw new RejectedScriptError(`the script has ${wordCount} words. write at most ${maxWordCount}`)
	}

	// no turn reads a link Topic Post's article aloud
	const repeatedPageText = pageTextIndex ? findTurnsRepeatedPageText(turns, pageTextIndex) : null
	if (repeatedPageText) {
		throw new RejectedScriptError(
			`a host reads the article aloud: "${repeatedPageText}". put every point in the host's own words`,
		)
	}

	// each Comment given is credited by name
	const uncreditedUsernames = usernames.filter((username) => !isUsernameSpoken(spokenText, username))
	if (uncreditedUsernames.length > 0 && !isLastScriptDraft) {
		throw new RejectedScriptError(
			`these commenters are not named: ${uncreditedUsernames.join(", ")}. say each username exactly as written`,
		)
	}
	return turns
}

// the first words of the page that a turn repeats, or null
function findTurnsRepeatedPageText(turns: PodcastEpisodeTurn[], pageTextIndex: PageTextIndex): string | null {
	// the first turn that repeats the page
	for (const turn of turns) {
		const repeatedPageText = findRepeatedPageText(toTranscriptText(turn.text), pageTextIndex)
		if (repeatedPageText) {
			return repeatedPageText
		}
	}
	return null
}

/**
 * Returns the fewest and the most words a discussion's prompt asks for. A longer written Topic Post and each Comment
 * the hosts read make the discussion longer, and it never runs past seven minutes. A link Topic Post's own share is two
 * minutes whatever its article's length.
 */
export function toDiscussionWordCounts({
	html,
	comments,
	linkPage,
}: Pick<TopicPostDiscussionInput, "html" | "comments" | "linkPage">): {
	minWordCount: number
	maxWordCount: number
} {
	// the Topic Post's own share: two minutes for a link Topic Post, or half a written Topic Post's length between two
	// and four minutes
	const halfTopicPostWordCount = Math.round(toWordCount(toHtmlText(html)) / TOPIC_POST_WORDS_PER_DISCUSSION_WORD)
	const topicPostDiscussionWordCount = linkPage
		? LINK_TOPIC_POST_DISCUSSION_WORDS
		: Math.min(MAX_TOPIC_POST_DISCUSSION_WORDS, Math.max(MIN_TOPIC_POST_DISCUSSION_WORDS, halfTopicPostWordCount))

	// one short exchange for each Comment, and the fewest words as a round share of the most
	const commentsWordCount = comments.length * COMMENT_EXCHANGE_WORDS
	const maxWordCount = Math.min(MAX_DISCUSSION_WORDS, topicPostDiscussionWordCount + commentsWordCount)
	return { minWordCount: Math.round((maxWordCount * MIN_DISCUSSION_WORD_SHARE) / 10) * 10, maxWordCount }
}
