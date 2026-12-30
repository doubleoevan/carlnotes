import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq } from "drizzle-orm"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { SkillAnswers } from "./inspectionSkillAnswers"

// Use the same billing and repository scope when pricing and restoring prior answers.
export function skillReviewIdentity(
	ownerId: string,
	topicId: string,
	githubRepositoryId: number,
	{
		selection,
		aiModelAlias,
		inspectionPayer,
	}: Pick<InspectionReadPlan, "selection" | "aiModelAlias" | "inspectionPayer">,
) {
	return JSON.stringify([ownerId, topicId, githubRepositoryId, selection, aiModelAlias, inspectionPayer])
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
