// the signed-in people Postgres records as a topic's or a Topic Post's viewers or a podcast episode's listeners, which
// a rebuilt Redis counts with the same element the live count adds. a topic's owner and a published Topic Post's
// author always count
import { db } from "@carlnotes/db"
import { podcastEpisodeListens } from "@carlnotes/db/schema/podcast"
import { findings, findingViews } from "@carlnotes/db/schema/scans"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { toChangedSetMember, type ViewerCountRef, type ViewerCountSeed } from "@carlnotes/db/viewerCounts"
import { toUserViewerElement } from "@carlnotes/server/viewerElements"
import { and, eq, isNotNull, sql } from "drizzle-orm"

// one recorded viewer or listener of a topic, a Topic Post, or a podcast episode
type RecordedViewer = { viewerCountRef: ViewerCountRef; userId: string }

/**
 * Groups viewers and listeners into seeds for the current page.
 */
export async function* loadViewerCountSeeds(): AsyncGenerator<ViewerCountSeed[]> {
	// Redis deduplicates identical elements across pages and across different sources.
	yield* seedPages("topic", async (after, limit) =>
		db
			.select({ id: topics.id, userId: topics.ownerId })
			.from(topics)
			.where(after ? sql`${topics.id} > ${after.id}` : undefined)
			.orderBy(topics.id)
			.limit(limit),
	)
	yield* seedPages("topic", async (after, limit) =>
		db
			.select({ id: subscriptions.topicId, userId: subscriptions.subscriberUserId })
			.from(subscriptions)
			.where(
				and(
					eq(subscriptions.isActive, true),
					after
						? sql`(${subscriptions.topicId},${subscriptions.subscriberUserId}) > (${after.id},${after.userId})`
						: undefined,
				),
			)
			.orderBy(subscriptions.topicId, subscriptions.subscriberUserId)
			.limit(limit),
	)
	yield* seedPages("topic", async (after, limit) =>
		db
			.select({ id: findings.topicId, userId: findingViews.userId, findingViewId: findingViews.id })
			.from(findingViews)
			.innerJoin(findings, eq(findings.id, findingViews.findingId))
			.where(
				and(isNotNull(findingViews.openedAt), after ? sql`${findingViews.id} > ${after.findingViewId}` : undefined),
			)
			.orderBy(findingViews.id)
			.limit(limit),
	)
	yield* seedPages("podcastEpisode", async (after, limit) =>
		db
			.selectDistinct({ id: podcastEpisodeListens.podcastEpisodeId, userId: podcastEpisodeListens.userId })
			.from(podcastEpisodeListens)
			.where(
				after
					? sql`(${podcastEpisodeListens.podcastEpisodeId},${podcastEpisodeListens.userId}) > (${after.id},${after.userId})`
					: undefined,
			)
			.orderBy(podcastEpisodeListens.podcastEpisodeId, podcastEpisodeListens.userId)
			.limit(limit),
	)
	yield* seedPages("topicPost", async (after, limit) =>
		db
			.select({ id: topicPosts.id, userId: topicPosts.authorUserId })
			.from(topicPosts)
			.where(and(isNotNull(topicPosts.publishedAt), after ? sql`${topicPosts.id} > ${after.id}` : undefined))
			.orderBy(topicPosts.id)
			.limit(limit),
	)
}

type SeedRow = { id: string; userId: string; findingViewId?: string }

async function* seedPages(
	kind: ViewerCountRef["kind"],
	load: (after: SeedRow | undefined, limit: number) => Promise<SeedRow[]>,
): AsyncGenerator<ViewerCountSeed[]> {
	// Each source supplies a stable cursor, including the view id for Topic findings.
	const pageSize = 500
	let after: SeedRow | undefined
	do {
		const rows = await load(after, pageSize)
		yield toViewerCountSeeds(rows.map(({ id, userId }) => ({ viewerCountRef: { kind, id }, userId })))
		after = rows.length === pageSize ? rows.at(-1) : undefined
	} while (after)
}

/**
 * Groups recorded viewers into one seed per topic, Topic Post, and podcast episode, each person once.
 */
export function toViewerCountSeeds(recordedViewers: RecordedViewer[]): ViewerCountSeed[] {
	// collect each ref's elements in a set, so a person recorded twice is added once
	const seedByRefMember = new Map<string, { viewerCountRef: ViewerCountRef; elements: Set<string> }>()
	for (const { viewerCountRef, userId } of recordedViewers) {
		const refMember = toChangedSetMember(viewerCountRef)
		const viewerCountSeed = seedByRefMember.get(refMember) ?? { viewerCountRef, elements: new Set<string>() }
		viewerCountSeed.elements.add(toUserViewerElement(userId))
		seedByRefMember.set(refMember, viewerCountSeed)
	}

	// each seed's elements as a list
	return [...seedByRefMember.values()].map(({ viewerCountRef, elements }) => ({
		viewerCountRef,
		elements: [...elements],
	}))
}
