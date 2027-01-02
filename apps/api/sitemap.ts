// the sitemap: an index that links to the sitemaps of the fixed pages and of each kind of public page, where one
// sitemap lists a limited number of pages and is built from one range of ids
import { isPublishedPodcastEpisode } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodePath, toTopicPath, toTopicPostPath } from "@carlnotes/contracts/seo"
import { TRUST_LINK } from "@carlnotes/contracts/site"
import { db, isPublicAndShown } from "@carlnotes/db"
import { isNotExplainerTopicPost } from "@carlnotes/db/contentFilters"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { releases } from "@carlnotes/db/schema/releases"
import { teams } from "@carlnotes/db/schema/teams"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, count, eq, exists, gt, isNotNull, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import { toReleasePath } from "./releases"
import { topicFeedUpdatedAt, toTeamPublicTopicsFilter } from "./seo"

// the pages the sitemap always lists
const STATIC_ROUTES = ["/", "/specials", "/specials/day", "/plans", "/terms", "/privacy", TRUST_LINK.href, "/releases"]

// how many pages one sitemap lists, and how many rows one of its reads returns. the protocol allows 50,000 pages, and
// 5,000 keep a sitemap near one megabyte
export const SITEMAP_PAGE_LIMIT = 5000
const SITEMAP_READ_LIMIT = 500

// the sitemap of the fixed pages
const FIXED_PAGES_SITEMAP_NAME = "pages"

// which rows one read returns: the first ones after an id, or past a number of rows
type SitemapRead = { afterId?: string; offset?: number; limit: number }

// one kind of public page: how many there are, and one read of them in id order
type SitemapSection = {
	countPages: () => Promise<number>
	loadPages: (sitemapRead: SitemapRead) => Promise<{ id: string; path: string | null; updatedAt?: Date | null }[]>
}

// each kind of public page by its sitemaps' name. a topic, a podcast episode, a Topic Post, and a team each keep a
// visibility rule of their own, and releases list their tag and publication date alone
const SITEMAP_SECTIONS: Record<string, SitemapSection> = {
	topics: {
		countPages: () => db.$count(topics, isPublicAndShown),
		loadPages: async (sitemapRead) => {
			// each shown topic, dated by its feed's last change
			const topicRows = await db
				.select({ id: topics.id, name: topics.name, updatedAt: topicFeedUpdatedAt })
				.from(topics)
				.where(and(isPublicAndShown, toAfterIdFilter(topics.id, sitemapRead)))
				.orderBy(topics.id)
				.limit(sitemapRead.limit)
				.offset(sitemapRead.offset ?? 0)
			return topicRows.map((topicRow) => ({ ...topicRow, path: toTopicPath(topicRow) }))
		},
	},
	"podcast-episodes": { countPages: countPodcastEpisodePages, loadPages: loadPodcastEpisodePages },
	"topic-posts": { countPages: countTopicPostPages, loadPages: loadTopicPostPages },
	teams: {
		countPages: () => db.$count(teams, toListedTeamFilter()),
		loadPages: async (sitemapRead) => {
			// one part of the listed teams, in id order
			const teamRows = await db
				.select({ id: teams.id })
				.from(teams)
				.where(and(toListedTeamFilter(), toAfterIdFilter(teams.id, sitemapRead)))
				.orderBy(teams.id)
				.limit(sitemapRead.limit)
				.offset(sitemapRead.offset ?? 0)
			return teamRows.map(({ id }) => ({ id, path: `/teams/${id}` }))
		},
	},
	releases: {
		countPages: () => db.$count(releases, eq(releases.isPrerelease, false)),
		loadPages: async (sitemapRead) => {
			const releaseRows = await db
				.select({ id: releases.id, tag: releases.tag, updatedAt: releases.releasedAt })
				.from(releases)
				.where(and(eq(releases.isPrerelease, false), toAfterIdFilter(releases.id, sitemapRead)))
				.orderBy(releases.id)
				.limit(sitemapRead.limit)
				.offset(sitemapRead.offset ?? 0)

			// each release's page, changed at its release
			return releaseRows.map(({ id, tag, updatedAt }) => ({ id, path: toReleasePath(tag), updatedAt }))
		},
	},
}

