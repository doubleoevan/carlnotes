// a Topic that turns invite or public while an image under it is published with its check still to run. each such
// image goes back to its uploader alone in the transaction that writes the Topic's visibility, each film drawn from it
// stops playing in that transaction, and the files drawn from it are drawn again once that transaction has committed

import type { Visibility } from "@carlnotes/contracts/enums"
import { type DbTransaction, db } from "@carlnotes/db"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	deleteReplacedUncheckedImages,
	loadTopicPublishedUncheckedImages,
	loadUnchangedImageIds,
	lockTopicImageVisibility,
	lockUncheckedImageSubject,
	saveUncheckedImagesUnpublished,
	type UncheckedImageRow,
} from "@carlnotes/db/uncheckedImages"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { clearPodcastEpisodeImages } from "./podcast/podcastEpisodeImageRenders"
import { forgetTopicCovers } from "./topicImages/topicCovers"
import { clearTopicImage } from "./topicImages/topicImageRenders"
import { clearTopicPostImages } from "./topicPosts/topicPostImageRenders"
import { clearTopicVideoImages } from "./topicVideo/topicVideoImage"
import { saveImageTopicVideosRendering } from "./topicVideo/topicVideoRows"
import { startTopicVideoRebuild } from "./topicVideo/topicVideoWorkflowClient"
import { isUncheckedAvatarKind, type UncheckedImageHashSubject } from "./uncheckedImages"

// a Topic's visibility write: the Topic, and the visibility the write gives it
export type UnpublishTopicUncheckedImagesOptions = { topicId: string; visibility: Visibility }

/**
 * Unpublishes a private Topic's published unchecked images, on the transaction that makes the Topic invite
 * or public, before that transaction writes the Topic's row. Each published image whose check has not run, of the
 * Topic, of its podcast episodes and their films, and of its Topic Posts, stops being its subject's image and is
 * shown to its uploader alone until the sweep checks it. Its files stay, and each ready film drawn from it is marked
 * rendering, so the film plays again only once it is rebuilt from another image. Returns the subjects whose image was
 * unpublished.
 */
export async function unpublishTopicUncheckedImages(
	transaction: DbTransaction,
	{ topicId, visibility }: UnpublishTopicUncheckedImagesOptions,
): Promise<UncheckedImageHashSubject[]> {
	// a Topic that stays or turns private keeps its images
	if (visibility === "private") {
		return []
	}

	// no unchecked upload under the Topic is published from here until the transaction ends. only a Topic that is
	// private now has an unchecked image that everyone who may open it sees
	await lockTopicImageVisibility(transaction, topicId, "exclusive")
	const [topic] = await transaction.select({ visibility: topics.visibility }).from(topics).where(eq(topics.id, topicId))
	if (topic?.visibility !== "private") {
		return []
	}

	// lock every unchecked image's subject before any row is written, so this transaction never waits for a subject's
	// lock with a row locked that the lock's owner writes
	const publishedUncheckedImages = await loadTopicPublishedUncheckedImages(transaction, topicId)
	for (const publishedUncheckedImage of publishedUncheckedImages) {
		await lockUncheckedImageSubject(transaction, publishedUncheckedImage)
	}

	// Process each kind together, then restore the original upload order.
	const imagesBySubjectKind = new Map<SubjectKind, UncheckedImageRow[]>()
	for (const image of publishedUncheckedImages) {
		if (isUncheckedAvatarKind(image.subjectKind)) {
			continue
		}
		// Group the remaining uploads by the table that owns their hash.
		const group = imagesBySubjectKind.get(image.subjectKind) ?? []
		group.push(image)
		imagesBySubjectKind.set(image.subjectKind, group)
	}
	// Remember only uploads that still belong to the same subject and image.
	const withdrawnImageIds = new Set<string>()
	for (const [kind, images] of imagesBySubjectKind) {
		const current = await withdrawImages(transaction, kind, images)
		for (const image of current) {
			withdrawnImageIds.add(image.id)
		}
	}
	// Return subjects in the order their advisory locks were taken.
	return publishedUncheckedImages.flatMap(({ id, subjectKind, subjectId }) =>
		withdrawnImageIds.has(id) && !isUncheckedAvatarKind(subjectKind) ? [{ subjectKind, subjectId }] : [],
	)
}

/**
 * Draws again what was drawn from the images that went back to their uploaders, once the transaction that unpublished
 * them has committed: a Topic's cached podcast feeds, stored covers, and visitor page copies are deleted, and the
 * rebuild starts for each film whose intro and sign-off show one of the images.
 */
