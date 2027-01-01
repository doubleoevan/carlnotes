// reopens finished guide jobs on a real database: which ones, how often, and with which allowance
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { skillCoverageLines, skillExtractionCalls, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { eq, inArray, isNotNull, or, sql } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import * as temporalClient from "../temporalClient"
import * as skillEvidenceProcess from "./collectSkillEvidenceProcess"
import { extractSkillEntries } from "./extractSkillEntries"
import * as refreshSkillGuides from "./refreshSkillGuides"
import { REOPENED_SKILL_JOB_IDS, reopenSkillGuideJobs, repeatRefusedSkillRequests } from "./reopenSkillGuideJobs"
import { runWithGuideJob } from "./skillJobTestFixtures"
import { recoverSkillExtractions } from "./startSkillExtractions"

afterEach(() => {
	mock.restore()
})

// the writer version of the four jobs, and the time at which every finished job of these tests was created and ended
const REOPENED_WRITER_VERSION = "dae94899b67ffa392338b21a58e6e6b842630b7d299793b8c729328c98fbe979"
const FINISHED_AT = new Date("2026-01-02T03:04:05Z")

// let the jobs of one writer version count as the current ones, beside the jobs of the Scans
function stubWriterVersion(writerVersion: string) {
	const currentGuideId = sql`${refreshSkillGuides.guideExtractionId("", writerVersion)}||${skillExtractions.name}`
	const skillJobFilter = or(isNotNull(skillExtractions.scanId), eq(skillExtractions.id, currentGuideId))
	spyOn(refreshSkillGuides, "currentSkillJobFilter").mockResolvedValue(skillJobFilter)
}

// a finished job: its id, package and Topic, its Scan if it has one, and what it has spent of its $10
type FinishedSkillJobOptions = { id: string; packageName: string; topicId: string; scanId?: string; spent?: number }

// save a finished job that has one receipt, and return it as it is stored
async function saveFinishedSkillJob({ id, packageName, topicId, scanId, spent = 2 }: FinishedSkillJobOptions) {
	const finishedTimes = { createdAt: FINISHED_AT, doneAt: FINISHED_AT }
	const finishedSkillJob = { ...finishedTimes, topicId, scanId, spent, budget: 10, gaps: ["Missing guide 1"] }

	// replace the job that the fixture has queued under the same id
	await db
		.insert(skillExtractions)
		.values({ ...finishedSkillJob, id, name: packageName, generation: 1 })
		.onConflictDoUpdate({ target: skillExtractions.id, set: finishedSkillJob })

	// give the job its receipt
	await db.insert(skillExtractionCalls).values({ id: `${id}:section`, extractionId: id, hold: 0.1, cost: spent })
	return loadSkillJob(id)
}

// load a job as it is stored
async function loadSkillJob(id: string) {
	const [skillJob] = await db.select().from(skillExtractions).where(eq(skillExtractions.id, id))
	return skillJob
}

test("exactly four jobs can reopen, so that they cost $40 at most", () => {
	expect(REOPENED_SKILL_JOB_IDS).toEqual([
		`guide:${REOPENED_WRITER_VERSION}:ai`,
		`guide:${REOPENED_WRITER_VERSION}:vite`,
		`guide:${REOPENED_WRITER_VERSION}:@tanstack/ai`,
		`guide:${REOPENED_WRITER_VERSION}:@tanstack/react-start`,
	])
})

// the package of each job, what the job has spent, and its allowance once it is reopened
const REOPENED_SKILL_JOBS = [
	["ai", 0.92, 10.92],
	["vite", 10, 20],
	["@tanstack/ai", 9.97, 19.97],
	["@tanstack/react-start", 2.14, 12.14],
] as const

test.skipIf(!isIsolatedInspectionDatabase).each(REOPENED_SKILL_JOBS)(
	"a sweep reopens and starts the job of %s, which has spent $%d, with an allowance of $%d",
	async (packageName, spent, reopenedBudget) => {
		await runWithGuideJob(async ({ topicId }) => {
			stubWriterVersion(REOPENED_WRITER_VERSION)
			const startWorkflowOnceSpy = spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue(undefined)
			const id = `guide:${REOPENED_WRITER_VERSION}:${packageName}`
			await saveFinishedSkillJob({ id, packageName, topicId, spent })
			await recoverSkillExtractions()

			// the job keeps its spend and its end. a worker of the previous release runs only a job that has no end
			const reopenedSkillJob = await loadSkillJob(id)
			expect(reopenedSkillJob).toMatchObject({ spent, doneAt: FINISHED_AT, gaps: ["Changelog not read yet"] })
			expect(reopenedSkillJob?.budget).toBeCloseTo(reopenedBudget)
			expect(reopenedSkillJob?.createdAt.getTime()).toBeGreaterThan(FINISHED_AT.getTime())
			expect(await db.$count(skillExtractionCalls, eq(skillExtractionCalls.extractionId, id))).toBe(1)

			// the sweep starts its workflow
			const startedWorkflowIds = startWorkflowOnceSpy.mock.calls.map(([{ workflowId }]) => workflowId)
			expect(startedWorkflowIds).toContain(`skills-${id}`)
		}, packageName)
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a job never reopens a second time: not before its next end or after it, not after a restart, and not for the next writer version",
	async () => {
		await runWithGuideJob(async ({ topicId }) => {
			stubWriterVersion(REOPENED_WRITER_VERSION)
			const id = `guide:${REOPENED_WRITER_VERSION}:ai`
			await saveFinishedSkillJob({ id, packageName: "ai", topicId })
			await reopenSkillGuideJobs()

			// a later sweep changes nothing while the job is read
			const reopenedSkillJob = await loadSkillJob(id)
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(id)).toEqual(reopenedSkillJob)

			// the job ends again and still has no entry
			const collectSkillEvidenceSpy = spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess")
			collectSkillEvidenceSpy.mockResolvedValue({ guideSections: [], gaps: [] })
			await extractSkillEntries({ skillExtractionId: id, signal: new AbortController().signal })
			const endedSkillJob = await loadSkillJob(id)
			expect(endedSkillJob).toMatchObject({ budget: 12, gaps: ["No verified public release guide"] })
			expect(endedSkillJob?.doneAt?.getTime()).toBeGreaterThan(FINISHED_AT.getTime())

			// a sweep in this process changes nothing
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(id)).toEqual(endedSkillJob)

			// a sweep in a new process changes nothing either
			const sweepScript = `await (await import("${import.meta.dir}/reopenSkillGuideJobs")).reopenSkillGuideJobs(); process.exit(0)`
			expect(await Bun.spawn(["bun", "-e", sweepScript], { env: Bun.env, stdout: "ignore" }).exited).toBe(0)
			expect(await loadSkillJob(id)).toEqual(endedSkillJob)

			// a sweep of the next writer version changes nothing either
			stubWriterVersion("next")
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(id)).toEqual(endedSkillJob)
		}, "ai")
	},
	30_000,
)

