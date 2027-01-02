// One page of Topic updates, ordered by the target's own, Team and subscribed groups.

import { SCAN_CALENDAR_PATH } from "@carlnotes/contracts/scanCalendar"
import { toCommentPath, toSocialTargetPath, toTopicPostPath } from "@carlnotes/contracts/seo"
import { toCommentFirstLine } from "@carlnotes/contracts/socialText"
import { DAY_MS } from "@carlnotes/contracts/time"
import {
	toPodcastEpisodeImageUrls,
	toTopicImageUrlsOrNull,
	toTopicPostImageUrls,
} from "@carlnotes/contracts/topicImages"
import {
	type NewsEvent,
	TOPIC_UPDATES_PAGE_SIZE,
	TOPIC_UPDATES_WINDOW_MILLISECONDS,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
	topicUpdatesWindows,
} from "@carlnotes/contracts/topicUpdates"
import { hasRecentUpdatesVideo } from "@carlnotes/db/recentUpdatesVideoChapters"
import { toRecentUpdatesVideoAnchor } from "@carlnotes/db/recentUpdatesVideoWindow"
import { type TopicUpdatesGroup, topicUpdatesGroups } from "@carlnotes/db/topicUpdatesGroups"
import { loadTopicUpdatesScope, type TopicUpdatesTarget } from "@carlnotes/db/topicUpdatesScope"
import { z } from "zod"
import { parseJsonCursor, toJsonCursor } from "../cursors"
import { loadTopicUpdateFindings } from "../search/findingSearch"
import { loadNewsEventRows, type NewsEventRow } from "./newsEventRows"
import { loadNewsScheduleChanges } from "./newsScheduleChanges"
import { loadTopicUpdatesPodcastEpisodes } from "./topicUpdatesPodcastEpisodes"

// a window as its first read fixed it: the window, the time that read happened at, and each group's row count. a later
// page passes it back, so every page of the window reads the same rows. a time later than a day from now is no
// cursor, which keeps the time inside the dates the database stores
export const topicUpdatesCursor = z.object({
	window: z.enum(topicUpdatesWindows),
	until: z
		.number()
		.int()
		.positive()
		.refine((until) => until <= Date.now() + DAY_MS),
	v: z.boolean().optional(),
	s: z.string().optional(),
	a: z.string().optional(),
	groupTotals: z.tuple([
		z.number().int().nonnegative(),
		z.number().int().nonnegative(),
		z.number().int().nonnegative(),
	]),
})

type TopicUpdatesCursor = z.infer<typeof topicUpdatesCursor>

// The target, reader and window for one page of Topic updates.
export type ReadTopicUpdatesOptions = TopicUpdatesTarget & {
	userId: string | null
	window: TopicUpdatesWindow
	page: number
	cursor?: string
	// how many rows a page holds, which every page of one window keeps
	pageSize?: number
}

/**
 * Reads one page of Topic updates for the target. An invalid cursor returns null.
 * The first read fixes the window's end so later pages use the same publication window.
 */
