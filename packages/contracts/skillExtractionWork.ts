// the queue, the workflow and the workflow id that every start of a Skill job shares

// the queue of a job's workflow and of the activity that reads its guide sections. it is apart from the Journal's queue,
// so a long guide never takes a slot from a topic memory update
export const SKILL_EXTRACTION_TASK_QUEUE = "skill-extractions"

// the workflow that runs one job until the job ends
export const SKILL_EXTRACTION_WORKFLOW = "extractSkillEntriesWorkflow"

/**
 * Returns the workflow id of a Skill job. A Scan's job has the id that its Scan starts it under, so the sweep never
 * starts a job that already runs.
 */
export function toSkillExtractionWorkflowId(skillExtractionId: string): string {
	return `skills-${skillExtractionId.replace(/^scan:/, "")}`
}
