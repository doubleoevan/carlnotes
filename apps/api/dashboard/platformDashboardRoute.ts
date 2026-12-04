// Public reads project one series from a single version. Readers of every access level see the same numbers.

import {
	EMPTY_PLATFORM_DASHBOARD_SERIES,
	EMPTY_PLATFORM_DASHBOARD_SUMMARY,
	type PlatformDashboardPageRead,
	type PlatformDashboardWindow,
	platformDashboardParam,
	platformDashboardSeriesParam,
	toPlatformDashboardFallback,
	toPlatformDashboardHeading,
	toPlatformDashboardPath,
} from "@carlnotes/contracts/platformDashboard"
import { toPageTitle } from "@carlnotes/contracts/seo"
import { readPlatformDashboardRevision, readPlatformDashboardSnapshot } from "@carlnotes/db/platformDashboardSnapshots"
import { deleteRedisKeys } from "@carlnotes/db/redis"
import { readVisitorPage, toVisitorPlatformDashboardPageKey } from "@carlnotes/db/visitorPageCaches"
import { appUrl } from "@carlnotes/server/appUrl"
import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { renderedPageReadCacheHeaders } from "../edgeCache"
import { dashboardReadRateLimiter } from "../rateLimit"

/** Builds the visible text, ranked links and indexable head from the same row, including before the first build. */
export function toPlatformDashboardPage(
	window: PlatformDashboardWindow,
	row: Awaited<ReturnType<typeof readPlatformDashboardSnapshot>>,
	origin: string,
): PlatformDashboardPageRead {
	const summary = row?.summary ?? EMPTY_PLATFORM_DASHBOARD_SUMMARY
	const series = row?.series ?? EMPTY_PLATFORM_DASHBOARD_SERIES
	const paragraph = row?.paragraph ?? toPlatformDashboardFallback(window, summary, series.bars[0])
	// Each window has a self-canonical URL and the same topic order as the HTML.
	const canonicalUrl = origin + toPlatformDashboardPath(window)
	const cardTitle = toPlatformDashboardHeading(window)
	const itemListElement = series.bars.map((bar, index) => ({
		"@type": "ListItem",
		position: index + 1,
		name: bar.title,
		url: new URL(bar.path, origin).href,
	}))
	return {
		version: row?.contentHash ?? "empty",
		series,
		summary,
		paragraph,
		head: {
			title: toPageTitle(cardTitle),
			cardTitle,
			description: paragraph,
			canonicalUrl,
			cardUrl: canonicalUrl,
			imageUrl: `${origin}/opengraph-image.png`,
			isIndexed: true,
			feedUrl: null,
			jsonLd: { "@context": "https://schema.org", "@type": "ItemList", itemListElement },
		},
	}
}

export const platformDashboardRoute = new Hono<AppEnv>()
	.get(
		"/platform-dashboard/:window/page",
		renderedPageReadCacheHeaders,
		zValidator("param", platformDashboardParam),
		async (context) => {
			const { window } = context.req.valid("param")
			const key = toVisitorPlatformDashboardPageKey(window)
			const load = async (): Promise<PlatformDashboardPageRead> =>
				toPlatformDashboardPage(window, await readPlatformDashboardSnapshot(window, "topic"), appUrl())
			const [page, revision] = await Promise.all([
				readVisitorPage({
					key,
					pageKind: "dashboard",
					load,
					isShared: () => true,
				}),
				readPlatformDashboardRevision(window),
			])
			const resolved = revision.paragraph ?? toPlatformDashboardFallback(window, page.summary, page.series.bars[0])
			if (page.version === revision.version && page.paragraph === resolved) {
				return context.json(page)
			}
			// A concurrent request can restore an old copy after the publication purge.
			await deleteRedisKeys(key)
			return context.json(await load())
		},
	)
	.get(
		"/platform-dashboard/:window/:selection",
		renderedPageReadCacheHeaders,
		dashboardReadRateLimiter,
		zValidator("param", platformDashboardSeriesParam),
		async (context) => {
			const { window, selection } = context.req.valid("param")
			const row = await readPlatformDashboardSnapshot(window, selection)
			return context.json({
				version: row?.contentHash ?? "empty",
				series: row?.series ?? EMPTY_PLATFORM_DASHBOARD_SERIES,
			})
		},
	)
