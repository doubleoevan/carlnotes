// the documents served beside the pages, and the redirect from the old /pricing path.
// the documents are public inspection badges, the feeds, the sitemap, the llms files, the IndexNow key, and security.txt

import { toAppleAppSiteAssociation, toAssetLinks } from "@carlnotes/contracts/appLinkPaths"
import { MOBILE_APP_BUNDLE_IDENTIFIER } from "@carlnotes/contracts/mobileApp"
import type { PodcastEpisodeFormat } from "@carlnotes/contracts/podcast"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { toBot } from "@carlnotes/contracts/userAgent"
import { db } from "@carlnotes/db"
import { cacheJson } from "@carlnotes/db/redis"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { toTopicFeedXmlKey } from "@carlnotes/db/topicFeedCaches"
import { trackEvent } from "@carlnotes/server/analytics"
import { appUrl } from "@carlnotes/server/appUrl"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, eq, isNull } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { isAllowed } from "./authorization"
import { loadPages } from "./content"
import type { AppEnv } from "./currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL, setRenderedCacheHeaders } from "./edgeCache"
import { readInspectionReadmeBadge } from "./inspection/inspectionReadmeBadge"
import {
	loadPodcastFeedTokenListener,
	loadRenderedPodcastFeed,
	toPodcastFeedResponse,
} from "./podcast/podcastFeedTokens"
import { loadReleases, toReleasePath, toReleaseSummary } from "./releases"
import { NOINDEX_HEADER } from "./responseHeaders"
import { loadDocsPages, loadLlmsTxtRows, toLlmsFullTxt, toLlmsTxt, toSecurityTxt, toSitemapXml } from "./seo"
import { toSiteFeedXml, toTopicFeedXml } from "./share/feed"

// how long the sitemap, llms.txt, and each Topic's RSS feed are kept in Redis before a read builds them again
const DOCUMENT_CACHE_TTL_MS = 10 * MINUTE_MS

