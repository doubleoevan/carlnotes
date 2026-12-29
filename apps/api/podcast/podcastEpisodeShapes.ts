import { pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
// a podcast episode in the shape the player shows, with its chapters, its film, and the user's progress, and in the
// shape a table row shows, with its chapter count, limited to what the user may listen to

import type { PodcastEpisode, PodcastEpisodeSummary, TopicVideo } from "@carlnotes/contracts/podcast"
import { isPublishedPodcastEpisode } from "@carlnotes/contracts/podcast"
import {
	FULL_PODCAST_COVER_SIZE,
	SMALL_PODCAST_COVER_SIZE,
	toPodcastEpisodeCover,
} from "@carlnotes/contracts/podcastEpisodes"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { toPodcastEpisodeImageUrls, toTopicVideoPosterUrl } from "@carlnotes/contracts/topicImages"
import { db } from "@carlnotes/db"
import { memoizeRowsById } from "@carlnotes/db/requestMemo"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodeChapters, podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { toPodcastCoverPath } from "@carlnotes/server/podcastCoverPaths"
import { isVoiceChatConfigured } from "@carlnotes/server/voiceChat"
import { and, count, eq, getTableColumns, inArray, isNotNull } from "drizzle-orm"
import {
	loadPodcastEpisodeListenRows,
	type PodcastEpisodeListenRow,
	type PodcastEpisodeRow,
	type PodcastEpisodeTopic,
} from "./podcastEpisodeRows"

// a podcast episode's row and the topic that its page path is built from
export type PodcastEpisodeRowTopic = { podcastEpisodeRow: PodcastEpisodeRow; topic: PodcastEpisodeTopic }

// a ready film as a podcast episode's shape reads it: its size in bytes, and the hash of its own image, null for a film
// that shows its podcast episode's image
type ReadyTopicVideo = { byteSize: number; imageHash: string | null }

// the films of a list of podcast episodes: each ready film by its podcast episode's id, and the ids of the podcast
// episodes whose film is rendering
export type TopicVideos = {
	readyTopicVideos: Map<string, ReadyTopicVideo>
	videoRenderingPodcastEpisodeIds: Set<string>
}

// read the current Inspection Finding status even when a later inspection verified the fix
type PodcastEpisodeChapterRow = typeof podcastEpisodeChapters.$inferSelect & {
	inspectionFindingStatus?: typeof inspectionFindings.$inferSelect.status | null
}

// the row, topic, chapter rows if any, listen row, ready film if any, whether the film is rendering, and the
// workspaces its Inspection read, that a podcast episode is built from
type ToPodcastEpisodeOptions = PodcastEpisodeRowTopic & {
	podcastEpisodeChapterRows?: PodcastEpisodeChapterRow[]
	podcastEpisodeListenRow?: PodcastEpisodeListenRow
	readyTopicVideo?: ReadyTopicVideo
	isVideoRendering?: boolean
	inspectionModulePaths?: string[]
}

// the row, topic, chapter count, ready film if any, and the workspaces its Inspection read, that a podcast episode
// summary is built from
type ToPodcastEpisodeSummaryOptions = PodcastEpisodeRowTopic & {
	chapterCount: number
	readyTopicVideo?: ReadyTopicVideo
	inspectionModulePaths?: string[]
}

// the podcast episode row, its topic, and the user, null for a visitor
type LoadPodcastEpisodeOptions = PodcastEpisodeRowTopic & Omit<LoadPodcastEpisodesOptions, "podcastEpisodeRowTopics">

// the podcast episode rows with their topics, the user, null for a visitor, and the films if a caller loaded them
type LoadPodcastEpisodesOptions = {
	podcastEpisodeRowTopics: PodcastEpisodeRowTopic[]
	userId: string | null
	// the films if the caller reads them, read already or in flight beside these reads
	topicVideos?: TopicVideos | Promise<TopicVideos>
}

/**
 * Loads a podcast episode as the player shows it, with its chapters and the user's progress.
 */
export async function loadPodcastEpisode({
	podcastEpisodeRow,
	topic,
	userId,
	topicVideos,
}: LoadPodcastEpisodeOptions): Promise<PodcastEpisode> {
	// a list with a single podcast episode returns that podcast episode
	const [podcastEpisode] = await loadPodcastEpisodes({
		podcastEpisodeRowTopics: [{ podcastEpisodeRow, topic }],
		userId,
		topicVideos,
	})
	return podcastEpisode as PodcastEpisode
}

/**
 * Loads podcast episodes in the shape that the player shows, each with its chapters and the user's progress, in the
 * order given. The films are read here unless the caller passes them.
 */
export async function loadPodcastEpisodes({
	podcastEpisodeRowTopics,
	userId,
	topicVideos: loadedTopicVideos,
}: LoadPodcastEpisodesOptions): Promise<PodcastEpisode[]> {
	const podcastEpisodeIds = podcastEpisodeRowTopics.map(({ podcastEpisodeRow }) => podcastEpisodeRow.id)
	if (podcastEpisodeIds.length === 0) {
		return []
	}

	// every podcast episode's chapters in their order, the user's progress through each episode, its film, and the
	// workspaces its Inspection read
	const [
		chapterRowsByPodcastEpisodeId,
		podcastEpisodeListenRows,
		topicVideos,
		modulePathsByPodcastEpisodeId,
		privateDetails,
	] = await Promise.all([
		loadChapterRows(podcastEpisodeIds),
		loadPodcastEpisodeListenRows(userId, podcastEpisodeIds),
		loadedTopicVideos ?? loadTopicVideos(podcastEpisodeIds),
		loadInspectionModulePaths(podcastEpisodeRowTopics),
		loadPrivateDetails(userId, podcastEpisodeRowTopics),
	])

	// build each podcast episode from its own chapters, listen row, and film
	const { readyTopicVideos, videoRenderingPodcastEpisodeIds } = topicVideos
	const listenRowByPodcastEpisodeId = new Map(
		podcastEpisodeListenRows.map((listenRow) => [listenRow.podcastEpisodeId, listenRow]),
	)
	return podcastEpisodeRowTopics.map(({ podcastEpisodeRow, topic }) =>
		toPodcastEpisode({
			podcastEpisodeRow: { ...podcastEpisodeRow, ...privateDetails.get(podcastEpisodeRow.id) },
			topic,
			podcastEpisodeChapterRows: chapterRowsByPodcastEpisodeId.get(podcastEpisodeRow.id),
			podcastEpisodeListenRow: listenRowByPodcastEpisodeId.get(podcastEpisodeRow.id),
			readyTopicVideo: readyTopicVideos.get(podcastEpisodeRow.id),
			isVideoRendering: videoRenderingPodcastEpisodeIds.has(podcastEpisodeRow.id),
			inspectionModulePaths: modulePathsByPodcastEpisodeId.get(podcastEpisodeRow.id),
		}),
	)
}

/**
 * Loads podcast episodes as a table row shows them, each with its chapter count from one count of every episode's
 * chapters, in the order given. The films are read here unless the caller passes them.
 */
export async function loadPodcastEpisodeSummaries(
	podcastEpisodeRowTopics: PodcastEpisodeRowTopic[],
	loadedTopicVideos?: TopicVideos | Promise<TopicVideos>,
): Promise<PodcastEpisodeSummary[]> {
	const podcastEpisodeIds = podcastEpisodeRowTopics.map(({ podcastEpisodeRow }) => podcastEpisodeRow.id)
	if (podcastEpisodeIds.length === 0) {
		return []
	}

	// every podcast episode's chapter count, its film, and the workspaces its Inspection read, then each summary with its
	// own count
	const [chapterCountByPodcastEpisodeId, { readyTopicVideos }, modulePathsByPodcastEpisodeId] = await Promise.all([
		loadChapterCounts(podcastEpisodeIds),
		loadedTopicVideos ?? loadTopicVideos(podcastEpisodeIds),
		loadInspectionModulePaths(podcastEpisodeRowTopics),
	])
	return podcastEpisodeRowTopics.map(({ podcastEpisodeRow, topic }) =>
		toPodcastEpisodeSummary({
			podcastEpisodeRow,
			topic,
			chapterCount: chapterCountByPodcastEpisodeId.get(podcastEpisodeRow.id) ?? 0,
			readyTopicVideo: readyTopicVideos.get(podcastEpisodeRow.id),
			inspectionModulePaths: modulePathsByPodcastEpisodeId.get(podcastEpisodeRow.id),
		}),
	)
}

/**
 * Returns a podcast episode as the player shows it.
 */
export function toPodcastEpisode({
	podcastEpisodeRow,
	topic,
	podcastEpisodeChapterRows = [],
	podcastEpisodeListenRow,
	readyTopicVideo,
	isVideoRendering = false,
	inspectionModulePaths,
}: ToPodcastEpisodeOptions): PodcastEpisode {
	// the fields the episode shares with its summary, its chapter count among them
	const podcastEpisodeSummary = toPodcastEpisodeSummary({
		podcastEpisodeRow,
		topic,
		chapterCount: podcastEpisodeChapterRows.length,
		readyTopicVideo,
		inspectionModulePaths,
	})

	// map a removed status to failed. the loaders never return a removed podcast episode
	const status = podcastEpisodeRow.status === "removed" ? "failed" : podcastEpisodeRow.status

	// a podcast episode has a cover once it has a title
	const podcastCover = podcastEpisodeRow.title
		? toPodcastEpisodeCover({ ...podcastEpisodeRow, title: podcastEpisodeRow.title }, topic)
		: null
	return {
		...podcastEpisodeSummary,
		topicId: podcastEpisodeRow.topicId ?? "",
		topicVisibility: topic.visibility,
		status,
		// the audio and the cover
		audioUrl: status === "published" ? `/api/episodes/${podcastEpisodeRow.id}/audio.mp3` : null,
		coverUrl: podcastCover ? toPodcastCoverPath(podcastCover, FULL_PODCAST_COVER_SIZE) : null,
		smallCoverUrl: podcastCover ? toPodcastCoverPath(podcastCover, SMALL_PODCAST_COVER_SIZE) : null,
		// the ready film, and whether the film is rendering
		video: toTopicVideo(podcastEpisodeRow.id, readyTopicVideo),
		isVideoRendering,
		...(podcastEpisodeRow.musicBounds && { musicBounds: podcastEpisodeRow.musicBounds }),
		chapters: podcastEpisodeChapterRows.map(
			({
				position,
				title,
				findingId,
				sourceUrl,
				rating,
				startSeconds,
				endSeconds,
				inspectionFindingId,
				inspectionFindingStatus,
			}) => ({
				position,
				title,
				findingId,
				sourceUrl,
				rating,
				faviconPath: null,
				startSeconds,
				endSeconds,
				// an inspection chapter names its Inspection Finding, or null, and a Scan's chapter leaves it out
				...(podcastEpisodeRow.kind === "inspection" ? { inspectionFindingId } : {}),
				...(podcastEpisodeRow.kind === "inspection" && inspectionFindingId && inspectionFindingStatus
					? { inspectionFindingStatus }
					: {}),
			}),
		),
		// the user's progress
		progressSeconds: podcastEpisodeListenRow?.progressSeconds ?? 0,
		isCompleted: Boolean(podcastEpisodeListenRow?.completedAt),
		// whether the player may ask carl and vienna about the podcast episode
		isVoiceChatConfigured: isVoiceChatConfigured(),
	}
}

/**
 * Returns a podcast episode as a table row shows it, with its chapter count.
 */
function toPodcastEpisodeSummary({
	podcastEpisodeRow,
	topic,
	chapterCount,
	readyTopicVideo,
	inspectionModulePaths,
}: ToPodcastEpisodeSummaryOptions): PodcastEpisodeSummary {
	// the poster of a ready film with its own image
	const videoImageHash = readyTopicVideo?.imageHash
	return {
		id: podcastEpisodeRow.id,
		...(topic.packageSkill ? { packageSkill: topic.packageSkill } : {}),
		...(topic.inspectionKind ? { inspectionKind: topic.inspectionKind } : {}),
		title: podcastEpisodeRow.title,
		description: podcastEpisodeRow.description,
		// assigned on publish
		season: podcastEpisodeRow.season,
		episodeNumber: podcastEpisodeRow.episodeNumber,
		durationSeconds: podcastEpisodeRow.durationSeconds,
		publishedAt: podcastEpisodeRow.publishedAt?.toISOString() ?? null,
		// a published podcast episode has its own page
		pagePath: isPublishedPodcastEpisode(podcastEpisodeRow) ? toPodcastEpisodePath(topic, podcastEpisodeRow) : null,
		chapterCount,
		// the podcast episode's own image, once it is drawn
		image: podcastEpisodeRow.imageHash
			? toPodcastEpisodeImageUrls(podcastEpisodeRow.id, podcastEpisodeRow.imageHash)
			: null,
		audioUrl: isPublishedPodcastEpisode(podcastEpisodeRow) ? `/api/episodes/${podcastEpisodeRow.id}/audio.mp3` : null,
		video: toTopicVideo(podcastEpisodeRow.id, readyTopicVideo),
		hasVideo: Boolean(readyTopicVideo),
		videoPosterUrl: videoImageHash ? toTopicVideoPosterUrl(podcastEpisodeRow.id, videoImageHash) : null,
		// the workspaces an inspection podcast episode's Inspection read, and none for a Scan's podcast episode
		inspectionModulePaths: podcastEpisodeRow.kind === "inspection" ? (inspectionModulePaths ?? null) : null,
	}
}

/**
 * Returns the films of these podcast episodes in one read: each ready film's size and own image hash by its podcast
 * episode's id, and the ids of the podcast episodes whose film is rendering.
 */
export async function loadTopicVideos(podcastEpisodeIds: string[]): Promise<TopicVideos> {
	if (podcastEpisodeIds.length === 0) {
		return { readyTopicVideos: new Map(), videoRenderingPodcastEpisodeIds: new Set() }
	}

	// the ready and the rendering film rows of these podcast episodes, each read once in a request
	const filmRowsByPodcastEpisodeId = await memoizeRowsById("topic-videos", podcastEpisodeIds, async (missingIds) => {
		const missingFilmRows = await db
			.select({
				podcastEpisodeId: topicVideos.podcastEpisodeId,
				status: topicVideos.status,
				byteSize: topicVideos.byteSize,
				imageHash: topicVideos.imageHash,
			})
			.from(topicVideos)
			.where(
				and(inArray(topicVideos.podcastEpisodeId, missingIds), inArray(topicVideos.status, ["ready", "rendering"])),
			)
		return Map.groupBy(missingFilmRows, (filmRow) => filmRow.podcastEpisodeId)
	})
	const filmRows = [...filmRowsByPodcastEpisodeId.values()].flat()

	// each ready film by its podcast episode's id, and the podcast episodes whose film is rendering
	const readyFilmRows = filmRows.filter((filmRow) => filmRow.status === "ready")
	const renderingFilmRows = filmRows.filter((filmRow) => filmRow.status === "rendering")
	return {
		readyTopicVideos: new Map(
			readyFilmRows.map(({ podcastEpisodeId, byteSize, imageHash }) => [
				podcastEpisodeId,
				{ byteSize: byteSize ?? 0, imageHash },
			]),
		),
		videoRenderingPodcastEpisodeIds: new Set(renderingFilmRows.map((filmRow) => filmRow.podcastEpisodeId)),
	}
}

// each podcast episode's chapters in their order by its id, each read once in a request. a podcast episode with no
// chapter has no entry
function loadChapterRows(podcastEpisodeIds: string[]): Promise<Map<string, PodcastEpisodeChapterRow[]>> {
	return memoizeRowsById("chapter-rows", podcastEpisodeIds, async (missingIds) => {
		// the chapters of the podcast episodes that no earlier read in the request read, grouped by their podcast episode
		const chapterRows = await db
			.select({ ...getTableColumns(podcastEpisodeChapters), inspectionFindingStatus: inspectionFindings.status })
			.from(podcastEpisodeChapters)
			.leftJoin(inspectionFindings, eq(inspectionFindings.id, podcastEpisodeChapters.inspectionFindingId))
			.where(inArray(podcastEpisodeChapters.podcastEpisodeId, missingIds))
			.orderBy(podcastEpisodeChapters.position)
		// group the ordered chapters by episode
		return Map.groupBy(chapterRows, (chapterRow) => chapterRow.podcastEpisodeId)
	})
}

/**
 * Returns the workspaces that each inspection podcast episode's Inspection read by its id, each read once in a request.
 * A Scan's podcast episode, and one whose Inspection read the whole repository, has no entry.
 */
export function loadInspectionModulePaths(
	podcastEpisodeRowTopics: PodcastEpisodeRowTopic[],
): Promise<Map<string, string[]>> {
	const inspectionPodcastEpisodeIds = podcastEpisodeRowTopics
		.filter(({ podcastEpisodeRow }) => podcastEpisodeRow.kind === "inspection")
		.map(({ podcastEpisodeRow }) => podcastEpisodeRow.id)
	if (inspectionPodcastEpisodeIds.length === 0) {
		return Promise.resolve(new Map())
	}
	return memoizeRowsById("inspection-module-paths", inspectionPodcastEpisodeIds, async (missingIds) => {
		// the picked workspaces of the Inspections behind the podcast episodes that no earlier read in the request read
		const modulePathRows = await db
			.select({ podcastEpisodeId: podcastEpisodes.id, modulePaths: pinnedModulePaths })
			.from(podcastEpisodes)
			.innerJoin(inspections, eq(inspections.id, podcastEpisodes.inspectionId))
			.where(and(inArray(podcastEpisodes.id, missingIds), isNotNull(pinnedModulePaths)))
		return new Map(
			modulePathRows.flatMap(({ podcastEpisodeId, modulePaths }) =>
				modulePaths ? [[podcastEpisodeId, modulePaths]] : [],
			),
		)
	})
}

// each podcast episode's chapter count by its id, each read once in a request. a podcast episode with no chapter has
// no entry
function loadChapterCounts(podcastEpisodeIds: string[]): Promise<Map<string, number>> {
	return memoizeRowsById("chapter-counts", podcastEpisodeIds, async (missingIds) => {
		// the chapter counts of the podcast episodes that no earlier read in the request read
		const chapterCountRows = await db
			.select({ podcastEpisodeId: podcastEpisodeChapters.podcastEpisodeId, chapterCount: count() })
			.from(podcastEpisodeChapters)
			.where(inArray(podcastEpisodeChapters.podcastEpisodeId, missingIds))
			.groupBy(podcastEpisodeChapters.podcastEpisodeId)
		return new Map(chapterCountRows.map(({ podcastEpisodeId, chapterCount }) => [podcastEpisodeId, chapterCount]))
	})
}

/**
 * Returns a podcast episode's film urls, with the poster url of the film's own image if it has one, or null without a
 * ready film.
 */
export function toTopicVideo(
	podcastEpisodeId: string,
	readyTopicVideo: ReadyTopicVideo | undefined,
): TopicVideo | null {
	if (!readyTopicVideo) {
		return null
	}

	// the stable film and captions urls, and the poster at the image's hash
	const { imageHash } = readyTopicVideo
	return {
		videoUrl: `/api/episodes/${podcastEpisodeId}/video.mp4`,
		captionsUrl: `/api/episodes/${podcastEpisodeId}/captions.vtt`,
		posterUrl: imageHash ? toTopicVideoPosterUrl(podcastEpisodeId, imageHash) : null,
	}
}

/** Read protected metadata only for signed-in readers after Topic access has been established. */
async function loadPrivateDetails(
	userId: string | null | undefined,
	rows: PodcastEpisodeRowTopic[],
): Promise<Map<string, { title: string; description: string | null }>> {
	// collect episodes that need private details
	const ids = rows
		.filter(({ topic, podcastEpisodeRow }) => topic.visibility !== "public" && podcastEpisodeRow.kind === "inspection")
		.map(({ podcastEpisodeRow }) => podcastEpisodeRow.id)
	if (!userId || !ids.length) {
		return new Map()
	}
	// load the details for the signed-in user
	const details = await db
		.select({
			id: podcastEpisodes.id,
			title: podcastEpisodes.privateInspectionTitle,
			description: podcastEpisodes.privateInspectionDescription,
		})
		.from(podcastEpisodes)
		.where(inArray(podcastEpisodes.id, ids))
	// index the available titles and descriptions by id
	const result = new Map<string, { title: string; description: string | null }>()
	for (const { id, title, description } of details) {
		if (title) {
			result.set(id, { title, description })
		}
	}
	return result
}
