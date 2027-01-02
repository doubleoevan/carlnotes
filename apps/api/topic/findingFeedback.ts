// the feedback a user gives a topic finding: the rating and its words, the bookmark, consumed, and a view

import { type DbHandle, db } from "@carlnotes/db"
import { bookmarks, consumptions, findingFeedback, findings, findingViews } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { pendingTopicVectors } from "@carlnotes/db/schema/vectors"
import { refreshRatedTopic } from "@carlnotes/pipeline/pendingTopicVectors"
import { trackEvent } from "@carlnotes/server/analytics"
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { trackBackgroundWork } from "../backgroundWork"
import type { AnalyticsProperties } from "../currentUser"
import { canBookmarkFinding, canRateFinding, isTopicFindingVisible } from "./findingPermissions"
import { toTopicRole } from "./permissions"

/**
 * Sets a topic finding's rating to thumbs up or down, or clears it, and queues a new mean if visibility changes. Returns false
 * if the user may not rate.
 */
export async function setRating(
	userId: string,
	findingId: string,
	rating: "up" | "down" | null,
	analyticsProperties: AnalyticsProperties,
	note?: string,
): Promise<boolean> {
	// only a rater may write, then the rating is written in one update
	if (!(await canRateFinding(userId, findingId))) {
		return false
	}

	// the rating records who set it, the topic's team, and their role at that moment
	const snapshot = rating === null ? emptySnapshot() : await toRatingSnapshot(userId, findingId)
	const ratingNote =
		rating === null
			? ""
			: (note ??
				sql<string | null>`case when ${findings.ratedByUserId} = ${userId} then ${findings.ratingNote}
				when ${findings.ratingNote} is not null then '' end`)

	// Lock the Finding so simultaneous votes compare with the last committed rating.
	const ratedFindingRow = await db.transaction(async (transaction) => {
		const [previous] = await transaction
			.select({ topicId: findings.topicId, rating: findings.rating })
			.from(findings)
			.where(eq(findings.id, findingId))
			.for("update")
		// Skip a deleted Finding or a second clear.
		if (!previous || (previous.rating === null && rating === null)) {
			return null
		}

		// Save notes and rater details even when the vote did not change.
		await transaction
			.update(findings)
			.set({ rating, ratingNote, ...snapshot })
			.where(eq(findings.id, findingId))
		const shouldRefresh = (rating === "down") !== (previous.rating === "down")
		if (shouldRefresh) {
			// Replace the pending revision in the same commit as the change to the shown Findings.
			const revision = crypto.randomUUID()
			await transaction
				.insert(pendingTopicVectors)
				.values({ topicId: previous.topicId, revision })
				.onConflictDoUpdate({ target: pendingTopicVectors.topicId, set: { revision } })
		}
		return { topicId: previous.topicId, shouldRefresh }
	})

	// Let the worker retry after a failed refresh or process exit.
	if (ratedFindingRow?.shouldRefresh) {
		trackBackgroundWork(refreshRatedTopic(ratedFindingRow.topicId))
	}

	// distinguish clearing a rating from setting one
	if (ratedFindingRow) {
		trackEvent(rating === null ? "finding_rating_cleared" : "finding_rated", userId, {
			...analyticsProperties,
			rating: rating ?? "clear",
		})
	}
	return true
}

/** Reads the current rater's own note, including a note left by a legacy client. */
export async function loadFindingRatingNote(
	userId: string,
	findingId: string,
): Promise<{ note: string | null } | null> {
	if (!(await canRateFinding(userId, findingId))) {
		return null
	}

	// feedback belongs to the user who holds the current rating snapshot
	const legacyNote = db
		.select({ note: findingFeedback.feedback })
		.from(findingFeedback)
		.where(and(eq(findingFeedback.findingId, findings.id), eq(findingFeedback.userId, userId)))
		.orderBy(desc(findingFeedback.createdAt), desc(findingFeedback.id))
		.limit(1)
		.as("legacy_note")

	// fall back to the latest feedback from the same account
	const [result] = await db
		.select({ note: sql<string | null>`coalesce(${findings.ratingNote}, ${legacyNote.note})` })
		.from(findings)
		.leftJoinLateral(legacyNote, sql`${findings.ratingNote} is null`)
		.where(and(eq(findings.id, findingId), eq(findings.ratedByUserId, userId), isNotNull(findings.rating)))
	return { note: result?.note || null }
}

