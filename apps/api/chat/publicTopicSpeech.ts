// Resolve the exact spoken part from a visitor's current public Topic before consulting the audio cache.
import type { PublicTopicSpeechPayload } from "@carlnotes/contracts/chat"
import { toSpokenParts } from "@carlnotes/contracts/spokenText"
import { db, isFindingShown as isTopicFindingShown } from "@carlnotes/db"
import { scans, findings as topicFindings } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { and, desc, eq, isNull, ne } from "drizzle-orm"

/** Only a complete part of a published Topic finding note or opening Topic scan note can be spoken. */
export async function loadPublicTopicSpeechText({
	page: { topicId, topicFindingId },
	text,
}: PublicTopicSpeechPayload): Promise<string | null> {
	// Check visibility and the Topic Finding’s parent Topic in the same read as its note.
	if (topicFindingId) {
		const [topicFinding] = await db
			.select({ topicFindingNote: topicFindings.relevanceExplanation })
			.from(topicFindings)
			.innerJoin(topics, eq(topics.id, topicFindings.topicId))
			.where(
				and(
					eq(topics.id, topicId),
					eq(topics.visibility, "public"),
					eq(topicFindings.id, topicFindingId),
					isTopicFindingShown,
				),
			)
			.limit(1)
		return toMatchingSpokenPart(topicFinding?.topicFindingNote, text)
	}

	// The feed can show a stopped scan. The Topic page uses the last completed scan.
	const latestScan = await loadPublicTopicScanNote(topicId, false)
	const spokenPart = toMatchingSpokenPart(latestScan?.topicScanNote, text)
	if (spokenPart || !latestScan?.stoppedAt) {
		return spokenPart
	}
	const completedScan = await loadPublicTopicScanNote(topicId, true)
	return toMatchingSpokenPart(completedScan?.topicScanNote, text)
}

function toMatchingSpokenPart(passage: string | null | undefined, requestedText: string): string | null {
	return passage ? (toSpokenParts(passage).find((part) => part === requestedText) ?? null) : null
}

// Read one indexed scan in the order used by the Topic card.
async function loadPublicTopicScanNote(
	topicId: string,
	shouldExcludeStoppedScans: boolean,
): Promise<{ topicScanNote: string | null; stoppedAt: Date | null } | undefined> {
	const [scan] = await db
		.select({ topicScanNote: scans.scanSummary, stoppedAt: scans.stoppedAt })
		.from(scans)
		.innerJoin(topics, eq(topics.id, scans.topicId))
		.where(
			and(
				eq(topics.id, topicId),
				eq(topics.visibility, "public"),
				eq(scans.status, "succeeded"),
				ne(scans.scanSummary, ""),
				shouldExcludeStoppedScans ? isNull(scans.stoppedAt) : undefined,
			),
		)
		.orderBy(desc(scans.startedAt), scans.id)
		.limit(1)
	return scan
}
