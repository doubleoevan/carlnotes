// the podcast reads of a topic's page: its podcast and a season's podcast episodes, each limited to what the user may
// listen to
import { CARDS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { PodcastEpisodeCard } from "@carlnotes/contracts/home"
import type {
	PodcastEpisode,
	PodcastEpisodeSummary,
	SeasonPodcastEpisodes,
	TopicPodcast,
} from "@carlnotes/contracts/podcast"
import { toPodcastFeedPath, toPodcastVideoFeedPath } from "@carlnotes/contracts/seo"
import type { ReactionSummary } from "@carlnotes/contracts/social"
import type { TopicScan } from "@carlnotes/contracts/topics"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { isAllowed } from "../authorization"
import { loadPodcastEpisodeCardsFromRows } from "../home/topicCards"
import {
	loadAccessiblePodcastEpisode,
	loadPodcastEpisodeListenRows,
	loadPublishedAndNewestPodcastEpisodeRows,
	loadPublishedPodcastEpisodeRows,
	loadSeasonEpisodeCount,
	type PodcastEpisodeRow,
	type PodcastEpisodeTopic,
	type PublishedAndNewestPodcastEpisodeRows,
	type TopicRow,
} from "./podcastEpisodeRows"
import {
	loadInspectionModulePaths,
	loadPodcastEpisodeSummaries,
	loadPodcastEpisodes,
	loadTopicVideos,
	type TopicVideos,
	toPodcastEpisode,
} from "./podcastEpisodeShapes"

// keep scan and season-head rows outside the lists unless they belong to the first page
function toPodcastEpisodeLists(
	rows: PodcastEpisodeRow[],
	season: number | undefined,
	topicVideos: TopicVideos,
): { seasonEpisodeRows: PodcastEpisodeRow[]; topicVideoRows: PodcastEpisodeRow[] } {
	const seasonEpisodeRows = rows.filter((row) => row.season === season)
	const topicVideoRows = rows.filter((row) => topicVideos.readyTopicVideos.has(row.id))
	return { seasonEpisodeRows: seasonEpisodeRows.slice(0, 5), topicVideoRows: topicVideoRows.slice(0, CARDS_PAGE_SIZE) }
}

// the topic page's podcast, its latest podcast episode with chapters, and each scan's published podcast episode
// by the scan's id
type TopicPodcastFields = {
	podcast: TopicPodcast | null
	latestPodcastEpisode: PodcastEpisode | null
	topicPodcastEpisodeVideoCards: PodcastEpisodeCard[]
	podcastEpisodeByScanId: Map<string, TopicScan["podcastEpisode"]>
}

// the topic, the user, the season to load podcast episodes for, and whether to keep only the ones with a ready film
type LoadSeasonPodcastEpisodesOptions = {
	topic: TopicRow
	userId: string | null
	season: number
	page?: number
	hasVideo?: "true" | "false"
}

// the published and newest podcast episode rows the topic page already started reading, the page's reaction read,
// which includes the published podcast episodes for the topic video cards, and the ids of the scans that a page of the scan
// history lists, if the page holds one page
type TopicPodcastReads = {
	publishedAndNewestPodcastEpisodeRows?: Promise<PublishedAndNewestPodcastEpisodeRows>
	pageReactionRead?: Promise<{ reactionSummaryByTarget: Map<string, ReactionSummary> }>
	pageScanIds?: Promise<ReadonlySet<string>>
}

/**
 * Loads the topic page's podcast, or a null podcast if episode recording is not configured.
 */
export async function loadTopicPodcast(
	topic: TopicRow,
	userId: string | null,
	{ publishedAndNewestPodcastEpisodeRows, pageReactionRead, pageScanIds }: TopicPodcastReads = {},
): Promise<TopicPodcastFields> {
	if (!isPodcastEpisodeRecordingConfigured()) {
		return {
			podcast: null,
			latestPodcastEpisode: null,
			topicPodcastEpisodeVideoCards: [],
			podcastEpisodeByScanId: new Map(),
		}
	}

	// load the published podcast episodes that the user may listen to, newest first, and the newest podcast episode that
	// was not removed, in one read. check whether the owner's plan gets full podcast episodes and whether the user may
	// remove a podcast episode
	const [
		{ publishedPodcastEpisodeRows, newestPodcastEpisodeRow, episodeCounts },
		hasFullPodcastEpisodes,
		canRemovePodcastEpisodes,
	] = await Promise.all([
		publishedAndNewestPodcastEpisodeRows ??
			Promise.resolve(pageScanIds).then((scanIds) =>
				loadPublishedAndNewestPodcastEpisodeRows(topic, userId, scanIds ?? new Set<string>()),
			),
		isAllowed(topic.ownerId, "podcastEpisode:full", topic),
		isAllowed(userId, "podcastEpisode:remove", topic),
	])
	const [latestPublishedPodcastEpisodeRow] = publishedPodcastEpisodeRows
	const seasons = [
		...new Set(publishedPodcastEpisodeRows.flatMap((podcastEpisodeRow) => podcastEpisodeRow.season ?? [])),
	]

	// the ready and rendering topic videos of the published podcast episodes, read once for every list below, and the
	// newest published podcast episode with a ready topic video, which the topic video section shows
	const topicVideos = await loadTopicVideos(
		publishedPodcastEpisodeRows.map((podcastEpisodeRow) => podcastEpisodeRow.id),
	)
	const latestTopicVideoRow = publishedPodcastEpisodeRows.find((podcastEpisodeRow) =>
		topicVideos.readyTopicVideos.has(podcastEpisodeRow.id),
	)

	// the latest podcast episode and the latest topic video's podcast episode, listed once if they are the same one
	const playerPodcastEpisodeRows = [...new Set([latestPublishedPodcastEpisodeRow, latestTopicVideoRow])].flatMap(
		(podcastEpisodeRow) => podcastEpisodeRow ?? [],
	)

	// whether the newest podcast episode is recording or failed to record, and the published podcast episodes that the
	// listed scans recorded
	const isNewestPodcastEpisodeUnpublished =
		newestPodcastEpisodeRow?.status === "recording" || newestPodcastEpisodeRow?.status === "failed"
	const scanPodcastEpisodeRows = toScanPodcastEpisodeRows(
		publishedPodcastEpisodeRows,
		(await pageScanIds) ?? new Set<string>(),
	)

	// the unpublished newest podcast episode if the user may see it, the player's podcast episodes with their chapters,
	// the latest season's podcast episodes, each scan's podcast episode summary, and the ready films' cards from the rows
	// read above
	const [latestSeason] = seasons
	const { seasonEpisodeRows, topicVideoRows } = toPodcastEpisodeLists(
		publishedPodcastEpisodeRows,
		latestSeason,
		topicVideos,
	)
	const [
		unpublishedPodcastEpisode,
		playerPodcastEpisodes,
		latestSeasonPodcastEpisodes,
		scanPodcastEpisodeSummaries,
		topicPodcastEpisodeVideoCards,
	] = await Promise.all([
		newestPodcastEpisodeRow && isNewestPodcastEpisodeUnpublished
			? loadUnpublishedPodcastEpisode({ topic, userId, podcastEpisodeRow: newestPodcastEpisodeRow })
			: null,
		loadPodcastEpisodes({
			podcastEpisodeRowTopics: playerPodcastEpisodeRows.map((podcastEpisodeRow) => ({ podcastEpisodeRow, topic })),
			userId,
			topicVideos,
		}),
		latestSeason === undefined
			? { podcastEpisodes: [] }
			: toSeasonPodcastEpisodes({
					topic,
					publishedPodcastEpisodeRows: seasonEpisodeRows,
					userId,
					season: latestSeason,
					topicVideos,
				}),
		loadPodcastEpisodeSummaries(
			scanPodcastEpisodeRows.map((podcastEpisodeRow) => ({ podcastEpisodeRow, topic })),
			topicVideos,
		),
		loadPodcastEpisodeCardsFromRows(
			topicVideoRows.map((podcastEpisodeRow) => ({
				podcastEpisodeRow,
				topic,
			})),
			{
				topicVideos,
				reactionSummaryByTarget: pageReactionRead?.then(({ reactionSummaryByTarget }) => reactionSummaryByTarget),
			},
		),
	])

	// the latest podcast episode, and the latest film, or null if no podcast episode has a ready film
	const playerPodcastEpisodeById = new Map(
		playerPodcastEpisodes.map((podcastEpisode) => [podcastEpisode.id, podcastEpisode]),
	)
	const latestPodcastEpisode = playerPodcastEpisodeById.get(latestPublishedPodcastEpisodeRow?.id ?? "") ?? null
	const latestTopicVideoPodcastEpisode = playerPodcastEpisodeById.get(latestTopicVideoRow?.id ?? "")
	const topicPodcastEpisodeVideoSection = latestTopicVideoPodcastEpisode
		? { podcastEpisode: latestTopicVideoPodcastEpisode }
		: null

	// the podcast with its episodes and feed, the latest podcast episode, the films' cards, and each scan's podcast
	// episode
	return {
		podcast: {
			isEnabled: topic.isPodcastEnabled,
			isCommentsEnabled: topic.isPodcastCommentsEnabled,
			hasFullPodcastEpisodes,
			canRemovePodcastEpisodes,
			unpublishedPodcastEpisode,
			seasons,
			episodeCounts,
			latestSeasonPodcastEpisodes,
			// a public topic's podcast feed url, once the topic has a published podcast episode
			publicFeedUrl:
				topic.visibility === "public" && latestPublishedPodcastEpisodeRow ? toPodcastFeedPath(topic.id) : null,
			// the latest film, and a public topic's film feed url once the topic has a film
			topicPodcastEpisodeVideoSection: topicPodcastEpisodeVideoSection,
			publicVideoFeedUrl:
				topic.visibility === "public" && topicPodcastEpisodeVideoSection ? toPodcastVideoFeedPath(topic.id) : null,
		},
		latestPodcastEpisode,
		topicPodcastEpisodeVideoCards,
		podcastEpisodeByScanId: toPublishedPodcastEpisodesByKey(
			scanPodcastEpisodeRows,
			scanPodcastEpisodeSummaries,
			toScanId,
		),
	}
}

// a recording or failed podcast episode if the user may see it, with the workspaces that its Inspection read
async function loadUnpublishedPodcastEpisode({
	topic,
	userId,
	podcastEpisodeRow,
}: {
	topic: TopicRow
	userId: string | null
	podcastEpisodeRow: PodcastEpisodeRow
}): Promise<PodcastEpisode | null> {
	const [accessiblePodcastEpisode, modulePathsByPodcastEpisodeId] = await Promise.all([
		loadAccessiblePodcastEpisode({ userId, podcastEpisodeId: podcastEpisodeRow.id }),
		loadInspectionModulePaths([{ podcastEpisodeRow, topic }]),
	])
	if (!accessiblePodcastEpisode) {
		return null
	}
	return toPodcastEpisode({
		podcastEpisodeRow: accessiblePodcastEpisode.podcastEpisodeRow,
		topic,
		inspectionModulePaths: modulePathsByPodcastEpisodeId.get(podcastEpisodeRow.id),
	})
}

/**
 * Loads the published podcast episodes that the user may listen to of the scans listed, by the scan's id.
 */
export async function loadScanPodcastEpisodes({
	topic,
	userId,
	scanIds,
}: {
	topic: TopicRow
	userId: string | null
	scanIds: ReadonlySet<string>
}): Promise<Map<string, TopicScan["podcastEpisode"]>> {
	// the listed scans' published podcast episodes, then their summaries
	const scanPodcastEpisodeRows = toScanPodcastEpisodeRows(
		await loadPublishedPodcastEpisodeRows(topic, userId, { scanIds }),
		scanIds,
	)
	const scanPodcastEpisodeSummaries = await loadPodcastEpisodeSummaries(
		scanPodcastEpisodeRows.map((podcastEpisodeRow) => ({ podcastEpisodeRow, topic })),
	)
	return toPublishedPodcastEpisodesByKey(scanPodcastEpisodeRows, scanPodcastEpisodeSummaries, toScanId)
}

/**
 * Loads the given podcast episodes that are published and that the user may listen to, by the podcast episode's id.
 */
export async function loadListenablePodcastEpisodes({
	topic,
	userId,
	podcastEpisodeIds,
}: {
	topic: TopicRow
	userId: string | null
	podcastEpisodeIds: ReadonlySet<string>
}): Promise<Map<string, TopicScan["podcastEpisode"]>> {
	if (podcastEpisodeIds.size === 0) {
		return new Map()
	}

	// the given podcast episodes among the published ones that the user may listen to, then their summaries
	const podcastEpisodeRows = (
		await loadPublishedPodcastEpisodeRows(topic, userId, { episodeIds: podcastEpisodeIds })
	).filter((podcastEpisodeRow) => podcastEpisodeIds.has(podcastEpisodeRow.id))
	const podcastEpisodeSummaries = await loadPodcastEpisodeSummaries(
		podcastEpisodeRows.map((podcastEpisodeRow) => ({ podcastEpisodeRow, topic })),
	)
	return toPublishedPodcastEpisodesByKey(
		podcastEpisodeRows,
		podcastEpisodeSummaries,
		(podcastEpisodeRow) => podcastEpisodeRow.id,
	)
}

// the published podcast episodes that a scan recorded, of the listed scans alone if a list is given
function toScanPodcastEpisodeRows(
	publishedPodcastEpisodeRows: PodcastEpisodeRow[],
	scanIds: ReadonlySet<string>,
): PodcastEpisodeRow[] {
	return publishedPodcastEpisodeRows.filter(
		(podcastEpisodeRow) => podcastEpisodeRow.scanId && scanIds.has(podcastEpisodeRow.scanId),
	)
}

// a podcast episode row's scan id, null for an Inspection's podcast episode
function toScanId(podcastEpisodeRow: PodcastEpisodeRow): string | null {
	return podcastEpisodeRow.scanId
}

// each published podcast episode summary that has its season and number, by the key its row gives. the summaries are
// in their rows' order
function toPublishedPodcastEpisodesByKey(
	podcastEpisodeRows: PodcastEpisodeRow[],
	podcastEpisodeSummaries: PodcastEpisodeSummary[],
	toKey: (podcastEpisodeRow: PodcastEpisodeRow) => string | null,
): Map<string, TopicScan["podcastEpisode"]> {
	const podcastEpisodeByKey = new Map<string, TopicScan["podcastEpisode"]>()
	for (const [i, podcastEpisodeSummary] of podcastEpisodeSummaries.entries()) {
		// keep a summary whose row gives a key, with the season and number its publish assigned
		const podcastEpisodeRow = podcastEpisodeRows[i]
		const key = podcastEpisodeRow ? toKey(podcastEpisodeRow) : null
		const { season, episodeNumber } = podcastEpisodeSummary
		if (key && season !== null && episodeNumber !== null) {
			podcastEpisodeByKey.set(key, { ...podcastEpisodeSummary, season, episodeNumber })
		}
	}

	// the kept podcast episodes by key
	return podcastEpisodeByKey
}

/**
 * Loads a season's published podcast episodes that the user may listen to, newest first, without their chapters.
 */
export async function loadSeasonPodcastEpisodes({
	topic,
	userId,
	season,
	hasVideo,
	page,
}: LoadSeasonPodcastEpisodesOptions): Promise<SeasonPodcastEpisodes> {
	// Select ready films before counting and paging the season.
	const filmsOnly = hasVideo === "true"
	const publishedPodcastEpisodeRows = await loadPublishedPodcastEpisodeRows(topic, userId, {
		season,
		page,
		hasVideo: filmsOnly,
	})
	const result = await toSeasonPodcastEpisodes({ topic, publishedPodcastEpisodeRows, userId, season })

	// Keep a film removed between the two reads out of the result.
	const podcastEpisodes = filmsOnly ? result.podcastEpisodes.filter((episode) => episode.video) : result.podcastEpisodes
	if (page === undefined) {
		return { podcastEpisodes }
	}

	// Recover the full count when a requested page is past the end.
	const totalCount =
		publishedPodcastEpisodeRows[0]?.seasonEpisodeCount ??
		(page > 0 && !publishedPodcastEpisodeRows.length
			? await loadSeasonEpisodeCount(topic, userId, season, filmsOnly)
			: podcastEpisodes.length)
	return { podcastEpisodes, totalCount }
}

// the topic's published podcast episodes that are already loaded, the user, the season to build, and the films if a
// caller loaded them
type ToSeasonPodcastEpisodesOptions = {
	topic: PodcastEpisodeTopic
	publishedPodcastEpisodeRows: PodcastEpisodeRow[]
	userId: string | null
	season: number
	topicVideos?: TopicVideos
}

// a season's podcast episodes, with the user's progress through each
async function toSeasonPodcastEpisodes({
	topic,
	publishedPodcastEpisodeRows,
	userId,
	season,
	topicVideos: loadedTopicVideos,
}: ToSeasonPodcastEpisodesOptions): Promise<SeasonPodcastEpisodes> {
	// keep the season's podcast episodes, and attach the user's progress and the film to each
	const seasonPodcastEpisodeRows = publishedPodcastEpisodeRows.filter(
		(podcastEpisodeRow) => podcastEpisodeRow.season === season,
	)
	const seasonPodcastEpisodeIds = seasonPodcastEpisodeRows.map((podcastEpisodeRow) => podcastEpisodeRow.id)
	const [
		podcastEpisodeListenRows,
		{ readyTopicVideos, videoRenderingPodcastEpisodeIds },
		modulePathsByPodcastEpisodeId,
	] = await Promise.all([
		loadPodcastEpisodeListenRows(userId, seasonPodcastEpisodeIds),
		loadedTopicVideos ?? loadTopicVideos(seasonPodcastEpisodeIds),
		loadInspectionModulePaths(seasonPodcastEpisodeRows.map((podcastEpisodeRow) => ({ podcastEpisodeRow, topic }))),
	])
	// Match the completed batches to episodes in their original order.
	const listensByEpisodeId = new Map(podcastEpisodeListenRows.map((row) => [row.podcastEpisodeId, row]))
	return {
		podcastEpisodes: seasonPodcastEpisodeRows.map((podcastEpisodeRow) =>
			toPodcastEpisode({
				podcastEpisodeRow,
				topic,
				podcastEpisodeListenRow: listensByEpisodeId.get(podcastEpisodeRow.id),
				readyTopicVideo: readyTopicVideos.get(podcastEpisodeRow.id),
				isVideoRendering: videoRenderingPodcastEpisodeIds.has(podcastEpisodeRow.id),
				inspectionModulePaths: modulePathsByPodcastEpisodeId.get(podcastEpisodeRow.id),
			}),
		),
	}
}