// the cleared snapshot a removed rating writes
function emptySnapshot(): { ratedByUserId: null; ratedTeamId: null; ratedRole: null } {
	return { ratedByUserId: null, ratedTeamId: null, ratedRole: null }
}

// the snapshot a rating records: who rated, the topic's team, and the role held at that moment
async function toRatingSnapshot(
	userId: string,
	findingId: string,
): Promise<{ ratedByUserId: string; ratedTeamId: string | null; ratedRole: string | null }> {
	// the finding's topic names the team, and the role resolver names what the rater is to it
	const [topicRow] = await db
		.select({ id: topics.id, ownerId: topics.ownerId, teamId: topics.teamId })
		.from(findings)
		.innerJoin(topics, eq(findings.topicId, topics.id))
		.where(eq(findings.id, findingId))
	const role = topicRow ? await toTopicRole(userId, topicRow) : null
	return { ratedByUserId: userId, ratedTeamId: topicRow?.teamId ?? null, ratedRole: role }
}

// the user, the finding, the feedback as written, and the request's analytics properties
type SaveFindingFeedbackOptions = {
	userId: string
	findingId: string
	feedback: string
	analyticsProperties: AnalyticsProperties
}

/**
 * Saves a user's own words about a finding, recording only, and returns false if the user may not rate it.
 */
export async function saveFindingFeedback({
	userId,
	findingId,
	feedback,
	analyticsProperties,
}: SaveFindingFeedbackOptions): Promise<boolean> {
	// the same permission check rating uses. feedback is a label like a thumb
	if (!(await canRateFinding(userId, findingId))) {
		return false
	}

	// save the words as written against the finding and its topic, and report the finding, never the words
	const [findingRow] = await db.select({ topicId: findings.topicId }).from(findings).where(eq(findings.id, findingId))
	if (!findingRow) {
		return false
	}
	await db.insert(findingFeedback).values({ findingId, topicId: findingRow.topicId, userId, feedback })
	trackEvent("finding_feedback_sent", userId, { ...analyticsProperties, topicId: findingRow.topicId, findingId })
	return true
}

/**
 * Bookmark or unbookmark a topic finding for the user. Bookmarking returns false unless the user owns the topic
 * or actively belongs to a team holding it. Unbookmarking always succeeds, so an older bookmark can still be removed.
 */
export async function setBookmarked(
	userId: string,
	findingId: string,
	isBookmarked: boolean,
	analyticsProperties: AnalyticsProperties,
): Promise<boolean> {
	// unbookmarking always removes this user's own row
	if (!isBookmarked) {
		const deletedBookmarks = await db
			.delete(bookmarks)
			.where(and(eq(bookmarks.userId, userId), eq(bookmarks.findingId, findingId)))
			.returning({ id: bookmarks.id })

		// a repeated unbookmark deletes nothing, so it reports nothing
		if (deletedBookmarks.length > 0) {
			trackEvent("finding_unbookmarked", userId, analyticsProperties)
		}
		return true
	}

	// bookmarking takes the owner or an active member of a team holding the topic. a duplicate insert does nothing
	if (!(await canBookmarkFinding(userId, findingId))) {
		return false
	}
	const insertedBookmarks = await db
		.insert(bookmarks)
		.values({ userId, findingId })
		.onConflictDoNothing()
		.returning({ id: bookmarks.id })

	// track the event for analytics
	if (insertedBookmarks.length > 0) {
		trackEvent("finding_bookmarked", userId, analyticsProperties)
	}
	return true
}

/**
 * Marks or unmarks a topic finding consumed. Returns false if the user may not see it.
 */
export async function setConsumed(
	userId: string,
	findingId: string,
	isConsumed: boolean,
	analyticsProperties: AnalyticsProperties,
	cause?: "playback",
): Promise<boolean> {
	// reject a finding the user may not see
	if (!(await isTopicFindingVisible(userId, findingId))) {
		return false
	}

	// a consumption goes through the one write that stores consumptions
	if (isConsumed) {
		await setFindingsConsumed(userId, [findingId], analyticsProperties, cause)
		return true
	}
	await saveTopicFindingConsumed(userId, findingId, false)

	// track the event for analytics
	trackEvent("finding_unread", userId, analyticsProperties)
	return true
}

/**
 * Marks many topic findings consumed for one user in one write, which stores what a single consumption stores, and
 * tracks one event with the count. The caller has checked that the user may see every finding.
 */