export async function readTopicUpdates({
	userId,
	window,
	page,
	cursor,
	pageSize = TOPIC_UPDATES_PAGE_SIZE,
	...target
}: ReadTopicUpdatesOptions): Promise<TopicUpdatesResponse | null> {
	// a cursor continues its own window
	const windowCursor = cursor ? parseJsonCursor(topicUpdatesCursor, cursor) : null
	if (cursor && windowCursor?.window !== window) {
		return null
	}

	// the window's two ends, and the groups' Topics as the reader may open them. an admin reads as the person
	const scope = topicUpdatesCursorScope(target, userId)
	if (windowCursor?.s && windowCursor.s !== scope) {
		return null
	}
	// resolve access for this target
	const access = await loadTopicUpdatesScope(target, userId)
	if (!access) {
		return null
	}
	// bound the read to the requested window
	const { topicIds, readerUserId, profileReadAccess } = access
	const until = new Date(windowCursor?.until ?? Date.now())
	const since = new Date(until.getTime() - TOPIC_UPDATES_WINDOW_MILLISECONDS[window])
	const profileUserId = target.profileUserId ?? null
	const groupRead = { topicIds, profileUserId, readerUserId, profileReadAccess, since, until }
	// choose which groups to load for the target
	const readGroup = (group: TopicUpdatesGroup, offset: number, limit: number, isWindowCounted: boolean) =>
		target.teamId && group !== "team"
			? Promise.resolve([])
			: loadNewsEventRows({ ...groupRead, group, offset, limit, isWindowCounted })

	// one group's rows from an offset, counted only if the read has no totals yet
	const loadGroupRows = (group: TopicUpdatesGroup, offset: number, limit: number): Promise<NewsEventRow[]> =>
		readGroup(group, offset, limit, false)

	// a read with no cursor reads every group from its start, which counts each group. a read with a cursor takes the
	// totals from it and counts nothing
	const firstTopicUpdatesPage = windowCursor
		? null
		: toFirstTopicUpdatesPage(
				await Promise.all(topicUpdatesGroups.map((group) => readGroup(group, 0, pageSize, true))),
				pageSize,
			)
	const groupTotals = windowCursor?.groupTotals ?? firstTopicUpdatesPage?.groupTotals ?? [0, 0, 0]

	// the first page is those first rows, and any other page reads from its offset
	const newsEventRows =
		firstTopicUpdatesPage && page === 1
			? firstTopicUpdatesPage.newsEventRows
			: await loadNewsEventRowsFrom({ offset: (page - 1) * pageSize, groupTotals, pageSize }, loadGroupRows)
	// recheck availability on a fresh window, including cursors issued before availability was recorded
	const [findingRows, podcastEpisodes, newsScheduleChanges, playable] = await Promise.all([
		loadTopicUpdateFindings(
			newsEventRows.flatMap((row) => (row.kind === "finding" && row.findingId ? [row.findingId] : [])),
			userId,
		),
		loadTopicUpdatesPodcastEpisodes(newsEventRows, userId),
		loadNewsScheduleChanges(newsEventRows),
		(target.teamId ? undefined : windowCursor?.v) ??
			hasRecentUpdatesVideo({ topicIds: Object.values(topicIds).flat(), userId, since, until }),
	])
	const anchor = toWindowAnchor(windowCursor, playable, target, userId, window, until)

	return {
		recentUpdatesVideoAnchor: anchor,
		hasRecentUpdatesVideo: playable,
		newsEvents: newsEventRows.map((row) => {
			// a Finding's row with its popup data, and a Schedule Change's row with its change
			const event = toNewsEvent(row)
			const details = row.kind === "finding" && findingRows.find((item) => item.id === row.findingId)
			const scheduleChange = newsScheduleChanges.get(row.id)
			if (scheduleChange) {
				return { ...event, scheduleChange }
			}
			return details ? { ...event, findingDetails: { finding: details.finding, topic: details.topic } } : event
		}),
		podcastEpisodes,
		total: groupTotals.reduce((groupTotalSum, groupTotal) => groupTotalSum + groupTotal, 0),
		cursor: toJsonCursor({
			window,
			until: until.getTime(),
			groupTotals,
			s: scope,
			a: anchor?.split(".")[1],
			v: playable,
		}),
	}
}

/**
 * Returns the first page from each group's first rows in the groups' order, with each group's row count.
 */
export function toFirstTopicUpdatesPage<Row extends { total: number }>(
	groupRows: Row[][],
	pageSize = TOPIC_UPDATES_PAGE_SIZE,
): { newsEventRows: Row[]; groupTotals: TopicUpdatesCursor["groupTotals"] } {
	const [ownRows = [], teamRows = [], subscribedRows = []] = groupRows
	return {
		newsEventRows: [...ownRows, ...teamRows, ...subscribedRows].slice(0, pageSize),
		groupTotals: [ownRows[0]?.total ?? 0, teamRows[0]?.total ?? 0, subscribedRows[0]?.total ?? 0],
	}
}

/**
 * Loads a page's rows: from the page's offset, one group after another, until the page is full.
 */
export async function loadNewsEventRowsFrom<Row>(
	{
		offset,
		groupTotals,
		pageSize = TOPIC_UPDATES_PAGE_SIZE,
	}: { offset: number; groupTotals: TopicUpdatesCursor["groupTotals"]; pageSize?: number },
	loadGroupRows: (group: TopicUpdatesGroup, offset: number, limit: number) => Promise<Row[]>,
): Promise<Row[]> {
	const newsEventRows: Row[] = []
	let groupStart = 0

	// read each group the page reaches, from where the page starts inside it
	for (const [groupIndex, group] of topicUpdatesGroups.entries()) {
		const groupTotal = groupTotals[groupIndex] ?? 0
		const groupOffset = Math.max(0, offset - groupStart)
		// skip a group the earlier pages finished, and stop reading once the page is full
		if (groupOffset < groupTotal && newsEventRows.length < pageSize) {
			newsEventRows.push(...(await loadGroupRows(group, groupOffset, pageSize - newsEventRows.length)))
		}
		groupStart += groupTotal
	}
	return newsEventRows
}

