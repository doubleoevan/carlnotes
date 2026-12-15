// the seo files and the public topic queries they read. the files are the sitemap, llms.txt, llms-full.txt, and
// security.txt
import { join } from "node:path"
import { isPublishedPodcastEpisode } from "@carlnotes/contracts/podcast"
import { PODCAST_SHOW_NAME } from "@carlnotes/contracts/podcastEpisodes"
import { toMetaDescription, toPodcastEpisodePath, toTopicPath, toTopicPostPath } from "@carlnotes/contracts/seo"
import { TRUST_LINK } from "@carlnotes/contracts/site"
import { DAY_MS } from "@carlnotes/contracts/time"
import type { PublicTopic } from "@carlnotes/contracts/topics"
import { db, isFindingShown, isPublicAndShown } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { releases } from "@carlnotes/db/schema/releases"
import { findings, scans } from "@carlnotes/db/schema/scans"
import { teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { DOCS_CONTENT_DIRECTORY, listDocsMarkdownPaths } from "@carlnotes/server/docsContent"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, desc, eq, exists, gt, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm"
import { type PublicPodcastEpisodeRow, toPublicPodcastEpisodePages } from "./podcast/podcastSeo"
import { toReleasePath } from "./releases"
import { cacheForTtl } from "./ttlCache"

// the pages the sitemap always lists
const STATIC_ROUTES = ["/", "/specials", "/specials/day", "/plans", "/terms", "/privacy", TRUST_LINK.href]

// how many topics llms.txt lists, and how many podcast episodes
const LLMS_TOPIC_LIMIT = 50
const LLMS_PODCAST_EPISODE_LIMIT = 50

// how long the parsed docs pages are kept before a read lists and parses their files again
const DOCS_PAGES_TTL_MS = 60_000

/**
 * The sitemap, built from live data on each request: the static routes, the blog pages, every public Topic, and the
 * Topic Posts of public Topics.
 * Profile pages are too thin to promote to a crawler, and a team is listed only once it has a public topic.
 * The docs are absent because they are statically built files instead of anything this route can read, and the docs site emits its own sitemap.
 */
export async function toSitemapXml(appUrl: string, blogPaths: string[] = []): Promise<string> {
	// Keep just the XML between pages. No topic descriptions, release bodies or episode scripts are needed.
	const entries = [
		...STATIC_ROUTES.map((path) => toSitemapEntry(`${appUrl}${path === "/" ? "" : path}`)),
		...blogPaths.map((path) => toSitemapEntry(`${appUrl}${path}`)),
	]
	await appendSitemapPages(
		entries,
		async (after, limit) =>
			db
				.select({ id: topics.id, name: topics.name, updated: topicFeedUpdatedAt })
				.from(topics)
				.where(and(isPublicAndShown, after ? gt(topics.id, after) : undefined))
				.orderBy(topics.id)
				.limit(limit),
		(row) => toSitemapEntry(appUrl + toTopicPath(row), row.updated),
	)

	// Join each episode to its visible topic instead of sending the entire list of topic ids back to the database.
	if (isPodcastEpisodeRecordingConfigured()) {
		await appendSitemapPages(
			entries,
			async (after, limit) =>
				db
					.select({
						id: podcastEpisodes.id,
						topicId: topics.id,
						name: topics.name,
						season: podcastEpisodes.season,
						episodeNumber: podcastEpisodes.episodeNumber,
						publishedAt: podcastEpisodes.publishedAt,
					})
					.from(podcastEpisodes)
					.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
					.where(
						and(
							isPublicAndShown,
							eq(podcastEpisodes.status, "published"),
							after ? gt(podcastEpisodes.id, after) : undefined,
						),
					)
					.orderBy(podcastEpisodes.id)
					.limit(limit),
			(row) =>
				isPublishedPodcastEpisode(row)
					? toSitemapEntry(
							appUrl + toPodcastEpisodePath({ id: row.topicId, name: row.name }, row),
							row.publishedAt ?? undefined,
						)
					: "",
		)
	}

	// Keep the visibility rules for posts and teams independent of the topic listing.
	await appendSitemapPages(
		entries,
		async (after, limit) =>
			db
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
				.where(
					and(
						eq(topics.visibility, "public"),
						isNotNull(topicPosts.publishedAt),
						after ? gt(topicPosts.id, after) : undefined,
					),
				)
				.orderBy(topicPosts.id)
				.limit(limit),
		(row) =>
			toSitemapEntry(
				appUrl + toTopicPostPath({ id: row.topicId, name: row.topicName }, row),
				row.editedAt ?? row.publishedAt ?? undefined,
			),
	)
	await appendSitemapPages(
		entries,
		async (after, limit) =>
			db
				.select({ id: teams.id })
				.from(teams)
				.where(
					and(
						eq(teams.isPublic, true),
						exists(db.select({ id: topics.id }).from(topics).where(toTeamPublicTopicsFilter(teams.id))),
						after ? gt(teams.id, after) : undefined,
					),
				)
				.orderBy(teams.id)
				.limit(limit),
		(row) => toSitemapEntry(`${appUrl}/teams/${row.id}`),
	)

	// Release pages use the tag and publication date only.
	entries.push(toSitemapEntry(`${appUrl}/releases`))
	await appendSitemapPages(
		entries,
		async (after, limit) =>
			db
				.select({ id: releases.id, tag: releases.tag, releasedAt: releases.releasedAt })
				.from(releases)
				.where(and(eq(releases.isPrerelease, false), after ? gt(releases.id, after) : undefined))
				.orderBy(releases.id)
				.limit(limit),
		(row) => toSitemapEntry(appUrl + toReleasePath(row.tag), row.releasedAt),
	)
	return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join("")}</urlset>`
}

async function appendSitemapPages<Row extends { id: string }>(
	entries: string[],
	load: (after: string | undefined, limit: number) => Promise<Row[]>,
	format: (row: Row) => string,
): Promise<void> {
	// Advance by primary key so inserts and deletes cannot shift the next page.
	const pageSize = 500
	let after: string | undefined
	do {
		// Keep each page as one chunk of the cached document.
		const rows = await load(after, pageSize)
		entries.push(rows.map(format).join(""))
		after = rows.length === pageSize ? rows.at(-1)?.id : undefined
	} while (after)
}

/**
 * Every public Topic with enough findings to show, most recently changed first, or the first ones up to a limit.
 */
export async function loadPublicTopics(limit?: number): Promise<PublicTopic[]> {
	// read the shown public topics, most recently changed first, up to the limit if there is one
	const topicRowsQuery = db
		.select(publicTopicColumns)
		.from(topics)
		.where(isPublicAndShown)
		.orderBy(desc(topics.updatedAt))
		.$dynamic()
	const topicRows = await (limit === undefined ? topicRowsQuery : topicRowsQuery.limit(limit))

	// shape each row as the PublicTopic contract, with its description written and feedUpdatedAt as an ISO string
	return topicRows.map((topicRow) => ({
		id: topicRow.id,
		name: topicRow.name,
		description: toTopicDescription(topicRow),
		feedUpdatedAt: topicRow.feedUpdatedAt.toISOString(),
	}))
}

// the summary of the newest succeeded scan that kept a finding, as a subquery on a topic row. drizzle drops the
// table name from a top-level column in a one-table select, so each subquery nests in an outer sql fragment
const lastScanSummaryQuery = sql`(select ${scans.scanSummary} from ${scans} where ${scans.topicId} = ${topics.id} and ${scans.status} = 'succeeded' and ${scans.keptCount} > 0 and ${scans.scanSummary} <> '' order by ${scans.startedAt} desc limit 1)`
export const lastScanSummary = sql<string | null>`${lastScanSummaryQuery}`

// when a topic's feed last gained a shown finding, or the topic's creation time if it has none
const newestFindingCreatedAtQuery = sql`(select max(${findings.createdAt}) from ${findings} where ${findings.topicId} = ${topics.id} and ${isFindingShown})`
const topicFeedUpdatedAt = sql<Date>`coalesce(${newestFindingCreatedAtQuery}, ${topics.createdAt})`.mapWith(
	topics.createdAt,
)

// how many shown findings a topic has, as a subquery on a topic row, which a page's head reads with the page's row
const shownFindingCountQuery = sql`(select count(*) from ${findings} where ${findings.topicId} = ${topics.id} and ${isFindingShown})`
export const shownFindingCount = sql<number>`${shownFindingCountQuery}`.mapWith(Number)

// the columns of a public topic row. the prompt and the scan summary are what its description is written from
const publicTopicColumns = {
	id: topics.id,
	name: topics.name,
	prompt: topics.prompt,
	feedUpdatedAt: topicFeedUpdatedAt,
	scanSummary: lastScanSummary,
}

/**
 * Returns a topic's description from its last scan's summary, else its prompt, else its name.
 */
export function toTopicDescription(topicRow: { name: string; prompt: string; scanSummary: string | null }): string {
	return toMetaDescription(topicRow.scanSummary || topicRow.prompt || topicRow.name)
}

// one docs or blog page as llms.txt links to it: where it lives, what it is called, and its own words
export type DiscoveryPage = { path: string; title: string; description: string; body: string }

/**
 * Returns the docs pages read from their Markdown, in reading order: the intro and quickstart first, then the rest by path.
 * The files are read again once the kept pages are a minute old.
 */
export const loadDocsPages = cacheForTtl(readDocsPages, DOCS_PAGES_TTL_MS)

// read every docs page from its file, in reading order
async function readDocsPages(): Promise<DiscoveryPage[]> {
	// the entry points lead and everything else follows its path
	const toRank = (path: string): string => (path === "index.md" ? "0" : path === "quickstart.md" ? "1" : `2${path}`)
	const orderedPaths = (await listDocsMarkdownPaths()).sort((first, second) =>
		toRank(first).localeCompare(toRank(second)),
	)
	const docsPages = await Promise.all(
		orderedPaths.map(async (filePath) =>
			toDocsPage(filePath, await Bun.file(join(DOCS_CONTENT_DIRECTORY, filePath)).text()),
		),
	)
	return docsPages.filter((docsPage) => docsPage !== null)
}

// parse one docs file's Markdown: the single-line title, the folded description, and the body past the frontmatter
function toDocsPage(filePath: string, markdown: string): DiscoveryPage | null {
	const match = markdown.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
	if (!match?.[1] || match[2] === undefined) {
		return null
	}
	// the frontmatter parses as yaml, which joins a folded description into one string
	const frontmatter = Bun.YAML.parse(match[1]) as { title?: unknown; description?: unknown; draft?: unknown }

	// a draft never ships in the built docs, and a page without a title has nothing to list
	if (frontmatter.draft === true || typeof frontmatter.title !== "string" || !frontmatter.title.trim()) {
		return null
	}
	const title = frontmatter.title.trim()
	const description = typeof frontmatter.description === "string" ? frontmatter.description.trim() : ""

	// index.md is the docs home, and every other page keeps its directory path with starlight's trailing slash
	const pagePath = filePath === "index.md" ? "/docs/" : `/docs/${filePath.replace(/\.md$/, "")}/`
	return { path: pagePath, title, description, body: match[2].trim() }
}

// a published podcast episode of a public topic as llms.txt lists it, with its topic's name for its path
type LlmsPodcastEpisodeRow = PublicPodcastEpisodeRow & { topicId: string; topicName: string }

// what llms.txt is built from. the public topics' podcast episodes come newest first
type ToLlmsTxtOptions = {
	appUrl: string
	docsPages: DiscoveryPage[]
	blogPages: { slug: string; title: string; description: string }[]
	publicTopics: PublicTopic[]
	publicPodcastEpisodeRows: LlmsPodcastEpisodeRow[]
}

/**
 * Reads what llms.txt lists from the database: the most recently changed public topics and the newest published
 * podcast episodes of public topics, each read up to its own limit of 50.
 */
export async function loadLlmsTxtRows(): Promise<Pick<ToLlmsTxtOptions, "publicTopics" | "publicPodcastEpisodeRows">> {
	const [publicTopics, publicPodcastEpisodeRows] = await Promise.all([
		loadPublicTopics(LLMS_TOPIC_LIMIT),
		loadNewestPublicPodcastEpisodeRows(),
	])
	return { publicTopics, publicPodcastEpisodeRows }
}

// the newest published podcast episodes of the shown public topics, up to the llms.txt limit, or none if podcast
// episode recording is not configured
async function loadNewestPublicPodcastEpisodeRows(): Promise<LlmsPodcastEpisodeRow[]> {
	if (!isPodcastEpisodeRecordingConfigured()) {
		return []
	}
	return db
		.select({
			topicId: topics.id,
			topicName: topics.name,
			season: podcastEpisodes.season,
			episodeNumber: podcastEpisodes.episodeNumber,
			publishedAt: podcastEpisodes.publishedAt,
			title: podcastEpisodes.title,
			description: podcastEpisodes.description,
		})
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(and(isPublicAndShown, eq(podcastEpisodes.status, "published")))
		.orderBy(desc(podcastEpisodes.publishedAt))
		.limit(LLMS_PODCAST_EPISODE_LIMIT)
}

/**
 * The llms.txt convention: the product, one line on what it is, then sections of links a model can follow.
 */
export function toLlmsTxt({
	appUrl,
	docsPages,
	blogPages,
	publicTopics,
	publicPodcastEpisodeRows,
}: ToLlmsTxtOptions): string {
	// the first public topics under the limit, most recently changed first
	const listedPublicTopics = publicTopics.slice(0, LLMS_TOPIC_LIMIT)

	// the newest podcast episodes under the limit, each line linking the title to the podcast episode's page after its
	// own topic's path, whether or not that topic is among the listed ones
	const podcastEpisodeLines = toPublicPodcastEpisodePages({
		appUrl,
		publicTopics: publicPodcastEpisodeRows.map(({ topicId, topicName }) => ({ id: topicId, name: topicName })),
		publicPodcastEpisodeRows: publicPodcastEpisodeRows.slice(0, LLMS_PODCAST_EPISODE_LIMIT),
	}).map(({ url, title, description }) => `- [${title}](${url}): ${description}`)

	// the podcast section, which a site with no published episode leaves out
	const podcastSection =
		podcastEpisodeLines.length > 0 ? ["", `## ${PODCAST_SHOW_NAME}`, "", ...podcastEpisodeLines] : []

	// the sections in reading order: what this is, the manual, the writing, then what people read here
	const lines = [
		"# CarlNotes",
		"",
		"> CarlNotes reads your topics' sources on a schedule and writes ranked notes on what matters. Give Carl a topic, and he brews what you just missed.",
		"",
		"## About",
		"",
		`- [CarlNotes](${appUrl}): the app, and the topic feed it opens on`,
		`- [Plans](${appUrl}/plans): the free, plus, premium, and Enterprise tiers`,
		"",
		// the manual, page by page
		"## Docs",
		"",
		...docsPages.map((docsPage) => `- [${docsPage.title}](${appUrl}${docsPage.path}): ${docsPage.description}`),
		"",
		// the writing
		"## Blog",
		"",
		...blogPages.map((blogPage) => `- [${blogPage.title}](${appUrl}/blog/${blogPage.slug}): ${blogPage.description}`),
		"",
		// the newest public reading on the site
		"## Topics",
		"",
		...listedPublicTopics.map((publicTopic) => `- [${publicTopic.name}](${appUrl}${toTopicPath(publicTopic)})`),
		// the newest podcast episodes of the public topics
		...podcastSection,
	]
	return `${lines.join("\n")}\n`
}