test.skipIf(!isIsolatedInspectionDatabase)("every other job keeps its end and its $10", async () => {
	await runWithGuideJob(async ({ topicId, ownerId }) => {
		await runWithGuideJob(async ({ packageName: otherPackageName, topicId: otherTopicId }) => {
			const [scan] = await db
				.insert(scans)
				.values({ topicId, ownerId, status: "succeeded" })
				.returning({ id: scans.id })

			// another package's job of the same writer version, and three other jobs of one of the four packages
			const aiSkillJob = { packageName: "ai", topicId }
			const otherJobId = `guide:${REOPENED_WRITER_VERSION}:${otherPackageName}`
			const finishedSkillJobs = [
				await saveFinishedSkillJob({ id: otherJobId, packageName: otherPackageName, topicId: otherTopicId }),
				await saveFinishedSkillJob({ ...aiSkillJob, id: "guide:earlier:ai" }),
				await saveFinishedSkillJob({ ...aiSkillJob, id: "guide:next:ai" }),
				await saveFinishedSkillJob({ ...aiSkillJob, id: `scan:${scan?.id}`, scanId: scan?.id }),
			]

			// neither a sweep of the four jobs' writer version nor one of the next version changes any of them
			for (const writerVersion of [REOPENED_WRITER_VERSION, "next"]) {
				stubWriterVersion(writerVersion)
				await reopenSkillGuideJobs()

				// compare each stored job with the one from before the sweep
				for (const finishedSkillJob of finishedSkillJobs) {
					expect(await loadSkillJob(finishedSkillJob?.id ?? "")).toEqual(finishedSkillJob)
				}
			}
		})
	}, "ai")
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"one of the four jobs does not reopen before its end, without a spend, or once the next writer version runs",
	async () => {
		await runWithGuideJob(async ({ topicId }) => {
			const aiSkillJob = { id: `guide:${REOPENED_WRITER_VERSION}:ai`, packageName: "ai", topicId }
			const finishedSkillJob = await saveFinishedSkillJob(aiSkillJob)

			// the next writer version runs
			stubWriterVersion("next")
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(aiSkillJob.id)).toEqual(finishedSkillJob)

			// a job that has spent nothing has read nothing
			stubWriterVersion(REOPENED_WRITER_VERSION)
			await db.update(skillExtractions).set({ spent: 0 }).where(eq(skillExtractions.id, aiSkillJob.id))
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(aiSkillJob.id)).toMatchObject({ budget: 10, gaps: ["Missing guide 1"] })

			// a job that has not ended still reads
			await db.update(skillExtractions).set({ spent: 2, doneAt: null }).where(eq(skillExtractions.id, aiSkillJob.id))
			await reopenSkillGuideJobs()
			expect(await loadSkillJob(aiSkillJob.id)).toMatchObject({ doneAt: null, budget: 10, gaps: ["Missing guide 1"] })
		}, "ai")
	},
)