// the document routes
export const documentsRoute = new Hono<AppEnv>()
	.get("/badge/:file", async (context) => {
		// look up the public inspection by its stable Topic id
		const file = context.req.param("file")
		const svg = file.endsWith(".svg") ? await readInspectionReadmeBadge(file.slice(0, -4)) : null
		if (!svg) {
			return context.text("not found", 404)
		}

		// cache the SVG for five minutes
		return context.body(svg, 200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "max-age=300" })
	})
	// a public Topic's RSS feed, at a path after the Topic's id without its slug
	.get("/topics/:id/feed.xml", async (context) => {
		const topicId = context.req.param("id")
		const topicFeedXml = await cacheJson({
			key: toTopicFeedXmlKey(topicId),
			ttlMs: DOCUMENT_CACHE_TTL_MS,
			load: () => toTopicFeedXml(topicId, appUrl()),
		})
		if (!topicFeedXml) {
			return context.text("not found", 404)
		}
		// name the public topic this feed is for, for the bot analytics
		context.set("analyticsTopic", { topicId: context.req.param("id"), isPublic: true })
		return context.body(topicFeedXml, 200, toDocumentHeaders("application/rss+xml; charset=utf-8", 900))
	})
	// a public Topic's podcast feed and film feed, after the Topic's id without its slug
	.get("/topics/:id/podcast.xml", (context) =>
		toPublicPodcastFeedResponse({ context, topicId: context.req.param("id"), format: "audio" }),
	)
	.get("/topics/:id/podcast-video.xml", (context) =>
		toPublicPodcastFeedResponse({ context, topicId: context.req.param("id"), format: "video" }),
	)
	// a listener's own podcast feed and film feed of a private or invite Topic, which share one feed token
	.get("/podcast-feeds/:tokenFile", (context) =>
		toListenerPodcastFeedResponse({ context, tokenFile: context.req.param("tokenFile"), format: "audio" }),
	)
	.get("/podcast-video-feeds/:tokenFile", (context) =>
		toListenerPodcastFeedResponse({ context, tokenFile: context.req.param("tokenFile"), format: "video" }),
	)
	// the permanent redirect from the plans page's old path
	.get("/pricing", (context) => context.redirect("/plans", 301))
	// the llms.txt index of the site, its docs and blog, the most recently changed public topics,
	// and the newest podcast episodes of the public topics
	.get("/llms.txt", async (context) => {
		// build llms.txt from the docs, the blog, the public topics, and the public topics' podcast episodes, and keep it
		const llmsTxt = await cacheJson({
			key: "llms-txt",
			ttlMs: DOCUMENT_CACHE_TTL_MS,
			load: async () => {
				const [docsPages, blogPages, llmsTxtRows] = await Promise.all([
					loadDocsPages(),
					loadPages("blog"),
					loadLlmsTxtRows(),
				])
				return toLlmsTxt({ appUrl: appUrl(), docsPages, blogPages, ...llmsTxtRows })
			},
		})
		return context.body(llmsTxt, 200, { ...toDocumentHeaders("text/plain; charset=utf-8", 900), ...NOINDEX_HEADER })
	})
	// the long form of llms.txt, with the docs and blog bodies in full
	.get("/llms-full.txt", async (context) => {
		const [docsPages, blogPages] = await Promise.all([loadDocsPages(), loadPages("blog")])
		const llmsFullTxt = toLlmsFullTxt({ appUrl: appUrl(), docsPages, blogPages })
		return context.body(llmsFullTxt, 200, {
			...toDocumentHeaders("text/plain; charset=utf-8", 900),
			...NOINDEX_HEADER,
		})
	})
	// the site-wide feed: the blog posts and the release notes
	.get("/feed.xml", async (context) => {
		const blogItems = (await loadPages("blog")).map((page) => ({
			title: page.title,
			url: `${appUrl()}/blog/${page.slug}`,
			explanation: page.description,
			publishedAt: new Date(page.date),
		}))

		// each release reads as its own item, pointing at its own page and dated by when it went out.
		// a failed releases read is logged and dropped, so the feed still serves the blog
		const releaseItems = await loadReleases()
			.then((releases) =>
				releases.map((release) => ({
					title: release.name,
					url: `${appUrl()}${toReleasePath(release.tag)}`,
					explanation: toReleaseSummary(release.body).trim(),
					publishedAt: release.releasedAt,
				})),
			)
			.catch((error) => {
				console.error("feed releases read failed", error)
				return []
			})
		return context.body(
			toSiteFeedXml(appUrl(), [...blogItems, ...releaseItems]),
			200,
			toDocumentHeaders("application/rss+xml; charset=utf-8", 900),
		)
	})
	// the key file IndexNow reads to check a notification came from this site
	.get("/indexnow.txt", (context) => {
		const indexNowKey = Bun.env.INDEXNOW_KEY
		return indexNowKey ? context.text(indexNowKey) : context.notFound()
	})
	// the domain association documents the stores verify app links against, each from its Doppler value and 404 while
	// the value is unset
	.get("/.well-known/apple-app-site-association", (context) => {
		const appleTeamId = Bun.env.APPLE_TEAM_ID
		if (!appleTeamId) {
			return context.notFound()
		}
		return context.body(
			JSON.stringify(toAppleAppSiteAssociation({ appleTeamId, bundleIdentifier: MOBILE_APP_BUNDLE_IDENTIFIER })),
			200,
			toDocumentHeaders("application/json", 3600),
		)
	})
	.get("/.well-known/assetlinks.json", (context) => {
		// the fingerprints, or 404 while none is set
		const fingerprints = toSigningFingerprints(Bun.env.ANDROID_SIGNING_FINGERPRINTS)
		if (fingerprints.length === 0) {
			return context.notFound()
		}
		return context.body(
			JSON.stringify(toAssetLinks({ packageName: MOBILE_APP_BUNDLE_IDENTIFIER, sha256CertFingerprints: fingerprints })),
			200,
			toDocumentHeaders("application/json", 3600),
		)
	})
	// the vulnerability contact file, with an expiry a year from each request
	.get("/.well-known/security.txt", (context) => {
		return context.body(toSecurityTxt(appUrl()), 200, {
			...toDocumentHeaders("text/plain; charset=utf-8", 3600),
			...NOINDEX_HEADER,
		})
	})
	// the crawler map of every public page, generated from live data and kept in Redis for ten minutes, whatever the
	// request's query string
	.get("/sitemap.xml", async (context) => {
		const sitemapXml = await cacheJson({
			key: "sitemap-xml",
			ttlMs: DOCUMENT_CACHE_TTL_MS,
			load: async () => {
				const blogPaths = ["/blog", ...(await loadPages("blog")).map((blogPage) => `/blog/${blogPage.slug}`)]
				return toSitemapXml(appUrl(), blogPaths)
			},
		})
		return context.body(sitemapXml, 200, toDocumentHeaders("application/xml; charset=utf-8", 3600))
	})