/**
 * Builds the sitemap index: the fixed pages' sitemap, then as many sitemaps as each kind of public page fills.
 * Profile pages are too thin to promote to a crawler, and a team is listed only once it has a public topic. The docs
 * are absent because they are statically built files that the docs site lists in a sitemap of its own.
 */
export async function toSitemapIndexXml(appUrl: string): Promise<string> {
	const sectionSitemapNames = await Promise.all(
		Object.entries(SITEMAP_SECTIONS).map(async ([sectionName, { countPages }]) => {
			const sitemapCount = Math.ceil((await countPages()) / SITEMAP_PAGE_LIMIT)
			return Array.from({ length: sitemapCount }, (_, index) => `${sectionName}-${index + 1}`)
		}),
	)
	const sitemapElements = [FIXED_PAGES_SITEMAP_NAME, ...sectionSitemapNames.flat()].map(
		(sitemapName) => `<sitemap><loc>${Bun.escapeHTML(`${appUrl}/sitemaps/${sitemapName}.xml`)}</loc></sitemap>`,
	)
	return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapElements.join("")}</sitemapindex>`
}

/**
 * Builds the sitemap with a name that the index links to, or returns null for any other name or a sitemap past the
 * last one. The fixed pages' sitemap lists the static routes and the given blog paths.
 */
export async function toSitemapXml({
	appUrl,
	sitemapName,
	blogPaths = [],
}: {
	appUrl: string
	sitemapName: string
	blogPaths?: string[]
}): Promise<string | null> {
	if (sitemapName === FIXED_PAGES_SITEMAP_NAME) {
		return toUrlsetXml([...STATIC_ROUTES, ...blogPaths].map((path) => toSitemapEntry(appUrl, path)))
	}

	// a kind of public page, and the number of one of its sitemaps, counted from one
	const [, sectionName = "", sitemapNumber = ""] = sitemapName.match(/^([a-z-]+)-([1-9]\d{0,4})$/) ?? []
	const sitemapSection = Object.hasOwn(SITEMAP_SECTIONS, sectionName) ? SITEMAP_SECTIONS[sectionName] : undefined
	if (!sitemapSection) {
		return null
	}

	// skip to the sitemap's first row, then advance by primary key so inserts and deletes cannot shift the next read
	const sitemapEntries: string[] = []
	let sitemapRead: SitemapRead | null = {
		offset: (Number(sitemapNumber) - 1) * SITEMAP_PAGE_LIMIT,
		limit: SITEMAP_READ_LIMIT,
	}
	for (let readCount = 0; sitemapRead && readCount < SITEMAP_PAGE_LIMIT / SITEMAP_READ_LIMIT; readCount++) {
		const publicPages = await sitemapSection.loadPages(sitemapRead)
		sitemapEntries.push(
			...publicPages.map(({ path, updatedAt }) => (path ? toSitemapEntry(appUrl, path, updatedAt) : "")),
		)

		// stop after a read that was not full
		const lastPage = publicPages.at(-1)
		sitemapRead =
			lastPage && publicPages.length === SITEMAP_READ_LIMIT ? { afterId: lastPage.id, limit: SITEMAP_READ_LIMIT } : null
	}
	return sitemapEntries.length > 0 ? toUrlsetXml(sitemapEntries) : null
}

// the rows whose pages the index counts and the sitemaps list
const isPodcastEpisodePage = and(isPublicAndShown, eq(podcastEpisodes.status, "published"))
const isTopicPostPage = and(eq(topics.visibility, "public"), isNotNull(topicPosts.publishedAt), isNotExplainerTopicPost)

// the published podcast episodes of the shown public topics
async function countPodcastEpisodePages(): Promise<number> {
	if (!isPodcastEpisodeRecordingConfigured()) {
		return 0
	}

	// count the published podcast episodes
	const [countRow] = await db
		.select({ pageCount: count() })
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(isPodcastEpisodePage)
	return countRow?.pageCount ?? 0
}

// one read of the published podcast episodes of the shown public topics
async function loadPodcastEpisodePages(sitemapRead: SitemapRead): ReturnType<SitemapSection["loadPages"]> {
	if (!isPodcastEpisodeRecordingConfigured()) {
		return []
	}

	// read the episodes with the topic that each one's path names
	const podcastEpisodeRows = await db
		.select({
			id: podcastEpisodes.id,
			topicId: topics.id,
			topicName: topics.name,
			season: podcastEpisodes.season,
			episodeNumber: podcastEpisodes.episodeNumber,
			publishedAt: podcastEpisodes.publishedAt,
		})
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(and(isPodcastEpisodePage, toAfterIdFilter(podcastEpisodes.id, sitemapRead)))
		.orderBy(podcastEpisodes.id)
		.limit(sitemapRead.limit)
		.offset(sitemapRead.offset ?? 0)

	// an episode with no season or number has no page
	return podcastEpisodeRows.map((podcastEpisodeRow) => ({
		id: podcastEpisodeRow.id,
		path: isPublishedPodcastEpisode(podcastEpisodeRow)
			? toPodcastEpisodePath({ id: podcastEpisodeRow.topicId, name: podcastEpisodeRow.topicName }, podcastEpisodeRow)
			: null,
		updatedAt: podcastEpisodeRow.publishedAt,
	}))
}

// the published Topic Posts of the public topics
async function countTopicPostPages(): Promise<number> {
	const [countRow] = await db
		.select({ pageCount: count() })
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(isTopicPostPage)
	return countRow?.pageCount ?? 0
}

// one read of the published Topic Posts of the public topics, each dated by its last edit
async function loadTopicPostPages(sitemapRead: SitemapRead): ReturnType<SitemapSection["loadPages"]> {
	const topicPostRows = await db
		.select({
			id: topicPosts.id,
			title: topicPosts.title,
			publishedAt: topicPosts.publishedAt,
			editedAt: topicPosts.editedAt,
			topicId: topics.id,
			topicName: topics.name,
		})
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(and(isTopicPostPage, toAfterIdFilter(topicPosts.id, sitemapRead)))
		.orderBy(topicPosts.id)
		.limit(sitemapRead.limit)
		.offset(sitemapRead.offset ?? 0)
	return topicPostRows.map((topicPostRow) => ({
		id: topicPostRow.id,
		path: toTopicPostPath({ id: topicPostRow.topicId, name: topicPostRow.topicName }, topicPostRow),
		updatedAt: topicPostRow.editedAt ?? topicPostRow.publishedAt,
	}))
}

// the public teams with at least one public topic
function toListedTeamFilter(): SQL | undefined {
	return and(
		eq(teams.isPublic, true),
		exists(db.select({ id: topics.id }).from(topics).where(toTeamPublicTopicsFilter(teams.id))),
	)
}

// the rows after the last id that a sitemap read
function toAfterIdFilter(idColumn: PgColumn, { afterId }: SitemapRead): SQL | undefined {
	return afterId ? gt(idColumn, afterId) : undefined
}

// one sitemap of url elements
function toUrlsetXml(sitemapEntries: string[]): string {
	return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapEntries.join("")}</urlset>`
}

// one sitemap url element, with its last-modified date
function toSitemapEntry(appUrl: string, path: string, updatedAt?: Date | null): string {
	const lastModifiedElement = updatedAt ? `<lastmod>${updatedAt.toISOString()}</lastmod>` : ""
	return `<url><loc>${Bun.escapeHTML(`${appUrl}${path === "/" ? "" : path}`)}</loc>${lastModifiedElement}</url>`
}
