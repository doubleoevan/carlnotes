import { expect, test } from "bun:test"
import { inspectionModels } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	isIsolatedInspectionDatabase,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toStoredInspectionMap } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { publishInspectionStatus } from "@carlnotes/pipeline/inspections/inspectionStages"
import {
	toTestReadEvidence,
	toTestSourceRead,
	toTestSourceReaderFile,
} from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { eq } from "drizzle-orm"
import { saveInspectionSelection } from "./inspectionRepositoryModules"

setUpInspectionRecoveryTests()

// the evidence that a read of one file stores, on the model with the given alias
function toInspectionReadEvidence({
	alias,
	commitSha,
}: {
	alias: string
	commitSha: string
}): ReturnType<typeof toTestReadEvidence> {
	const { map } = toTestSourceRead({ files: [toTestSourceReaderFile("src/orders.ts")] })
	return { ...toTestReadEvidence(toStoredInspectionMap(map), commitSha), alias }
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"an owner's model edit preserves the active Inspection, the last read, the schedule and the pause",
	async () => {
		await withInspectionFixture("performance", async ({ topicId, charge }) => {
			// Start with a running Fable Inspection, an earlier Opus read and a repository that must stay paused.
			const matchesTopic = eq(inspectionRepositories.topicId, topicId)
			const pausedAt = new Date()
			const lastReadCommitSha = "e".repeat(40)
			const settings = {
				scheduledFrequency: "weekly",
				pausedAt,
				pauseReason: "oversized",
				modulePaths: ["apps/web"],
				readBaseline: toInspectionReadEvidence({ alias: "Opus deployment", commitSha: lastReadCommitSha }),
				inspectedCommitSha: lastReadCommitSha,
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
				// Save the model, and check that nothing else changed.
				const saveSelectionResult = await saveInspectionSelection(repository, charge.billedUserId, { inspectionModel })
				expect(saveSelectionResult.status).toBe("saved")
				expect(await readRepository()).toMatchObject({ ...settings, inspectionModel })
			}

			// Saving cannot create a new Inspection or repin the existing one.
			const runs = await db
				.select({ id: inspections.id, model: inspections.pinnedInspectionModel, status: inspections.status })
				.from(inspections)
				.where(eq(inspections.topicId, topicId))
			expect(runs).toEqual([{ id: charge.inspectionId, model: "anthropicPremium", status: "running" }])

			// End the running Fable read. It becomes the next read's baseline, whichever model was saved meanwhile.
			const commitSha = INSPECTION_FIXTURE_COMMIT_SHA
			const readEvidence = toInspectionReadEvidence({ alias: "Fable deployment", commitSha })
			await db.update(inspections).set({ readEvidence }).where(eq(inspections.id, charge.inspectionId))
			await db.transaction((transaction) =>
				publishInspectionStatus(transaction, { inspectionId: charge.inspectionId, topicId, commitSha }),
			)
			expect(await readRepository()).toMatchObject({
				inspectionModel: inspectionModels.at(-1),
				inspectedCommitSha: commitSha,
				readBaseline: { alias: "Fable deployment", commitSha },
			})
		})
	},
)
