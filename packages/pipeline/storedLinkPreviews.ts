// fetch the link preview of a url once, and store it for every place that shows the link
// the preview's image is in this app's own object storage
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { linkPreviews } from "@carlnotes/db/schema/chat"
import { resources } from "@carlnotes/db/schema/scans"
import { toLinkPreviewImageKey, uploadAttachment } from "@carlnotes/db/store"
import { encryptChatText } from "@carlnotes/server/privateText"
import { and, eq, inArray, type SQL } from "drizzle-orm"
import { toCanonicalUrl } from "./ingest/normalize"
import {
	fetchLinkPreviewImage,
	fetchLinkPreviewMetadata,
	type LinkPreviewMetaTags,
	toLinkPreviewUrls,
	toNormalizedLinkPreviewUrl,
} from "./linkPreview"

// how long a fetched link preview is served before a fresh fetch
const LINK_PREVIEW_TTL_MS = 7 * DAY_MS

// how long a url without a link preview waits before it is fetched again
const FAILED_LINK_PREVIEW_TTL_MS = 15 * 60 * 1000

// how many links of a chat message get a link preview
const MESSAGE_LINK_PREVIEW_LIMIT = 3

// a stored link preview image's object key and content type
type LinkPreviewImage = { objectKey: string; contentType: string }

/**
 * Returns a text's first links as the urls that their previews are stored under.
 */
export function toStorableLinkPreviewUrls(textWithLinks: string): string[] {
	// a malformed, non-http, or internal url is dropped here and never reaches a fetch
	const storableUrls: string[] = []
	for (const linkUrl of toLinkPreviewUrls(textWithLinks, MESSAGE_LINK_PREVIEW_LIMIT)) {
		try {
			storableUrls.push(toNormalizedLinkPreviewUrl(linkUrl))
		} catch {}
	}
	return storableUrls
}

/**
 * Fetches and stores a url's link preview unless a recent preview is stored. Returns the url that the preview is stored
 * under, or null for a url that can't have a preview.
 */
export async function storeMissingLinkPreview(url: string): Promise<string | null> {
	const [linkPreviewUrl] = toStorableLinkPreviewUrls(url)
	if (linkPreviewUrl && !(await isLinkPreviewStored(linkPreviewUrl))) {
		await fetchAndStoreLinkPreview(linkPreviewUrl, null)
	}
	return linkPreviewUrl ?? null
}

/**
 * Returns whether a url has a link preview that is recent enough to use again. A failed link preview is recent for a
 * shorter time.
 */
export async function isLinkPreviewStored(linkPreviewUrl: string): Promise<boolean> {
	const [linkPreviewRow] = await db
		.select({ status: linkPreviews.status, fetchedAt: linkPreviews.fetchedAt })
		.from(linkPreviews)
		.where(eq(linkPreviews.url, linkPreviewUrl))
	if (!linkPreviewRow) {
		return false
	}

	// a failed url is fetched again sooner, because its host can work again
	const linkPreviewTtlMs = linkPreviewRow.status === "failed" ? FAILED_LINK_PREVIEW_TTL_MS : LINK_PREVIEW_TTL_MS
	return Date.now() - linkPreviewRow.fetchedAt.getTime() < linkPreviewTtlMs
}

/**
 * Returns the object key and the content type of a stored link preview's image, or null if the preview has no image or
 * its page is unsafe.
 */
export async function loadLinkPreviewImage(linkPreviewId: string): Promise<LinkPreviewImage | null> {
	return loadShownLinkPreviewImage(eq(linkPreviews.id, linkPreviewId))
}

/**
 * Loads the stored image of a url's ready link preview with no fetch, or returns null if the preview holds no image or
 * its page is unsafe.
 */
export async function loadLinkPreviewImageByUrl(url: string): Promise<LinkPreviewImage | null> {
	const [linkPreviewUrl] = toStorableLinkPreviewUrls(url)
	return linkPreviewUrl
		? loadShownLinkPreviewImage(and(eq(linkPreviews.url, linkPreviewUrl), eq(linkPreviews.status, "ready")))
		: null
}

// the image of the link preview that a filter names, or null without an image or for an unsafe page
async function loadShownLinkPreviewImage(linkPreviewFilter: SQL | undefined): Promise<LinkPreviewImage | null> {
	const [linkPreviewRow] = await db
		.select({
			url: linkPreviews.url,
			imageObjectKey: linkPreviews.imageObjectKey,
			imageContentType: linkPreviews.imageContentType,
		})
		.from(linkPreviews)
		.where(linkPreviewFilter)

	// a link preview without a stored image, or whose page a Scan judged unsafe, has nothing to show
	if (!linkPreviewRow?.imageObjectKey || (await loadUnsafeLinkPreviewUrls([linkPreviewRow.url])).size > 0) {
		return null
	}
	return { objectKey: linkPreviewRow.imageObjectKey, contentType: linkPreviewRow.imageContentType ?? "image/png" }
}

/**
 * Fetches a page and stores its link preview. Stores a failure too, so a dead link is not fetched with each message.
 */