// a time without credit, and one from the day before
const REFUSED_AT = new Date("2026-12-31T20:25:05Z")
const LOST_AT = new Date("2026-12-30T20:25:05Z")

// a change that ended without its repair, and the time of its unanswered repair request
type EndedSkillChangeOptions = {
	skillJobId: string
	repairRequestedAt: Date
	change: Pick<typeof skillCoverageLines.$inferInsert, "state" | "reason" | "observations">
}

// save such a change with its open repair request, and return its id
async function saveEndedSkillChange({ skillJobId, repairRequestedAt, change }: EndedSkillChangeOptions) {
	const id = crypto.randomUUID()
	const sourceId = `${skillJobId}:section`
	await db.insert(skillCoverageLines).values({ ...change, id, sourceId, extractionId: skillJobId, line: "A change" })
	const repairRequest = { id: `${id}:repair`, extractionId: skillJobId, hold: 0.3, createdAt: repairRequestedAt }
	await db.insert(skillExtractionCalls).values(repairRequest)
	return id
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"the requests that missing credit refused are sent again once, within the same allowance",
	async () => {
		await runWithGuideJob(async ({ topicId, packageName }) => {
			// a job that lost a read, and one that lost only repairs
			const [unreadJobId, readJobId] = [`guide:unread:${packageName}`, `guide:read:${packageName}`]
			await saveFinishedSkillJob({ id: unreadJobId, packageName, topicId })
			const readSkillJob = await saveFinishedSkillJob({ id: readJobId, packageName, topicId })
			const requestFields = { extractionId: unreadJobId, hold: 0.4, createdAt: REFUSED_AT }
			const refusedRead = { ...requestFields, id: `${unreadJobId}:section:read:2` }
			const paidRead = { ...requestFields, id: `${unreadJobId}:other:read:2`, cost: 0.1 }
			await db.insert(skillExtractionCalls).values([refusedRead, paidRead])

			// a failed check and one without a result, whose repairs were refused, and a repair that was lost a day before
			const observations = [{ version: "2.0.0", bad: "removed()", good: null, passed: false }]
			const failedChange = { state: "refused", reason: "No further repair available", observations } as const
			const unrunReason = "No further repair available. The check gave no result twice."
			const unrunChange = { state: "notTestable", reason: unrunReason } as const
			const [failedChangeId, unrunChangeId, lostChangeId] = await Promise.all([
				saveEndedSkillChange({ skillJobId: unreadJobId, repairRequestedAt: REFUSED_AT, change: failedChange }),
				saveEndedSkillChange({ skillJobId: readJobId, repairRequestedAt: REFUSED_AT, change: unrunChange }),
				saveEndedSkillChange({ skillJobId: readJobId, repairRequestedAt: LOST_AT, change: failedChange }),
			])
			await repeatRefusedSkillRequests()

			// only the refused requests are gone, with their holds
			const jobFilter = inArray(skillExtractionCalls.extractionId, [unreadJobId, readJobId])
			const remainingRequests = await db
				.select({ id: skillExtractionCalls.id })
				.from(skillExtractionCalls)
				.where(jobFilter)
			const paidRequestIds = [`${unreadJobId}:section`, `${readJobId}:section`, paidRead.id]
			const remainingRequestIds = [...paidRequestIds, `${lostChangeId}:repair`]
			expect(remainingRequests.map(({ id }) => id).toSorted()).toEqual(remainingRequestIds.toSorted())

			// their changes wait for a repair again, with the reason of the check
			const loadChange = async (id = "") => {
				const [change] = await db.select().from(skillCoverageLines).where(eq(skillCoverageLines.id, id))
				return change
			}
			expect(await loadChange(failedChangeId)).toMatchObject({ state: "repair", reason: "Check failed", observations })
			expect(await loadChange(unrunChangeId)).toMatchObject({
				state: "repair",
				reason: "The check gave no result twice.",
			})
			expect(await loadChange(lostChangeId)).toMatchObject(failedChange)

			// only the job with an unread section is open again, with its allowance and its spend
			const reopenedSkillJob = await loadSkillJob(unreadJobId)
			const unchangedFields = { spent: 2, budget: 10, doneAt: FINISHED_AT }
			expect(reopenedSkillJob).toMatchObject({ ...unchangedFields, gaps: ["Changelog not read yet"] })
			expect(await loadSkillJob(readJobId)).toEqual(readSkillJob)

			// a later sweep changes nothing
			await db.update(skillExtractions).set({ gaps: [] }).where(eq(skillExtractions.id, unreadJobId))
			const endedSkillJob = await loadSkillJob(unreadJobId)
			await repeatRefusedSkillRequests()
			expect(await loadSkillJob(unreadJobId)).toEqual(endedSkillJob)
		})
	},
)