// the signing fingerprints as Doppler lists them, comma separated, trimmed, and without empties
function toSigningFingerprints(value: string | undefined): string[] {
	return (value ?? "")
		.split(",")
		.map((fingerprint) => fingerprint.trim())
		.filter((fingerprint) => fingerprint.length > 0)
}

// the headers of a document response, cached publicly for maxAgeSeconds
function toDocumentHeaders(contentType: string, maxAgeSeconds: number): Record<string, string> {
	return { "Content-Type": contentType, "Cache-Control": `public, max-age=${maxAgeSeconds}` }
}

// a feed request's context, and the feed's format
type PodcastFeedRequest = { context: Context<AppEnv>; format: PodcastEpisodeFormat }

/**
 * Returns a public Topic's podcast feed or film feed, shared at the edge like a rendered page, or a 404.
 */
async function toPublicPodcastFeedResponse({
	context,
	topicId,
	format,
}: PodcastFeedRequest & { topicId: string }): Promise<Response> {
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))

	// only a public topic with a published podcast episode has a public feed
	const renderedPodcastFeed =
		topic?.visibility === "public" && (!topic.inspectionKind || (await isAllowed(null, "topic:view", topic)))
			? await loadRenderedPodcastFeed({ topic, listener: null, format })
			: null
	if (!isPodcastEpisodeRecordingConfigured() || !renderedPodcastFeed?.xml.includes("<item>")) {
		return context.text("not found", 404)
	}

	// return 304 for a current feed
	context.set("analyticsTopic", { topicId, isPublic: true })
	const podcastFeedResponse = toPodcastFeedResponse({ context, renderedPodcastFeed, routeHeaders: {} })

	// keep Tech Stack feeds out of the shared edge cache
	if (topic?.inspectionKind === "upgrades") {
		podcastFeedResponse.headers.set("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
	} else {
		setRenderedCacheHeaders(context.req.raw, podcastFeedResponse)
	}
	return podcastFeedResponse
}

/**
 * Returns a listener's own podcast feed or film feed of a private or invite Topic. The podcast feed token alone grants
 * access, and nothing caches or indexes the feed.
 */
async function toListenerPodcastFeedResponse({
	context,
	tokenFile,
	format,
}: PodcastFeedRequest & { tokenFile: string }): Promise<Response> {
	// read the podcast feed token from the file name, and look up its listener
	const podcastFeedToken = tokenFile.replace(/\.xml$/, "")
	const podcastFeedTokenListener = isPodcastEpisodeRecordingConfigured()
		? await loadPodcastFeedTokenListener(podcastFeedToken)
		: null

	// load the Topic that the podcast feed token opens, or respond 404
	const [topic] = podcastFeedTokenListener
		? await db.select().from(topics).where(eq(topics.id, podcastFeedTokenListener.topicId))
		: []
	if (!podcastFeedTokenListener || !topic || topic.inspectionKind) {
		return context.text("not found", 404)
	}
	context.set("analyticsTopic", { topicId: topic.id, isPublic: topic.visibility === "public" })

	// report a podcast app's first GET of this feed token as the feed added to that app
	const bot = toBot(context.req.header("user-agent"))
	if (bot?.kind === "podcastApp" && context.req.method === "GET") {
		const [firstFetchedRow] = await db
			.update(podcastFeedTokens)
			.set({ firstFetchedAt: new Date() })
			.where(and(eq(podcastFeedTokens.token, podcastFeedToken), isNull(podcastFeedTokens.firstFetchedAt)))
			.returning({ id: podcastFeedTokens.id })
		// the row comes back only on the first fetch
		if (firstFetchedRow) {
			trackEvent("podcast_feed_added", podcastFeedTokenListener.userId, {
				entryPoint: "feed",
				topicId: topic.id,
				isTopicPublic: topic.visibility === "public",
				client: bot.name,
			})
		}
	}

	// respond with the listener's own feed, or a 304 if the listener's copy is current
	const listener = { userId: podcastFeedTokenListener.userId, token: podcastFeedToken }
	const renderedPodcastFeed = await loadRenderedPodcastFeed({ topic, listener, format })
	const routeHeaders = { ...NOINDEX_HEADER, "Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL }
	return toPodcastFeedResponse({ context, renderedPodcastFeed, routeHeaders })
}