export async function fetchAndStoreLinkPreview(linkPreviewUrl: string, teamId: string | null): Promise<void> {
	try {
		// the page's own tags. the fetch rejects an internal address on any redirect hop
		const linkPreviewMetaTags = await fetchLinkPreviewMetadata(linkPreviewUrl)
		if (!linkPreviewMetaTags.title && !linkPreviewMetaTags.description) {
			await storeFailedLinkPreview(linkPreviewUrl, teamId)
			return
		}

		// the row is stored before the image, so its id names the image's object key. a url a Scan judged unsafe gets
		// its title and description and no image
		const linkPreviewId = await storeReadyLinkPreview({ linkPreviewUrl, teamId, linkPreviewMetaTags })
		const isUnsafePage = (await loadUnsafeLinkPreviewUrls([linkPreviewUrl])).size > 0
		if (linkPreviewId && linkPreviewMetaTags.imageUrl && !isUnsafePage) {
			await storeLinkPreviewImage({ linkPreviewId, imageUrl: linkPreviewMetaTags.imageUrl })
		}
	} catch (error) {
		// an internal address, a dead host and a page that isn't HTML each record a failure
		console.error(`link preview failed for ${linkPreviewUrl}`, error)
		await storeFailedLinkPreview(linkPreviewUrl, teamId)
	}
}

/**
 * Returns the link preview urls whose page a Scan judged unsafe, read in one query from the Resources stored under
 * their canonical urls.
 */
export async function loadUnsafeLinkPreviewUrls(linkPreviewUrls: string[]): Promise<Set<string>> {
	// a batch with no urls needs no query, and each url is matched by the canonical form its Resource is stored under
	if (linkPreviewUrls.length === 0) {
		return new Set()
	}

	// the unsafe Resources among the canonical urls, each mapped back to every preview url that shares it
	const urlsByCanonicalUrl = Map.groupBy(linkPreviewUrls, (url) => toCanonicalUrl(url))
	const unsafeResourceRows = await db
		.select({ url: resources.url })
		.from(resources)
		.where(and(inArray(resources.url, [...urlsByCanonicalUrl.keys()]), eq(resources.isUnsafe, true)))
	return new Set(unsafeResourceRows.flatMap((resourceRow) => urlsByCanonicalUrl.get(resourceRow.url) ?? []))
}

type StoreReadyLinkPreviewOptions = {
	linkPreviewUrl: string
	teamId: string | null
	linkPreviewMetaTags: LinkPreviewMetaTags
}

// store a fetched link preview and return its id, which the image's object key is named after
async function storeReadyLinkPreview({
	linkPreviewUrl,
	teamId,
	linkPreviewMetaTags,
}: StoreReadyLinkPreviewOptions): Promise<string> {
	// encrypt the page's words as a chat message is encrypted. an image that the page had before
	// goes, until the one it has now is stored
	const linkPreviewValues = {
		title: linkPreviewMetaTags.title ? encryptChatText(linkPreviewMetaTags.title) : null,
		description: linkPreviewMetaTags.description ? encryptChatText(linkPreviewMetaTags.description) : null,
		imageObjectKey: null,
		imageContentType: null,
		status: "ready" as const,
		fetchedByTeamId: teamId,
		fetchedAt: new Date(),
	}

	// a url two teams fetched at the same moment keeps one row, refreshed with this fetch
	const [linkPreviewRow] = await db
		.insert(linkPreviews)
		.values({ url: linkPreviewUrl, ...linkPreviewValues })
		.onConflictDoUpdate({ target: linkPreviews.url, set: linkPreviewValues })
		.returning({ id: linkPreviews.id })
	return linkPreviewRow?.id ?? ""
}

// record a url that could not be previewed
async function storeFailedLinkPreview(linkPreviewUrl: string, teamId: string | null): Promise<void> {
	await db
		.insert(linkPreviews)
		.values({ url: linkPreviewUrl, status: "failed", fetchedByTeamId: teamId, fetchedAt: new Date() })
		.onConflictDoUpdate({
			target: linkPreviews.url,
			set: { status: "failed", fetchedByTeamId: teamId, fetchedAt: new Date() },
		})
}

// fetch the page's image once and store it here, so no user's browser ever reaches the third-party host
async function storeLinkPreviewImage({
	linkPreviewId,
	imageUrl,
}: {
	linkPreviewId: string
	imageUrl: string
}): Promise<void> {
	// an image that is missing, too large, or not a type served inline leaves the card with its text alone
	try {
		// the bytes go to object storage under a key the link preview id names
		const linkPreviewImage = await fetchLinkPreviewImage(imageUrl)
		const imageObjectKey = toLinkPreviewImageKey(linkPreviewId)
		await uploadAttachment(imageObjectKey, linkPreviewImage.bytes, linkPreviewImage.contentType)

		// the row points at the stored image only once the bytes are in place
		await db
			.update(linkPreviews)
			.set({ imageObjectKey, imageContentType: linkPreviewImage.contentType })
			.where(eq(linkPreviews.id, linkPreviewId))
	} catch (error) {
		console.error(`link preview image failed for ${imageUrl}`, error)
	}
}