/**
 * Returns a row as the news shows it, with the path that opens its page, its Finding, its Comment, or the calendar.
 */
export function toNewsEvent(newsEventRow: Omit<NewsEventRow, "total">): NewsEvent {
	// the page of the row: a Topic Post's own page, a Finding on its Topic's page, a Podcast Episode's page, or the Topic
	const topic = { id: newsEventRow.topicId, name: newsEventRow.topicName }
	const pagePath = newsEventRow.topicPostId
		? toTopicPostPath(topic, { id: newsEventRow.topicPostId, title: newsEventRow.title ?? "" })
		: toSocialTargetPath(topic, newsEventRow)
	const { actorUserId, actorUsername, commentAuthorUserId, commentAuthorUsername } = newsEventRow

	// the row's own image: its Podcast Episode's, or its published Topic Post's
	const { podcastEpisodeId, podcastEpisodeImageHash, topicPostId, topicPostImageHash } = newsEventRow
	const ownImage =
		podcastEpisodeId && podcastEpisodeImageHash
			? toPodcastEpisodeImageUrls(podcastEpisodeId, podcastEpisodeImageHash)
			: topicPostId && topicPostImageHash
				? toTopicPostImageUrls(topicPostId, topicPostImageHash)
				: null

	// a row with no image of its own shows its Topic's
	const image = ownImage ?? toTopicImageUrlsOrNull(topic.id, newsEventRow.topicImageHash)
	return {
		// the kind and the record make the id. a Comment and the reactions on it are two rows
		id: `${newsEventRow.kind}:${newsEventRow.id}`,
		kind: newsEventRow.kind,
		occurredAt: new Date(newsEventRow.occurredAt).toISOString(),
		topicId: topic.id,
		topicName: topic.name,
		topicKind: newsEventRow.topicKind,
		topicInspectionKind: newsEventRow.topicInspectionKind,
		topicPackageSkill: newsEventRow.topicPackageSkill ?? undefined,
		image,
		path: toNewsEventPath(newsEventRow, pagePath),
		// the Finding and the Podcast Episode the row is about, which its play button reads
		findingId: newsEventRow.findingId,
		podcastEpisodeId,
		topicPostId,
		listenerCount: newsEventRow.listenerCount,
		// who did it, and what the row says
		actor: actorUserId && actorUsername ? { userId: actorUserId, username: actorUsername } : null,
		title: newsEventRow.title,
		text: newsEventRow.kind === "comment" ? toCommentFirstLine(newsEventRow.body ?? "") : null,
		reactionType: newsEventRow.reactionType,
		reactionCount: newsEventRow.reactionCount,
		commentAuthor:
			commentAuthorUserId && commentAuthorUsername
				? { userId: commentAuthorUserId, username: commentAuthorUsername }
				: null,
	}
}

// a row's link: a Schedule Change opens the calendar, a Comment opens on its page, and any other row opens its page
function toNewsEventPath(newsEventRow: Pick<NewsEventRow, "kind" | "commentId">, pagePath: string): string {
	if (newsEventRow.kind === "scheduleChange") {
		return SCAN_CALENDAR_PATH
	}
	return newsEventRow.commentId ? toCommentPath(pagePath, newsEventRow.commentId) : pagePath
}

// Only a fresh first page can sign a window that has a playable chapter.
function toWindowAnchor(
	cursor: TopicUpdatesCursor | null,
	playable: boolean,
	target: TopicUpdatesTarget,
	userId: string | null,
	window: TopicUpdatesWindow,
	until: Date,
): string | undefined {
	if (cursor) {
		return playable && cursor.a ? [cursor.until, cursor.a].join(".") : undefined
	}
	return playable ? toRecentUpdatesVideoAnchor({ target, userId, window, until: until.getTime() }) : undefined
}

// Bind a cursor to the same updates reader across pages.
function topicUpdatesCursorScope(target: TopicUpdatesTarget, userId: string | null): string {
	return new Bun.CryptoHasher("sha256")
		.update(
			JSON.stringify([
				target.place ?? (target.teamId ? "team" : "profile"),
				target.teamId ?? target.profileUserId,
				userId,
			]),
		)
		.digest("base64url")
		.slice(0, 22)
}
