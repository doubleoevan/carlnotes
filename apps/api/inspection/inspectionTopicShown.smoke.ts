// a live smoke test: a public inspection Topic is withheld from every public list until its first podcast episode
// publishes and shown in them after, while a public Topic that runs Scans and holds no Findings is never shown by a
// podcast episode alone. its preview card and its feed are served before. bun run smoke:inspection-topic-shown runs it
import { toTopicPath } from "@carlnotes/contracts/seo"
import { connectionPool, db } from "@carlnotes/db"
import { toPodcastEpisodeViewFilter } from "@carlnotes/db/podcastEpisodeFilters"
import { deleteRedisKeys } from "@carlnotes/db/redis"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { TOPIC_SECTION_IDS_KEY } from "@carlnotes/db/topicFeedCaches"
import { eq } from "drizzle-orm"
import { listTopics } from "../mcp/topicResults"
import { toTextMatchQuery } from "../podcast/podcastEpisodeSearch"
import { readProfilePageRead } from "../profilePageRead"
import { loadLlmsTxtRows } from "../seo"
import { toTopicFeedXml } from "../share/feed"
import { loadTopicPageHead } from "../share/pageHead"
import { toTopicPreview } from "../share/preview"
import { loadEverySitemapXml } from "../sitemapTestFixtures"
import { loadTopicSectionIds } from "../topic/feeds"
import { searchTopics } from "../topic/search"

// the fixtures this run writes and removes: one owner, a public inspection Topic, and a public Topic that runs Scans,
// each with more subscribers than any real Topic, so the lists ranked by subscribers name them first
const runId = `smoke-inspection-shown-${Date.now()}`
const ownerId = `${runId}-owner`
const inspectionTopic = { id: `${runId}-inspection`, name: `${runId} inspection` }
const scanTopic = { id: `${runId}-scan`, name: `${runId} scan` }
const FIXTURE_SUBSCRIBER_COUNT = 1_000_000
const APP_URL = "https://carlnotes.test"

// where a Topic is shown, each read as a visitor
type ShownPlaces = Record<string, boolean>

// whether a Topic is in each public list, and whether its page is indexed at its canonical url
async function loadShownPlaces(topic: { id: string; name: string }): Promise<ShownPlaces> {
	// the popular section reads through a shared key for a minute, so this run reads it fresh
	await deleteRedisKeys(TOPIC_SECTION_IDS_KEY)
	const [popularTopicIds, profilePageRead, topicSearchRows, podcastEpisodeRows, sitemapXml, llmsTxtRows] =
		await Promise.all([
			loadTopicSectionIds(null, "popular"),
			readProfilePageRead({ profileUserId: ownerId, sessionUserId: `${runId}-reader`, audienceUserId: null }),
			searchTopics({ userId: null, isAdmin: false, query: topic.name, limit: 5, topicKind: "inspection" }),
			toTextMatchQuery({ query: topic.name, viewFilter: toPodcastEpisodeViewFilter(null), limit: 5 }),
			loadEverySitemapXml(APP_URL),
			loadLlmsTxtRows(),
		])
	const [pageHead, mcpTopicPage] = await Promise.all([
		loadTopicPageHead(topic.id),
		listTopics({ kind: "visitor", clientName: "smoke" }, null, null),
	])

	// each list's verdict
	return {
		popularSection: popularTopicIds.includes(topic.id),
		profileTable: Boolean(profilePageRead?.profile.topics.some((profileTopic) => profileTopic.id === topic.id)),
		topicSearch: topicSearchRows.some((topicSearchRow) => topicSearchRow.id === topic.id),
		podcastEpisodeSearch: podcastEpisodeRows.some((podcastEpisodeRow) => podcastEpisodeRow.topicId === topic.id),
		sitemap: sitemapXml.includes(`${APP_URL}${toTopicPath(topic)}<`),
		llmsTxt: llmsTxtRows.publicTopics.some((publicTopic) => publicTopic.id === topic.id),
		pageIndexed: pageHead?.isIndexed === true && pageHead.canonicalUrl !== null,
		mcpTopicList: mcpTopicPage.items.some((mcpTopic) => mcpTopic.topicId === topic.id),
	}
}

// a published podcast episode of a Topic, numbered first in this year's season
async function publishPodcastEpisode(topic: { id: string; name: string }, kind: "inspection" | "scan"): Promise<void> {
	const publishedAt = new Date()
	await db.insert(podcastEpisodes).values({
		topicId: topic.id,
		billedUserId: ownerId,
		kind,
		status: "published",
		title: `${topic.name} agents`,
		description: "What the smoke run published.",
		season: publishedAt.getUTCFullYear(),
		episodeNumber: 1,
		publishedAt,
	})
}

// a check's line, and whether every check so far passed
let isEveryCheckPassed = true
function report(label: string, isPassed: boolean): void {
	isEveryCheckPassed &&= isPassed
	console.log(`${isPassed ? "PASS" : "FAIL"}  ${label}`)
}

// report each place against the one verdict it should have
function reportPlaces(label: string, shownPlaces: ShownPlaces, isShown: boolean): void {
	for (const [place, isShownThere] of Object.entries(shownPlaces)) {
		report(`${label}: ${place} ${isShown ? "shows" : "withholds"} it`, isShownThere === isShown)
	}
}

console.log("\n=== inspection Topic shown smoke ===")
try {
	// the owner, and both public Topics, neither holding a Finding
	await db.insert(users).values({
		id: ownerId,
		name: "owner",
		email: `${ownerId}@carlnotes.test`,
		username: ownerId,
		usernameNormalized: ownerId.toLowerCase(),
	})
	await db.insert(topics).values([
		{
			...inspectionTopic,
			ownerId,
			visibility: "public",
			topicKind: "inspection",
			inspectionKind: "performance",
			frequency: "weekly",
		},
		{ ...scanTopic, ownerId, visibility: "public" },
	])
	for (const topic of [inspectionTopic, scanTopic]) {
		await db.update(topics).set({ subscriberCount: FIXTURE_SUBSCRIBER_COUNT }).where(eq(topics.id, topic.id))
	}

	// before its first podcast episode, the inspection Topic is withheld everywhere, and its card and feed are served
	reportPlaces("before its podcast episode", await loadShownPlaces(inspectionTopic), false)
	report("before its podcast episode: the preview card is served", (await toTopicPreview(inspectionTopic.id)) !== null)
	report("before its podcast episode: the feed is served", (await toTopicFeedXml(inspectionTopic.id, APP_URL)) !== null)

	// after its first podcast episode, the inspection Topic is shown everywhere
	await publishPodcastEpisode(inspectionTopic, "inspection")
	reportPlaces("after its podcast episode", await loadShownPlaces(inspectionTopic), true)

	// a podcast episode never shows a Topic that runs Scans and holds no Findings
	await publishPodcastEpisode(scanTopic, "scan")
	reportPlaces("a Topic that runs Scans with a podcast episode", await loadShownPlaces(scanTopic), false)
} finally {
	// the owner's delete removes both Topics and their podcast episodes, and the popular section forgets them
	await db.delete(podcastEpisodes).where(eq(podcastEpisodes.billedUserId, ownerId))
	await db.delete(users).where(eq(users.id, ownerId))
	await deleteRedisKeys(TOPIC_SECTION_IDS_KEY)
	await connectionPool.end()
}
process.exitCode = isEveryCheckPassed ? 0 : 1
