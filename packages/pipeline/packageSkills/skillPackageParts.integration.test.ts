// repairs of a check that names a part of its package, on a real database
import { expect, test } from "bun:test"
import { type SkillEvidence, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import {
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractionCalls,
} from "@carlnotes/db/schema/packageSkills"
import { eq, inArray } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import { readDraftEntry, readDraftProposal } from "./guideRepositoryTestFixtures"
import type { SkillProposal } from "./proposeSkillEntries"
import { skillDigest } from "./renderSkillFiles"
import { runWithGuideJob } from "./skillJobTestFixtures"
import { saveSkillCoverageLine } from "./skillWriterReceipts"

test.skipIf(!isIsolatedInspectionDatabase)(
	"a repair that corrects the package part is checked, and a repair of another name is refused",
	async () => {
		const packageKey = `pypi:lib-${crypto.randomUUID()}`
		await runWithGuideJob(async ({ skillExtractionId }) => {
			const guideSection: SkillEvidence = {
				...skillPackageFromKey(packageKey),
				url: "https://example.org/changelog",
				text: "## v3.0.0\nParse was removed. Format was removed.",
				version: "3.0.0",
				versions: ["2.0.0", "3.0.0"],
			}

			// save the paid request that read the section
			const extractionCallId = `call:${packageKey}`
			await db
				.insert(skillExtractionCalls)
				.values({ id: extractionCallId, extractionId: skillExtractionId, source: guideSection, hold: 1, cost: 1 })
			const skillJob = { id: skillExtractionId, name: packageKey, gaps: [] }

			// read the line of the request
			const readCoverageLine = async (): Promise<typeof skillCoverageLines.$inferSelect> => {
				const [coverageLine] = await db
					.select()
					.from(skillCoverageLines)
					.where(eq(skillCoverageLines.sourceId, extractionCallId))
				return coverageLine!
			}

			try {
				// the check of the first draft names no package part and fails
				const firstProposal = await readRemovalProposal({ guideSection, member: "Parse" })
				await db.transaction((transaction) =>
					saveSkillCoverageLine(transaction, skillJob, extractionCallId, guideSection, firstProposal),
				)
				const firstEntryDigest = skillDigest(firstProposal.entry)
				expect(await readCoverageLine()).toMatchObject({ state: "checking", digest: firstEntryDigest })

				// save the result of the failed check
				await db
					.update(skillEntryRevisions)
					.set({ failure: "Check failed at 2.0.0" })
					.where(eq(skillEntryRevisions.digest, firstEntryDigest))
				const failedObservations = [{ version: "2.0.0", bad: "value:true", good: "value:true", passed: false }]
				const failedCheckColumns = {
					state: "repair" as const,
					observations: failedObservations,
					checkUsed: false,
					digest: firstEntryDigest,
				}

				// a repair of another name is refused
				await db
					.update(skillCoverageLines)
					.set(failedCheckColumns)
					.where(eq(skillCoverageLines.sourceId, extractionCallId))
				const otherMemberRepair = await readRemovalProposal({ guideSection, member: "Format", packagePart: "lib.text" })
				const lineBeforeOtherMemberRepair = await readCoverageLine()
				await db.transaction((transaction) =>
					saveSkillCoverageLine(
						transaction,
						skillJob,
						extractionCallId,
						guideSection,
						otherMemberRepair,
						lineBeforeOtherMemberRepair,
					),
				)
				expect(await readCoverageLine()).toMatchObject({ state: "refused", reason: "Changed the original subject" })

				// a repair that adds the package part waits for its own check
				await db
					.update(skillCoverageLines)
					.set(failedCheckColumns)
					.where(eq(skillCoverageLines.sourceId, extractionCallId))
				const packagePartRepair = await readRemovalProposal({ guideSection, member: "Parse", packagePart: "lib.text" })
				const lineBeforePackagePartRepair = await readCoverageLine()

				// save the repair in place of the failed entry
				await db.transaction((transaction) =>
					saveSkillCoverageLine(
						transaction,
						skillJob,
						extractionCallId,
						guideSection,
						packagePartRepair,
						lineBeforePackagePartRepair,
					),
				)

				// the line and the entry have the digest of the repaired entry
				const repairedEntryDigest = skillDigest(packagePartRepair.entry)
				expect(await readCoverageLine()).toMatchObject({ state: "checking", reason: null, digest: repairedEntryDigest })
				const packageEntries = await db.select().from(skillEntries).where(eq(skillEntries.name, packageKey))
				expect(packageEntries.find(({ id }) => id === packagePartRepair.entry?.id)?.desired).toBe(repairedEntryDigest)
			} finally {
				// delete the entries of the package, because the fixture deletes only the job
				const packageEntryIds = db
					.select({ id: skillEntries.id })
					.from(skillEntries)
					.where(eq(skillEntries.name, packageKey))
				await db.delete(skillEntryRevisions).where(inArray(skillEntryRevisions.entryId, packageEntryIds))
				await db.delete(skillEntries).where(eq(skillEntries.name, packageKey))
			}
		}, packageKey)
	},
)

type ReadRemovalProposalOptions = { guideSection: SkillEvidence; member: string; packagePart?: string }

// read the writer's draft of a removal as a proposal. a refused draft fails the test with its reason
async function readRemovalProposal({
	guideSection,
	member,
	packagePart,
}: ReadRemovalProposalOptions): Promise<SkillProposal> {
	const removedCheck = { mode: "removed", member, ...(packagePart ? { packagePart } : {}) }
	return {
		...(await readDraftProposal({ check: removedCheck }, guideSection)),
		entry: await readDraftEntry({ check: removedCheck }, guideSection),
	}
}
