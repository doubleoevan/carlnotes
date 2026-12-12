// what Carl reads of the article a link Topic Post shares: its page's stored text, or its stored link preview's title
// and description if the page has none
import { toCanonicalUrl } from "@carlnotes/contracts/canonicalUrl"
import { db } from "@carlnotes/db"
import { linkPreviews } from "@carlnotes/db/schema/chat"
import { decryptChatText } from "@carlnotes/server/privateText"
import { and, eq } from "drizzle-orm"
import { loadStoredPage } from "../ingest/url"
import { toNormalizedLinkPreviewUrl } from "../linkPreview"

// an article's text, and where it came from: its page's stored text, or its link preview's title and description
export type LinkTopicPostArticleText = { kind: "page" | "linkPreview"; text: string }

// the article's link, and the most characters of its page's text to read, or none for the whole page
type LoadLinkTopicPostArticleTextOptions = { linkUrl: string; maxChars?: number }

/**
 * Loads what Carl reads of a link Topic Post's article: its page's stored text at any age, or its stored link
 * preview's title and description for a page with none. Returns null for a page marked unsafe and one with neither.
 */
export async function loadLinkTopicPostArticleText({
	linkUrl,
	maxChars,
}: LoadLinkTopicPostArticleTextOptions): Promise<LinkTopicPostArticleText | null> {
	// the page's stored text, with none for a page marked unsafe
	const storedPage = await loadStoredPage(toCanonicalUrl(linkUrl), { isStaleTextAccepted: true, maxChars })
	if (storedPage?.isUnsafe) {
		return null
	}
	if (storedPage?.markdown?.trim()) {
		return { kind: "page", text: storedPage.markdown }
	}

	// the link preview's title and description in place of a page with no stored text
	const linkPreviewText = await loadLinkPreviewText(linkUrl)
	return linkPreviewText ? { kind: "linkPreview", text: linkPreviewText } : null
}

// a link's stored link preview title and description as one text, a paragraph each, or null if no ready preview holds
// either
async function loadLinkPreviewText(linkUrl: string): Promise<string | null> {
	// the link's normalized url, or null for a link the url guard refuses
	let linkPreviewUrl: string
	try {
		linkPreviewUrl = toNormalizedLinkPreviewUrl(linkUrl)
	} catch {
		return null
	}

	// the ready preview stored under that url
	const [linkPreviewRow] = await db
		.select({ title: linkPreviews.title, description: linkPreviews.description })
		.from(linkPreviews)
		.where(and(eq(linkPreviews.url, linkPreviewUrl), eq(linkPreviews.status, "ready")))

	// the title and the description, decrypted, with a missing one and one that fails to decrypt left out
	const storedLinkPreviewTexts = [linkPreviewRow?.title, linkPreviewRow?.description]
	const decryptedLinkPreviewTexts = storedLinkPreviewTexts.map((storedLinkPreviewText) =>
		storedLinkPreviewText ? decryptChatText(storedLinkPreviewText)?.trim() : null,
	)
	const linkPreviewText = decryptedLinkPreviewTexts.filter(Boolean).join("\n\n")
	return linkPreviewText || null
}
