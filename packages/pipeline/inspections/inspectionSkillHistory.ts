import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq } from "drizzle-orm"
import type { SkillAnswers } from "./inspectionSkillAnswers"

// the code that a Topic's Skill reviews cover: its repository and the selected module paths
type SkillReviewSelection = { topicId: string; githubRepositoryId: number; selection: string }

/** The identity of a Topic's Skill reviews, and the identities that the previous release gave to these reviews. */
export type SkillReviewIdentities = { identity: string; formerIdentities?: string[] }

/**
 * Returns the identity of a Topic's Skill reviews and the identities that the previous release gave to these reviews.
 * The new identity names no user, model or payer, so a switch of one of these repeats no review.
 */
export async function loadSkillReviewIdentities({
	topicId,
	githubRepositoryId,
	selection,
}: SkillReviewSelection): Promise<SkillReviewIdentities> {
	const topicInspections = await db
		.selectDistinct({
			billedUserId: inspections.billedUserId,
			readAlias: inspections.readAlias,
			inspectionPayer: inspections.inspectionPayer,
		})
		.from(inspections)
		.where(eq(inspections.topicId, topicId))
	return {
		identity: JSON.stringify([topicId, githubRepositoryId, selection]),
		formerIdentities: topicInspections.map(({ billedUserId, readAlias, inspectionPayer }) =>
			JSON.stringify([billedUserId, topicId, githubRepositoryId, selection, readAlias, inspectionPayer]),
		),
	}
}

// Read only the latest authorized publication. Never promote a partial read to a comparison baseline.
export async function priorSkillAnswers(topicId?: string, baseline?: SkillAnswers): Promise<SkillAnswers | undefined> {
	if (!topicId) {
		return baseline
	}
	// Exclude unfinished runs and reports from other Topics.
	const [latest] = await db
		.select({ used: inspections.skillsUsed })
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "succeeded")))
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(1)
	// Resolve the scope and supporting reads again for each pair at the point of reuse.
	const partial = latest?.used?.partialAnswers as SkillAnswers | undefined
	return partial ? { ...baseline, ...partial } : baseline
}
