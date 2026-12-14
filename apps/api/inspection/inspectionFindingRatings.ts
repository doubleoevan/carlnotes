// a reader's thumbs on an Inspection Finding with the words they wrote beside them, which any signed-in user who may view
// its Topic sets or clears. the ratings are stored, and nothing reads them into the finder yet

import type { ratings } from "@carlnotes/contracts/enums"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import { db } from "@carlnotes/db"
import { inspectionFindingRatings, inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, eq } from "drizzle-orm"
import { loadViewableTopic } from "../topic/accessibleFindings"
import { readInspectionFinding } from "./inspectionFindingsRead"

/**
 * Sets the user's thumbs on one of a Topic's Inspection Findings with the note beside them, or clears both for a null
 * rating, and returns the finding as the read returns it. A note left out keeps the saved one, and an empty note clears
 * it. Returns null for a Topic the user may not view or a finding it does not hold.
 */
export async function rateInspectionFinding({
	userId,
	topicId,
	findingId,
	rating,
	note,
}: {
	userId: string
	topicId: string
	findingId: string
	rating: (typeof ratings)[number] | null
	note?: string
}): Promise<InspectionFinding | null> {
	// a Topic the user may not view is not found
	if (!(await loadViewableTopic(userId, topicId))) {
		return null
	}

	// a finding of another Topic is not found either
	const [findingRow] = await db
		.select({ id: inspectionFindings.id })
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.id, findingId), eq(inspectionFindings.topicId, topicId)))
	if (!findingRow) {
		return null
	}

	// the user's one rating of the finding with its note, written or replaced
	const ratingKey = [inspectionFindingRatings.inspectionFindingId, inspectionFindingRatings.userId]
	if (rating) {
		const noteFields = note === undefined ? {} : { note: note || null }
		await db
			.insert(inspectionFindingRatings)
			.values({ inspectionFindingId: findingId, userId, rating, ...noteFields })
			.onConflictDoUpdate({ target: ratingKey, set: { rating, ...noteFields } })

		// the finding with the rating
		return readInspectionFinding({ topicId, findingId, userId })
	}

	// a null rating clears it
	await db
		.delete(inspectionFindingRatings)
		.where(
			and(eq(inspectionFindingRatings.inspectionFindingId, findingId), eq(inspectionFindingRatings.userId, userId)),
		)
	return readInspectionFinding({ topicId, findingId, userId })
}
