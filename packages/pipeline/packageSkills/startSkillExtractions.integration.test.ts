// starts Skill jobs from a real database over a stubbed Temporal client: which jobs a sweep starts
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { packageSkills, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import * as temporalClient from "../temporalClient"
import { runWithGuideJob } from "./skillJobTestFixtures"
import { startSkillExtractions } from "./startSkillExtractions"

afterEach(() => {
	mock.restore()
})

test.skipIf(!isIsolatedInspectionDatabase)("a sweep starts only the unfinished jobs of public Skills", async () => {
	await runWithGuideJob(async ({ skillExtractionId, packageName, topicId }) => {
		// count the starts of this package alone, because other suites share the database
		const startWorkflowOnceSpy = spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue(undefined)
		const countWorkflowStarts = async (): Promise<number> => {
			startWorkflowOnceSpy.mockClear()
			await startSkillExtractions()
			return startWorkflowOnceSpy.mock.calls.filter(([{ workflowId }]) => workflowId.endsWith(packageName)).length
		}
		expect(await countWorkflowStarts()).toBe(1)

		// a job of an earlier writer version never starts
		await db
			.insert(skillExtractions)
			.values({ id: `guide:earlier:${packageName}`, name: packageName, topicId, generation: 1, budget: 10 })
		expect(await countWorkflowStarts()).toBe(1)

		// a private Topic starts nothing
		await db.update(topics).set({ visibility: "private" }).where(eq(topics.id, topicId))
		expect(await countWorkflowStarts()).toBe(0)

		// a public Topic starts nothing either once its package is assigned again elsewhere
		await db.update(topics).set({ visibility: "public" }).where(eq(topics.id, topicId))
		await db.update(packageSkills).set({ generation: 2 }).where(eq(packageSkills.name, packageName))
		expect(await countWorkflowStarts()).toBe(0)
		await db.update(packageSkills).set({ generation: 1 }).where(eq(packageSkills.name, packageName))
		expect(await countWorkflowStarts()).toBe(1)

		// a finished job starts nothing
		await db.update(skillExtractions).set({ doneAt: new Date() }).where(eq(skillExtractions.id, skillExtractionId))
		expect(await countWorkflowStarts()).toBe(0)
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"a Scan's job starts only if the Topic's owner ran the Scan and nobody stopped it",
	async () => {
		await runWithGuideJob(async ({ packageName, topicId, ownerId }) => {
			await runWithGuideJob(async ({ ownerId: adminId }) => {
				// another account, such as an admin's, scanned the Topic
				const [scan] = await db
					.insert(scans)
					.values({ topicId, ownerId: adminId, status: "succeeded" })
					.returning({ id: scans.id })
				const scanId = scan?.id ?? ""
				await db
					.insert(skillExtractions)
					.values({ id: `scan:${scanId}`, name: packageName, topicId, generation: 1, scanId, budget: 0.75 })

				// return whether a sweep starts the Scan's job
				const startWorkflowOnceSpy = spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue(undefined)
				const willSweepStartScanJob = async (): Promise<boolean> => {
					startWorkflowOnceSpy.mockClear()
					await startSkillExtractions()
					return startWorkflowOnceSpy.mock.calls.some(([{ workflowId }]) => workflowId === `skills-${scanId}`)
				}
				expect(await willSweepStartScanJob()).toBe(false)

				// the owner's own Scan starts its job until the owner stops it
				await db.update(scans).set({ ownerId }).where(eq(scans.id, scanId))
				expect(await willSweepStartScanJob()).toBe(true)
				await db.update(scans).set({ stoppedAt: new Date() }).where(eq(scans.id, scanId))
				expect(await willSweepStartScanJob()).toBe(false)
			})
		})
	},
)