export async function setFindingsConsumed(
	userId: string,
	findingIds: string[],
	analyticsProperties: AnalyticsProperties,
	cause?: "playback",
): Promise<void> {
	if (findingIds.length === 0) {
		return
	}

	// Watching a chapter consumes its Finding once. Only an explicit dismissal writes a view.
	if (cause === "playback") {
		// ignore findings already marked as read
		const inserted = await db
			.insert(consumptions)
			.values(findingIds.map((findingId) => ({ userId, findingId })))
			.onConflictDoNothing()
			.returning({ findingId: consumptions.findingId })

		// count only the findings newly read during playback
		if (inserted.length) {
			trackEvent("finding_read", userId, { ...analyticsProperties, findingCount: inserted.length, cause })
		}
		return
	}

	// a consumption on a finding never opened is a dismissal, recorded as its own view event
	await db.transaction(async (transaction) => {
		const openedFindingIds = await loadOpenedFindingIds(transaction, userId, findingIds)
		const dismissedFindingIds = findingIds.filter((findingId) => !openedFindingIds.has(findingId))
		if (dismissedFindingIds.length > 0) {
			await transaction
				.insert(findingViews)
				.values(dismissedFindingIds.map((findingId) => ({ findingId, userId, dismissedAt: new Date() })))
		}
		// give every Finding its consumed row and skip a row that already exists
		await transaction
			.insert(consumptions)
			.values(findingIds.map((findingId) => ({ userId, findingId })))
			.onConflictDoNothing()
	})

	// track the one event for analytics
	trackEvent("finding_read", userId, { ...analyticsProperties, findingCount: findingIds.length })
}

// who opened which finding, the open's analytics properties, and whether the open counts among the finding's views,
// which an open past the count rate limit does not
type RecordViewOptions = {
	userId: string
	findingId: string
	analyticsProperties: AnalyticsProperties
	isViewCounted: boolean
}

/**
 * Records an open of the topic finding, counts it among the finding's views if it is counted, and marks it consumed.
 * Returns false if the user may not see it.
 */
export async function recordView({
	userId,
	findingId,
	analyticsProperties,
	isViewCounted,
}: RecordViewOptions): Promise<boolean> {
	if (!(await isTopicFindingVisible(userId, findingId))) {
		return false
	}

	// count the open among the finding's views, and record its view event. a finding deleted since the visibility check
	// records nothing. nothing reads view events for scoring
	if (isViewCounted) {
		if (!(await addFindingView(findingId))) {
			return false
		}
		await db.insert(findingViews).values({ findingId, userId, openedAt: new Date() })
	}
	await saveTopicFindingConsumed(userId, findingId, true)

	// track the event for analytics
	trackEvent("finding_opened", userId, analyticsProperties)
	return true
}

/**
 * Counts a visitor's open of a topic finding among its views, if a visitor may see it, and returns whether it counted.
 * A visitor has no read state, so nothing else is recorded.
 */
export async function countVisitorFindingView(findingId: string): Promise<boolean> {
	return (await isTopicFindingVisible(null, findingId)) && (await addFindingView(findingId))
}

// add one to the finding's views, returning false if the finding is gone
async function addFindingView(findingId: string): Promise<boolean> {
	const [viewedFindingRow] = await db
		.update(findings)
		.set({ viewCount: sql`${findings.viewCount} + 1` })
		.where(eq(findings.id, findingId))
		.returning({ id: findings.id })
	return viewedFindingRow !== undefined
}

// insert or delete the consumed row, with the access check already run by the exported callers
async function saveTopicFindingConsumed(userId: string, findingId: string, isConsumed: boolean): Promise<void> {
	// to unmark isConsumed, delete the topic finding's consumed row
	if (!isConsumed) {
		await db.delete(consumptions).where(and(eq(consumptions.userId, userId), eq(consumptions.findingId, findingId)))
		return
	}

	// to mark isConsumed, insert the topic finding's consumed row. a duplicate insert does nothing
	await db.insert(consumptions).values({ userId, findingId }).onConflictDoNothing()
}

// which of the findings the user has opened
async function loadOpenedFindingIds(handle: DbHandle, userId: string, findingIds: string[]): Promise<Set<string>> {
	const openedViews = await handle
		.selectDistinct({ findingId: findingViews.findingId })
		.from(findingViews)
		.where(
			and(
				inArray(findingViews.findingId, findingIds),
				eq(findingViews.userId, userId),
				isNotNull(findingViews.openedAt),
			),
		)
	return new Set(openedViews.map((openedView) => openedView.findingId))
}