export async function redrawUnpublishedImageFiles(
	topicId: string,
	uncheckedImageSubjects: UncheckedImageHashSubject[],
): Promise<void> {
	// the Topic's image is drawn into its covers, and its visitor pages name the published images
	if (uncheckedImageSubjects.some(({ subjectKind }) => subjectKind === "topicImage")) {
		await forgetTopicCovers(topicId)
	}
	if (uncheckedImageSubjects.length > 0) {
		await clearVisitorPagesOfTopic(topicId)
	}
	await startImageTopicVideoRebuilds(uncheckedImageSubjects)
}

/**
 * Starts the rebuild of each film whose intro and sign-off show one of the images: the film of a podcast episode's
 * image or of a film's own, and for a Topic's image each of the Topic's films that has no image of its own or of its
 * podcast episode.
 */
export async function startImageTopicVideoRebuilds(uncheckedImageSubjects: UncheckedImageHashSubject[]): Promise<void> {
	// Start episodes named directly before reading the Topics whose covers changed.
	const directPodcastEpisodeIds = new Set<string>()
	const topicIds = new Set<string>()
	// Omit posts because their images never appear in films.
	for (const { subjectKind, subjectId } of uncheckedImageSubjects) {
		if (subjectKind === "topicImage") {
			topicIds.add(subjectId)
		} else if (subjectKind !== "topicPostImage") {
			directPodcastEpisodeIds.add(subjectId)
		}
	}
	// Start a film only once if both of its images changed.
	for (const episodeId of directPodcastEpisodeIds) {
		await tryStartTopicVideoRebuild(episodeId)
	}
	// Each episode belongs to one Topic. Retain only the directly named IDs across pages.
	for (const topicId of topicIds) {
		await rebuildTopicVideos(topicId, directPodcastEpisodeIds)
	}
}

async function rebuildTopicVideos(topicId: string, directPodcastEpisodeIds: Set<string>): Promise<void> {
	let afterPodcastEpisodeId: string | undefined
	while (true) {
		const ids = await loadPodcastEpisodeIdsUsingTopicImage(topicId, afterPodcastEpisodeId)
		// Skip any direct start even when it failed.
		for (const id of ids) {
			if (!directPodcastEpisodeIds.has(id)) {
				await tryStartTopicVideoRebuild(id)
			}
		}
		// Advance even when a film start failed.
		if (ids.length < TOPIC_VIDEO_PAGE_SIZE) {
			break
		}
		afterPodcastEpisodeId = ids.at(-1)
	}
}

const TOPIC_VIDEO_PAGE_SIZE = 100

// Report one failed start and leave its next play free to retry.
async function tryStartTopicVideoRebuild(podcastEpisodeId: string): Promise<void> {
	await startTopicVideoRebuild(podcastEpisodeId).catch((error: unknown) => {
		reportError(error, "topic-video", { podcastEpisodeId, step: "rebuild" })
	})
}

type SubjectKind = UncheckedImageHashSubject["subjectKind"]

async function withdrawImages(
	tx: DbTransaction,
	kind: SubjectKind,
	images: UncheckedImageRow[],
): Promise<UncheckedImageRow[]> {
	// Discard uploads replaced during the advisory lock wait.
	const unchanged = await loadUnchangedImageIds(tx, images)
	const stored = images.filter((image) => unchanged.has(image.id))
	if (!stored.length) {
		return []
	}
	const rows = await lockImageSubjects(
		tx,
		kind,
		stored.map((image) => image.subjectId),
	)
	const hashes = new Map(rows.map((row) => [row.id, row.hash]))
	// Only the exact image seen under the row lock can be cleared.
	const current = stored.filter((image) => hashes.get(image.subjectId) === image.imageHash)
	const replaced = stored.filter((image) => hashes.get(image.subjectId) !== image.imageHash)
	if (replaced.length) {
		await deleteReplacedUncheckedImages(tx, replaced)
	}
	if (!current.length) {
		return []
	}
	// Keep clearing and invalidation in the same transaction.
	await clearSubjectImages(
		tx,
		kind,
		current.map((image) => image.subjectId),
	)
	await saveUncheckedImagesUnpublished(tx, current)
	await markAffectedTopicVideos(tx, kind, current)
	return current
}

