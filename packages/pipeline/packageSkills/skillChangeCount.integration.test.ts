// counts the listed changes of a Skill on a real database, over the jobs of several writer versions and Scans
import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { loadAdminSkills, loadMissingSkillChangeCount } from "@carlnotes/db/adminSkills"
import { skillCoverageLines, skillExtractionCalls, skillExtractions } from "@carlnotes/db/schema/packageSkills"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import { runWithGuideJob } from "./skillJobTestFixtures"

// a job with the changes that it listed without an entry. each job starts an hour after the previous job
type JobWithListedChanges = {
	id: string
	startHour: number
	changeLines: string[]
	isJobEnded?: boolean
	scanId?: string
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"each listed change counts once, even if several writer versions and Scans listed the change",
	async () => {
		await runWithGuideJob(async ({ skillExtractionId, packageName, topicId }) => {
			const saveSkillJob = async ({
				id,
				startHour,
				changeLines,
				isJobEnded = true,
				scanId,
			}: JobWithListedChanges): Promise<void> => {
				const createdAt = new Date(Date.UTC(2026, 11, 1, startHour))
				const jobColumns = { createdAt, doneAt: isJobEnded ? createdAt : null, scanId }

				// the fixture has created the current writer's job already
				await db
					.insert(skillExtractions)
					.values({ id, topicId, name: packageName, generation: 1, budget: 10, ...jobColumns })
					.onConflictDoUpdate({ target: skillExtractions.id, set: jobColumns })

				// save the lines of a job under one request that read the same page
				const url = "https://github.com/acme/lib/blob/main/CHANGELOG.md"
				const guideSection = { name: packageName, url, version: "2.0.0", versions: ["2.0.0"], text: "" }
				await db
					.insert(skillExtractionCalls)
					.values({ id: `call:${id}`, extractionId: id, source: guideSection, hold: 1, cost: 1 })

				// list each change as one that no example can prove
				await db.insert(skillCoverageLines).values(
					changeLines.map((changeLine) => ({
						extractionId: id,
						sourceId: `call:${id}`,
						line: changeLine,
						state: "notTestable" as const,
					})),
				)
			}
			// Check the Admin page and the public count against the same guide and Scan history.
			const readMissingChangeCount = async (): Promise<number> => {
				const count = await loadMissingSkillChangeCount(packageName)
				const { skillRows } = await loadAdminSkills()
				const row = skillRows.find(({ id }) => id === `gaps-${packageName}-notTestable`)
				expect(row?.reason).toBe(count ? `${count} changes` : undefined)
				return count
			}

			// the guide job of the first writer version and a later Scan list three changes
			await db.delete(skillExtractions).where(eq(skillExtractions.id, skillExtractionId))
			await saveSkillJob({
				id: `old:${packageName}`,
				startHour: 1,
				changeLines: ["The lid is gone", "The cup is gone"],
			})
			await saveSkillJob({
				id: `scan-1:${packageName}`,
				startHour: 2,
				changeLines: ["The spout is gone"],
				scanId: `1-${packageName}`,
			})
			expect(await readMissingChangeCount()).toBe(3)

			// the next writer lists the same changes in other words. the public count stays until this job ends
			const rewordedChangeLines = ["Removed the lid", "Removed the cup", "Removed the spout"]
			await saveSkillJob({ id: skillExtractionId, startHour: 3, changeLines: rewordedChangeLines, isJobEnded: false })
			expect(await readMissingChangeCount()).toBe(3)
			await db.update(skillExtractions).set({ doneAt: new Date() }).where(eq(skillExtractions.id, skillExtractionId))
			expect(await readMissingChangeCount()).toBe(3)

			// a later Scan lists one new change and one change that the guide job has listed
			const scanChangeLines = ["Removed the lid", "Removed the handle"]
			await saveSkillJob({
				id: `scan-2:${packageName}`,
				startHour: 4,
				changeLines: scanChangeLines,
				scanId: `2-${packageName}`,
			})
			expect(await readMissingChangeCount()).toBe(4)

			// A later guide with no gaps supersedes every earlier change when it finishes.
			const emptyGuideId = `empty:${packageName}`
			await db.insert(skillExtractions).values({
				id: emptyGuideId,
				topicId,
				name: packageName,
				generation: 1,
				budget: 10,
				createdAt: new Date(Date.UTC(2026, 11, 1, 5)),
			})
			expect(await readMissingChangeCount()).toBe(4)
			// Finish without adding a coverage line.
			await db.update(skillExtractions).set({ doneAt: new Date() }).where(eq(skillExtractions.id, emptyGuideId))
			expect(await readMissingChangeCount()).toBe(0)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("the changes of a first guide job count while the job runs", async () => {
	await runWithGuideJob(async ({ skillExtractionId, packageName }) => {
		await db.insert(skillExtractionCalls).values({
			id: `call:${packageName}`,
			extractionId: skillExtractionId,
			source: { name: packageName, url: "https://lib.dev/v2", version: "2.0.0", versions: ["2.0.0"], text: "" },
			hold: 1,
			cost: 1,
		})
		await db.insert(skillCoverageLines).values({
			extractionId: skillExtractionId,
			sourceId: `call:${packageName}`,
			line: "Removed the lid",
			state: "gap",
		})
		expect(await loadMissingSkillChangeCount(packageName)).toBe(1)
	})
})