// what llms-full.txt is built from: the site's origin and the docs and blog pages whose text it includes
type ToLlmsFullTxtOptions = {
	appUrl: string
	docsPages: DiscoveryPage[]
	blogPages: { slug: string; title: string; body: string }[]
}

/**
 * The long form: the full markdown text of the docs and blog, one document after another.
 */
export function toLlmsFullTxt({ appUrl, docsPages, blogPages }: ToLlmsFullTxtOptions): string {
	// each document opens with its title and canonical url
	const documents = [
		...docsPages.map((docsPage) => `# ${docsPage.title}\n${appUrl}${docsPage.path}\n\n${docsPage.body}`),
		...blogPages.map((blogPage) => `# ${blogPage.title}\n${appUrl}/blog/${blogPage.slug}\n\n${blogPage.body.trim()}`),
	]
	return `${documents.join("\n\n---\n\n")}\n`
}

/**
 * The security.txt contact file, per RFC 9116: who to tell about a vulnerability, valid for the year ahead.
 */
export function toSecurityTxt(appUrl: string): string {
	// the expiry rolls forward on every request
	const expiresAt = new Date(Date.now() + 365 * DAY_MS)
	return [
		"Contact: mailto:security@carlnotes.com",
		`Expires: ${expiresAt.toISOString()}`,
		`Canonical: ${appUrl}/.well-known/security.txt`,
		"Preferred-Languages: en",
		"",
	].join("\n")
}

// one sitemap url element, with its last-modified date
function toSitemapEntry(url: string, lastModified?: Date): string {
	const lastmod = lastModified ? `<lastmod>${lastModified.toISOString()}</lastmod>` : ""
	return `<url><loc>${Bun.escapeHTML(url)}</loc>${lastmod}</url>`
}

/**
 * Filters to the public topics a team owns or that are shared with it.
 */
export function toTeamPublicTopicsFilter(teamId: string | typeof teams.id): SQL | undefined {
	return and(
		eq(topics.visibility, "public"),
		or(
			eq(topics.teamId, teamId),
			inArray(
				topics.id,
				db.select({ topicId: teamTopics.topicId }).from(teamTopics).where(eq(teamTopics.teamId, teamId)),
			),
		),
	)
}

/**
 * Loads when a topic's feed last gained a shown finding, or the topic's creation time if it has none.
 */
export async function loadTopicFeedUpdatedAt(topicId: string): Promise<Date | null> {
	// read the topic's newest shown finding time, or its creation time if it has none
	const [topicRow] = await db.select({ feedUpdatedAt: topicFeedUpdatedAt }).from(topics).where(eq(topics.id, topicId))
	return topicRow?.feedUpdatedAt ?? null
}
