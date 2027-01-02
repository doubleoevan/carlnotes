import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionCatalogVersion, loadInspectionEntries, loadPublishedSkill } from "@carlnotes/db/packageSkills"
import { inspections } from "@carlnotes/db/schema/inspections"
import { packageSkills, skillEntries, skillEntryRevisions, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import { prepareInspectionProgressCommit, readInspectionProgress } from "./inspectionProgress"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { loadSkillReviewIdentities, priorSkillAnswers } from "./inspectionSkillHistory"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"bind only the visible, verified release at the confirmed head",
	async () => {
		await withInspectionFixture("upgrades", async ({ charge }) => {
			// Give the fixture its own public package.
			const topicId = crypto.randomUUID()
			const name = `lib-${topicId}`
			const commit = "a".repeat(40)
			const digest = "b".repeat(64)
			const assignment = { registry: "npm" as const, name }
			// Create a matching public assignment before its publication.
			await db.insert(topics).values({
				id: topicId,
				ownerId: charge.billedUserId,
				name,
				visibility: "public",
				topicKind: "skill",
				packageSkill: assignment,
			})
			await db.insert(packageSkills).values({ name, slug: name, topicId })
			try {
				// Keep an executable check on the private row only.
				await db.insert(skillPublications).values({ name, confirmed: commit })
				await db.insert(skillEntries).values({ id: topicId, name, api: "old", published: digest })
				const entry = {
					...assignment,
					id: "old",
					api: "old",
					source: "https://example.org/change",
					range: ">=1.0.0 <2.0.0",
					changedAt: "1.0.0",
					checkedThrough: "1.1.0",
					lookFor: "Use of old.",
					why: "The old method was removed.",
					fix: "Switch to the new method.",
				}
				const proof = { head: commit, run: 17, versions: ["1.1.0"] }
				await db.insert(skillEntryRevisions).values({
					entryId: topicId,
					digest,
					entry: { ...entry, check: { mode: "export", path: name, member: "old" }, kinds: ["upgrades"] },
					commit,
					proof,
					evidence: "test",
				})
				// Require the same advice as the public Topic.
				const publishedCatalog = await inspectionCatalogVersion()
				expect(publishedCatalog).toMatch(/^[a-f0-9]{64}$/)
				const [row] = await Array.fromAsync(loadInspectionEntries([name], "upgrades"))
				expect(await Array.fromAsync(loadInspectionEntries([name], "quality"))).toEqual([])
				// Bind the guide link to the same assignment and confirmed commit as the advice.
				expect(row).toMatchObject({ topicId, slug: name, commit, revision: digest })
				expect(row?.entry).toEqual((await loadPublishedSkill(topicId, name))?.entries[0])
				expect(row?.removedNames).toEqual(["old"])
				expect(row?.entry).not.toHaveProperty("check")
				const where = eq(skillEntryRevisions.digest, digest)
				// Withhold absent, stale and failed proof.
				for (const change of [
					{ proof: null },
					{ proof: { ...proof, head: "old" } },
					{ proof, failure: "failed" },
					{ failure: null, commit: "other" },
				]) {
					await db.update(skillEntryRevisions).set(change).where(where)
					expect(await Array.fromAsync(loadInspectionEntries([name], "upgrades"))).toEqual([])
					expect(await inspectionCatalogVersion()).not.toBe(publishedCatalog)
				}
				// Retire a verified revision and then switch the Topic's package.
				await db.update(skillEntryRevisions).set({ commit }).where(where)
				expect(await Array.fromAsync(loadInspectionEntries([name], "upgrades"))).toHaveLength(1)
				await db.update(skillEntries).set({ retiredAt: new Date() }).where(eq(skillEntries.name, name))
				expect(await Array.fromAsync(loadInspectionEntries([name], "upgrades"))).toEqual([])
				// Check reassignment separately from retirement.
				await db.update(skillEntries).set({ retiredAt: null }).where(eq(skillEntries.name, name))
				await db
					.update(topics)
					.set({ packageSkill: { ...assignment, name: "other" } })
					.where(eq(topics.id, topicId))
				expect(await Array.fromAsync(loadInspectionEntries([name], "upgrades"))).toEqual([])
				expect(await loadPublishedSkill(topicId, name)).toBeNull()
			} finally {
				// Remove only this public test identity.
				await db.delete(skillEntryRevisions).where(eq(skillEntryRevisions.digest, digest))
				await db.delete(skillEntries).where(eq(skillEntries.name, name))
				await db.delete(skillPublications).where(eq(skillPublications.name, name))
				await db.delete(packageSkills).where(eq(packageSkills.name, name))
			}
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("recover a partial review once and never advance its baseline", async () => {
	await withInspectionFixture("quality", async (options) => {
		const {
			topicId,
			charge: { inspectionId, billedUserId: ownerId },
		} = options
		const checkpoint = toInspectionCheckpointFixture("quality", 1)
		const answers = { pair: { outcome: "unaffected" as const } }
		checkpoint.pass.ending = { status: "partial", riskPlaces: [] }
		checkpoint.pass.skillReview = { used: { skills: [], unknownVersions: 1, incomplete: true }, answers }
		// Race delivery and a retry after a lost receipt.
		const write = prepareInspectionProgressCommit({ options, checkpoint, previous: 0, dollars: 1 })
		const revisions = await Promise.all([write(), write()])
		expect(revisions).toEqual([1, 1])
		// Restore the cursor only from the accepted revision.
		const recovered = await readInspectionProgress(inspectionId, topicId)
		expect(recovered?.pass.skillReview?.answers).toEqual(answers)
		expect(await priorSkillAnswers(topicId)).toBeUndefined()
		// Read completed pairs independently of the read baseline.
		await db.update(inspections).set({ status: "succeeded" }).where(eq(inspections.id, inspectionId))
		const [row] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		expect(Number(row?.cost)).toBe(1)
		expect(row?.readEvidence).toBeNull()
		expect(await priorSkillAnswers(topicId)).toEqual(answers)
		expect(await priorSkillAnswers(crypto.randomUUID())).toBeUndefined()

		// Expect an identity that names no user, model or payer, and one former identity that names all three.
		await db.update(inspections).set({ readAlias: "fixture" }).where(eq(inspections.id, inspectionId))
		const skillReviewSelection = { topicId, githubRepositoryId: 42, selection: "whole repository" }
		expect(await loadSkillReviewIdentities(skillReviewSelection)).toEqual({
			identity: JSON.stringify([topicId, 42, "whole repository"]),
			formerIdentities: [JSON.stringify([ownerId, topicId, 42, "whole repository", "fixture", "platform"])],
		})
	})
})
