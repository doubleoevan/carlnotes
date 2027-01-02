// the link preview card a link in a chat message gets: fetched once at post-time, stored under its url, and served from this origin
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { HOUR_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { linkPreviews } from "@carlnotes/db/schema/chat"
import {
	fetchAndStoreLinkPreview,
	isLinkPreviewStored,
	loadUnsafeLinkPreviewUrls,
	storeMissingLinkPreview,
	toStorableLinkPreviewUrls,
} from "@carlnotes/pipeline/storedLinkPreviews"
import { toYoutubeVideoId } from "@carlnotes/pipeline/transcripts"
import { decryptChatText } from "@carlnotes/server/privateText"
import { and, eq, gte, inArray } from "drizzle-orm"
import { attachLinkPreviewFaviconPaths } from "../favicons"

// how many links one team can fetch in an hour. past this a chat message reuses the cache or goes without a card
const TEAM_PREVIEW_FETCHES_PER_HOUR = 20

/**
 * Fetch and store the link previews for a chat message's first links up to a limit.
 * A chat room message names its team, whose hourly limit bounds the fetches. A private chat message passes none.
 */
export async function saveLinkPreviews(content: string, teamId?: string): Promise<void> {
	// a stored link preview is what makes the same link in many chat messages cost one fetch
	for (const linkPreviewUrl of toStorableLinkPreviewUrls(content)) {
		if (await isLinkPreviewStored(linkPreviewUrl)) {
			continue
		}

		// the hourly limit is per team, so one chat room pasting links cannot spend every team's fetch budget
		if (teamId && !(await isTeamUnderFetchLimit(teamId))) {
			return
		}
		await fetchAndStoreLinkPreview(linkPreviewUrl, teamId ?? null)
	}
}

/**
 * The stored link preview for one url, fetching and caching it when nothing usable is stored yet.
 * Null if the page offers no link preview or the last fetch failed.
 */
export async function loadOrFetchLinkPreview(url: string): Promise<ChatLinkPreview | null> {
	const linkPreviewUrl = await storeMissingLinkPreview(url)
	return linkPreviewUrl ? loadStoredLinkPreviewCard(linkPreviewUrl) : null
}

/**
 * Loads the stored link preview for one url, however old, with no fetch. Returns null if none is stored or the last
 * fetch failed.
 */
export async function loadStoredLinkPreview(url: string): Promise<ChatLinkPreview | null> {
	const [linkPreviewUrl] = toStorableLinkPreviewUrls(url)
	return linkPreviewUrl ? loadStoredLinkPreviewCard(linkPreviewUrl) : null
}

// the card of a stored, ready link preview, with its host's icon if one is stored
async function loadStoredLinkPreviewCard(linkPreviewUrl: string): Promise<ChatLinkPreview | null> {
	// only a ready row has a card to show
	const [linkPreviewRow] = await db
		.select()
		.from(linkPreviews)
		.where(and(eq(linkPreviews.url, linkPreviewUrl), eq(linkPreviews.status, "ready")))

	// the card, with no image for a page a Scan judged unsafe, and its host's icon
	const unsafeUrls = await loadUnsafeLinkPreviewUrls(linkPreviewRow ? [linkPreviewRow.url] : [])
	const chatLinkPreview = linkPreviewRow ? toLinkPreviewCard(linkPreviewRow, unsafeUrls) : null
	if (chatLinkPreview) {
		await attachLinkPreviewFaviconPaths([chatLinkPreview])
	}
	return chatLinkPreview
}

/**
 * The link previews for a batch of chat messages, keyed by chat message id, each chat message's cards in the order its links appear.
 * The private chat reads through this too, keyed by each chat turn's index instead of a chat message id.
 */
export async function loadChatLinkPreviews(
	contentByChatMessageId: Map<number, string>,
): Promise<Map<number, ChatLinkPreview[]>> {
	// the first links in each chat message, which are what its link previews are keyed by
	const urlsByChatMessageId = new Map<number, string[]>()
	for (const [chatMessageId, content] of contentByChatMessageId) {
		const storableUrls = toStorableLinkPreviewUrls(content)
		if (storableUrls.length > 0) {
			urlsByChatMessageId.set(chatMessageId, storableUrls)
		}
	}

	// a batch with no links needs no query at all
	if (urlsByChatMessageId.size === 0) {
		return new Map()
	}

	// every url's stored link preview in one query. a failed one has no card to show
	const allUrls = [...new Set([...urlsByChatMessageId.values()].flat())]
	const linkPreviewRows = await db
		.select()
		.from(linkPreviews)
		.where(and(inArray(linkPreviews.url, allUrls), eq(linkPreviews.status, "ready")))
	const linkPreviewsByUrl = new Map(linkPreviewRows.map((linkPreviewRow) => [linkPreviewRow.url, linkPreviewRow]))
	const unsafeUrls = await loadUnsafeLinkPreviewUrls(linkPreviewRows.map((linkPreviewRow) => linkPreviewRow.url))

	// each chat message takes the link previews its own links resolved to, and one not stored yet just shows no card
	const linkPreviewsByChatMessageId = new Map<number, ChatLinkPreview[]>()
	for (const [chatMessageId, urls] of urlsByChatMessageId) {
		// the cards keep the order the links appear in, skipping any url without a ready row
		const chatMessageLinkPreviews = urls
			.map((url) => linkPreviewsByUrl.get(url))
			.filter((linkPreviewRow) => linkPreviewRow !== undefined)
			.map((linkPreviewRow) => toLinkPreviewCard(linkPreviewRow, unsafeUrls))
		// a chat message with nothing stored yet is left out entirely
		if (chatMessageLinkPreviews.length > 0) {
			linkPreviewsByChatMessageId.set(chatMessageId, chatMessageLinkPreviews)
		}
	}

	// fill every card's favicon path in one query
	await attachLinkPreviewFaviconPaths([...linkPreviewsByChatMessageId.values()].flat())
	return linkPreviewsByChatMessageId
}

// whether the team has preview link fetches left this hour
async function isTeamUnderFetchLimit(teamId: string): Promise<boolean> {
	// the limit itself bounds the count, so a busy team never scans more rows than it is allowed
	const oneHourAgo = new Date(Date.now() - HOUR_MS)
	const recentLinkPreviewFetchRows = await db
		.select({ id: linkPreviews.id })
		.from(linkPreviews)
		.where(and(eq(linkPreviews.fetchedByTeamId, teamId), gte(linkPreviews.fetchedAt, oneHourAgo)))
		.limit(TEAM_PREVIEW_FETCHES_PER_HOUR)
	return recentLinkPreviewFetchRows.length < TEAM_PREVIEW_FETCHES_PER_HOUR
}

// a stored row as the card the chat messages render, with its text decrypted
function toLinkPreviewCard(linkPreviewRow: typeof linkPreviews.$inferSelect, unsafeUrls: Set<string>): ChatLinkPreview {
	// a page a Scan judged unsafe shows its title and description without its image
	const isImageShown = Boolean(linkPreviewRow.imageObjectKey) && !unsafeUrls.has(linkPreviewRow.url)
	return {
		url: linkPreviewRow.url,
		title: linkPreviewRow.title ? decryptChatText(linkPreviewRow.title) : null,
		description: linkPreviewRow.description ? decryptChatText(linkPreviewRow.description) : null,
		// the image is served from this origin by link preview id, and one that stored none has no path
		imagePath: isImageShown ? `/api/link-previews/${linkPreviewRow.id}/image` : null,
		faviconPath: null,
		// a YouTube link's card plays the video in place instead of only linking out
		youtubeVideoId: toYoutubeVideoId(linkPreviewRow.url),
	}
}
