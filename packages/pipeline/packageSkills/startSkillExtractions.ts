// starts the workflow of each unfinished Skill job: a new Skill's right after its save, and in the sweep every job whose
// start was missed
import {
	SKILL_EXTRACTION_TASK_QUEUE,
	SKILL_EXTRACTION_WORKFLOW,
	toSkillExtractionWorkflowId,
} from "@carlnotes/contracts/skillExtractionWork"
import { db } from "@carlnotes/db"
import { packageSkills, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, gte, isNull } from "drizzle-orm"
import { isTemporalTransportFailure, startWorkflowOnce } from "../temporalClient"
import { loadAssignedSkillJobs, queueSkillScan } from "./extractSkillEntries"
import { currentSkillJobFilter, queueSkillGuideRefreshes } from "./refreshSkillGuides"
import { reopenSkillGuideJobs, repeatRefusedSkillRequests, unfinishedSkillJobFilter } from "./reopenSkillGuideJobs"
import { isSkillExtractionPaused } from "./skillGuideAttempts"

/**
 * Queues the Skill jobs that were missed, reopens the guide jobs that a migration page or missing credit kept from
 * their changelog, then starts every job that is unfinished.
 */
export async function recoverSkillExtractions(): Promise<void> {
	await queueMissedSkillScan()
	await queueSkillGuideRefreshes()
	await reopenSkillGuideJobs()
	await repeatRefusedSkillRequests()
	await startSkillExtractions()
}

/** Recover a missed child and queue its Scan's job. */
async function queueMissedSkillScan() {
	// Select successful Scans only from the current assignment.
	const [missedScan] = await db
		.select({ scanId: scans.id, topicId: packageSkills.topicId, name: packageSkills.name })
		.from(packageSkills)
		.innerJoin(scans, and(eq(scans.topicId, packageSkills.topicId), gte(scans.startedAt, packageSkills.updatedAt)))
		.leftJoin(skillExtractions, eq(skillExtractions.scanId, scans.id))
		.where(and(isNull(skillExtractions.id), eq(scans.status, "succeeded"), isNull(scans.stoppedAt)))
		.orderBy(scans.startedAt)
		.limit(1)
	// Let the Scan key absorb a simultaneous completion.
	if (missedScan?.topicId) {
		await queueSkillScan(missedScan.scanId, missedScan.topicId, missedScan.name)
	}
}

/**
 * Starts one workflow for each unfinished job of the public Skills, or of one Topic's Skill if a Topic is given. A job
 * that already runs is left alone, and a job whose owner is past the day's spend cutoff waits for a later sweep.
 */
export async function startSkillExtractions(topicId?: string): Promise<void> {
	const unfinishedSkillJobs = await loadAssignedSkillJobs(
		and(
			unfinishedSkillJobFilter,
			await currentSkillJobFilter(),
			topicId ? eq(skillExtractions.topicId, topicId) : undefined,
		),
	)

	// one job that cannot start never stops the others
	for (const { skillJob, ownerId } of unfinishedSkillJobs) {
		try {
			if (await isSkillExtractionPaused(skillJob, ownerId)) {
				continue
			}
			await startWorkflowOnce({
				workflow: SKILL_EXTRACTION_WORKFLOW,
				taskQueue: SKILL_EXTRACTION_TASK_QUEUE,
				workflowId: toSkillExtractionWorkflowId(skillJob.id),
				args: [skillJob.id],
			})
		} catch (error) {
			console.error(`could not start Skill job ${skillJob.id}`, error)
			reportError(error, "worker", { operation: "skillEntries", skillExtractionId: skillJob.id })

			// a Temporal server that cannot be reached fails every later start too, so the next sweep starts them all
			if (isTemporalTransportFailure(error)) {
				return
			}
		}
	}
}