async function lockImageSubjects(
	tx: DbTransaction,
	kind: SubjectKind,
	ids: string[],
): Promise<{ id: string; hash: string | null }[]> {
	// Take the row lock and read the current hash together in subject order.
	switch (kind) {
		case "topicImage":
			return tx
				.select({ id: topics.id, hash: topics.imageHash })
				.from(topics)
				.where(inArray(topics.id, ids))
				.orderBy(topics.id)
				.for("no key update")
		// Lock posts by their own ID.
		case "topicPostImage":
			return tx
				.select({ id: topicPosts.id, hash: topicPosts.imageHash })
				.from(topicPosts)
				.where(inArray(topicPosts.id, ids))
				.orderBy(topicPosts.id)
				.for("no key update")
		// Ignore removed episodes and their films.
		case "podcastEpisodeImage":
			return tx
				.select({ id: podcastEpisodes.id, hash: podcastEpisodes.imageHash })
				.from(podcastEpisodes)
				.where(and(inArray(podcastEpisodes.id, ids), ne(podcastEpisodes.status, "removed")))
				.orderBy(podcastEpisodes.id)
				.for("no key update")
		// Identify films by episode while locking in film order.
		case "topicPodcastEpisodeVideoImage":
			return (
				tx
					.select({ id: topicVideos.podcastEpisodeId, hash: topicVideos.imageHash })
					.from(topicVideos)
					.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
					// Lock just the film rows of existing episodes.
					.where(and(inArray(topicVideos.podcastEpisodeId, ids), ne(podcastEpisodes.status, "removed")))
					.orderBy(topicVideos.id)
					.for("no key update", { of: topicVideos })
			)
	}
}

async function markAffectedTopicVideos(
	tx: DbTransaction,
	kind: SubjectKind,
	images: UncheckedImageRow[],
): Promise<void> {
	// A Topic owns one cover, and a post never contributes to a film.
	if (kind === "topicPostImage") {
		return
	}
	const first = images[0]
	// Resolve a Topic cover through all its episodes.
	if (kind === "topicImage") {
		if (first?.imageHash) {
			const { subjectId, imageHash } = first
			await saveImageTopicVideosRendering(tx, { subjectKind: kind, subjectId, imageHash })
		}
		return
	}
	// Match each episode with its own rendered hash. Never combine hashes across episodes.
	const pairs = images.flatMap(({ subjectId, imageHash }) => (imageHash ? [sql`(${subjectId},${imageHash})`] : []))
	if (!pairs.length) {
		return
	}
	const match = sql`(${topicVideos.podcastEpisodeId},${topicVideos.renderedImageHash}) in (values ${sql.join(pairs, sql`,`)})`
	// Invalidate the status of every film that stopped playing.
	const changed = await tx
		.update(topicVideos)
		.set({ status: "rendering" })
		.where(and(eq(topicVideos.status, "ready"), match))
		.returning({ id: topicVideos.podcastEpisodeId })
	await clearStatusReads("topicVideo", ...changed.map((row) => row.id))
}

// Clear every matching hash while the caller still holds the subject locks.
async function clearSubjectImages(transaction: DbTransaction, subjectKind: SubjectKind, ids: string[]): Promise<void> {
	switch (subjectKind) {
		case "topicImage":
			return clearTopicImage(transaction, ids[0]!)
		case "podcastEpisodeImage":
			return clearPodcastEpisodeImages(transaction, ids)
		// Keep post files and film posters available to their uploaders.
		case "topicPostImage":
			return clearTopicPostImages(transaction, ids)
		case "topicPodcastEpisodeVideoImage":
			return clearTopicVideoImages(transaction, ids)
	}
}

// the podcast episodes of a Topic whose film is rebuilt for the Topic's image. a ready film shows the Topic's image
// if neither the film nor its podcast episode has an image of its own, and a film marked rendering with its stored
// film was drawn from an image that was unpublished
async function loadPodcastEpisodeIdsUsingTopicImage(
	topicId: string,
	afterPodcastEpisodeId?: string,
): Promise<string[]> {
	const isTopicImageShown = and(
		eq(topicVideos.status, "ready"),
		isNull(podcastEpisodes.imageHash),
		isNull(topicVideos.imageHash),
	)
	const isMarkedRendering = and(eq(topicVideos.status, "rendering"), isNotNull(topicVideos.filmKey))

	// Probe one film per indexed episode so later pages never rescan the earlier films.
	const film = db
		.select({ id: topicVideos.id })
		.from(topicVideos)
		.where(and(eq(topicVideos.podcastEpisodeId, podcastEpisodes.id), or(isTopicImageShown, isMarkedRendering)))
		.limit(1)
		.as("affected_film")
	// Stop as soon as this page is full.
	const podcastEpisodeRows = await db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.innerJoinLateral(film, sql`true`)
		.where(
			and(
				eq(podcastEpisodes.topicId, topicId),
				afterPodcastEpisodeId ? gt(podcastEpisodes.id, afterPodcastEpisodeId) : undefined,
			),
		)
		.orderBy(podcastEpisodes.id)
		.limit(TOPIC_VIDEO_PAGE_SIZE)
	// Return only the IDs the rebuild workflow needs.
	return podcastEpisodeRows.map((podcastEpisodeRow) => podcastEpisodeRow.id)
}
