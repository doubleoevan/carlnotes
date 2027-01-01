// reopens four guide jobs that ended without their package's changelog, because a migration page among the Topic's
// Sources hid it, and repeats the requests that were refused on a day without credit. a job of the next writer version
// reads the changelog in its first run, so that version can delete this file
import { db } from "@carlnotes/db"
import { skillCoverageLines, skillExtractionCalls, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { and, between, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { currentSkillJobFilter, guideExtractionId } from "./refreshSkillGuides"
import { skillGuideBudget } from "./skillGuideReads"

// the packages and the writer version of the four jobs
const REOPENED_PACKAGE_NAMES = ["ai", "vite", "@tanstack/ai", "@tanstack/react-start"]
const REOPENED_WRITER_VERSION = "dae94899b67ffa392338b21a58e6e6b842630b7d299793b8c729328c98fbe979"

/**
 * The ids of the four jobs.
 */
export const REOPENED_SKILL_JOB_IDS = REOPENED_PACKAGE_NAMES.map((packageName) =>
	guideExtractionId(packageName, REOPENED_WRITER_VERSION),
)

/**
 * The gap of a reopened job until it has read the changelog.
 */
export const UNREAD_CHANGELOG_GAP = "Changelog not read yet"

/**
 * The filter for the jobs that still have something to read: the ones that never ended, and the reopened ones. A reopened
 * job keeps the time of its end, so that a worker of the previous release leaves it alone during a deploy.
 */
export const unfinishedSkillJobFilter = or(
	isNull(skillExtractions.doneAt),
	sql`${skillExtractions.gaps} @> ${JSON.stringify([UNREAD_CHANGELOG_GAP])}::jsonb`,
)

// the hours in which Anthropic refused every request of a Skill, because the account had no credit
const CREDIT_REFUSALS_STARTED_AT = new Date("2026-12-31T19:38:43Z")
const CREDIT_REFUSALS_ENDED_AT = new Date("2026-12-31T22:30:00Z")

/**
 * Reopens each of the four jobs once, after its end. The job keeps its receipts and gets a whole allowance on top of
 * what it has spent.
 */
export async function reopenSkillGuideJobs(): Promise<void> {
	// only a job that was never reopened still has its first allowance, because nothing else changes an allowance
	const finishedSkillJobFilter = and(
		inArray(skillExtractions.id, REOPENED_SKILL_JOB_IDS),
		await currentSkillJobFilter(),
		isNotNull(skillExtractions.doneAt),
		eq(skillExtractions.budget, skillGuideBudget),
		gt(skillExtractions.spent, 0),
	)

	// start a new first day too, on which GitHub has to answer
	await db
		.update(skillExtractions)
		.set({
			budget: sql`${skillExtractions.spent} + ${skillGuideBudget}`,
			gaps: [UNREAD_CHANGELOG_GAP],
			createdAt: new Date(),
		})
		.where(finishedSkillJobFilter)
}

/**
 * Lets the jobs send the requests again that Anthropic refused while the account had no credit. They cost nothing, but
 * their holds count against the allowances. A second run changes nothing, because no refused request is left.
 */
export async function repeatRefusedSkillRequests(): Promise<void> {
	await db.transaction(async (transaction) => {
		const refusedRequests = await transaction
			.delete(skillExtractionCalls)
			.where(
				and(
					isNull(skillExtractionCalls.cost),
					between(skillExtractionCalls.createdAt, CREDIT_REFUSALS_STARTED_AT, CREDIT_REFUSALS_ENDED_AT),
				),
			)
			.returning({ id: skillExtractionCalls.id, skillJobId: skillExtractionCalls.extractionId })
		if (!refusedRequests.length) {
			return
		}

		// give each change its one repair back, with the reason that its check left
		const refusedRequestIds = refusedRequests.map((refusedRequest) => refusedRequest.id)
		await transaction
			.update(skillCoverageLines)
			.set({
				state: "repair",
				reason: sql`case when ${skillCoverageLines.observations} is null
					then replace(${skillCoverageLines.reason}, 'No further repair available. ', '') else 'Check failed' end`,
			})
			.where(inArray(sql`${skillCoverageLines.id} || ':repair'`, refusedRequestIds))

		// reopen each job that has a section left to read, with the allowance that it has
		const readRequests = refusedRequests.filter((refusedRequest) => refusedRequest.id.includes(":read:"))
		const unreadJobIds = readRequests.map((readRequest) => readRequest.skillJobId)
		await transaction
			.update(skillExtractions)
			.set({ gaps: [UNREAD_CHANGELOG_GAP], createdAt: new Date() })
			.where(inArray(skillExtractions.id, unreadJobIds))
	})
}
