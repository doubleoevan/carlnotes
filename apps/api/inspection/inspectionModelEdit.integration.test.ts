import { expect, test } from "bun:test"
import { inspectionModels } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { saveInspectionSelection } from "./inspectionRepositoryModules"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"an owner's model edit preserves the active Inspection, schedule and pause",
	async () => {
		await withInspectionFixture("performance", async ({ topicId, charge }) => {
			// Start with a Fable run and a repository that must stay paused.
			const matchesTopic = eq(inspectionRepositories.topicId, topicId)
			const pausedAt = new Date()
			const settings = {
				scheduledFrequency: "weekly",
				pausedAt,
				pauseReason: "oversized",
				modulePaths: ["apps/web"],
			} as const
			await db
				.update(inspectionRepositories)
				.set({ ...settings, modulePaths: [...settings.modulePaths], inspectionModel: "anthropicPremium" })
				.where(matchesTopic)
			// Pin the running Inspection independently of the repository default.
			await db
				.update(inspections)
				.set({ pinnedInspectionModel: "anthropicPremium" })
				.where(eq(inspections.id, charge.inspectionId))

			// Reload the saved selection from the database after each edit.
			const readRepository = async (): Promise<typeof inspectionRepositories.$inferSelect | undefined> =>
				(await db.select().from(inspectionRepositories).where(matchesTopic))[0]
			for (const inspectionModel of inspectionModels) {
				const repository = await readRepository()
				if (!repository) {
					throw Error("Missing fixture")
				}
				// Save and check the next full read marker on a fresh query.
				const result = await saveInspectionSelection(repository, charge.ownerId, { inspectionModel })
				expect(result.status).toBe("saved")
				expect(await readRepository()).toMatchObject({
					...settings,
					inspectionModel,
					readBaseline: { modelChanged: true, activeInspectionId: charge.inspectionId },
				})
			}

			// Saving cannot create a new Inspection or repin the existing one.
			const runs = await db
				.select({ id: inspections.id, model: inspections.pinnedInspectionModel, status: inspections.status })
				.from(inspections)
				.where(eq(inspections.topicId, topicId))
			expect(runs).toEqual([{ id: charge.inspectionId, model: "anthropicPremium", status: "running" }])
		})
	},
)
