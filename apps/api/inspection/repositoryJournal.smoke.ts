import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	authorizedRepositoryColumns,
	protectedModules,
	protectedRepository,
	reconnectPrivateRepositories,
} from "@carlnotes/db/inspectionMetadata"
import {
	githubRepositoryGrants,
	inspectionRepositories,
	inspections,
	repositoryTakeaways,
} from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { markPartialRead, stageInspectionEvidence } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { buildInspectionMap } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import { loadPinnedInspection, succeedInspection } from "@carlnotes/pipeline/inspections/inspectionStages"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import {
	publishRepositoryTakeaways,
	rateRepositoryTakeaway,
	readRepositoryJournal,
	repositoryBackground,
	repositoryReadContext,
} from "@carlnotes/pipeline/inspections/repositoryJournal"
import { eq } from "drizzle-orm"
import { toAcceptedTermsFields } from "../testSession"

async function verifyBaselinePublication(topicId: string, ownerId: string): Promise<void> {
	// Verify publication through the production transaction and encrypted columns, including retries.
	const baseline = async (): Promise<unknown> =>
		(
			await db
				.select({ evidence: inspectionRepositories.readBaseline })
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topicId))
		)[0]?.evidence
	const stage = async (commitSha: string, path: string): ReturnType<typeof loadPinnedInspection> => {
		const id = crypto.randomUUID()
		await db.insert(inspections).values({
			id,
			topicId,
			ownerId,
			inspectionKind: "performance",
			trigger: "manual",
			repositoryVisibility: "public",
			githubOwner: "selected",
			commitSha,
		})
		const pinned = await loadPinnedInspection(id)
		const map = buildInspectionMap(new Map([[path, "const value = 42"]]))
		const alias = "test-identity"
		const selection = "all"
		const decision = decideInspectionRead({
			current: map,
			first: true,
			selection,
			alias,
			isAncestor: false,
			rules: "snapshot-v1/notes-v1",
			now: new Date(),
		})
		await stageInspectionEvidence(
			pinned,
			{ payer: "platform", decision, alias, map, selection, commitCount: null },
			EMPTY_ARCHITECTURE,
		)
		return pinned
	}
	const first = await stage("1111111", "first.ts")
	expect(await baseline()).toBeNull()
	await succeedInspection(first)
	const saved = await baseline()
	expect(saved).toMatchObject({ commitSha: first.commitSha, notes: [{ path: "first.ts" }] })

	// A staged, stopped or partial inspection cannot overwrite the last success, even after redelivery.
	const interrupted = await stage("2222222", "second.ts")
	expect(await baseline()).toEqual(saved)
	await db.update(inspections).set({ status: "failed" }).where(eq(inspections.id, interrupted.inspectionId))
	await succeedInspection(interrupted)
	const incomplete = await stage("3333333", "third.ts")
	await markPartialRead(incomplete)
	await succeedInspection(incomplete)
	expect(await baseline()).toEqual(saved)
	const last = await stage("4444444", "last.ts")
	await succeedInspection(last)
	await succeedInspection(first)
	expect(await baseline()).toMatchObject({ commitSha: last.commitSha, notes: [{ path: "last.ts" }] })
}

test("private claims stay private and a concurrent vote or a fresh digest cannot undo rejection", async () => {
	const ownerId = crypto.randomUUID()
	const topicId = crypto.randomUUID()
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		email: `${ownerId}@example.com`,
		username: ownerId,
		usernameNormalized: ownerId,
		...toAcceptedTermsFields(),
	})
	try {
		await db.insert(topics).values({
			id: topicId,
			ownerId,
			name: "Private inspection",
			inspectionKind: "performance",
			visibility: "private",
			frequency: "weekly",
		})
		await db.insert(inspectionRepositories).values({
			topicId,
			ownerId,
			inspectionKind: "performance",
			githubRepositoryId: 123,
			githubOwner: "selected",
			githubName: "repository",
			defaultBranch: "main",
			repositoryVisibility: "public",
			inspectableBytes: 400,
		})
		await verifyBaselinePublication(topicId, ownerId)
		const publish = async (sha: string): Promise<void> =>
			db.transaction((tx) =>
				publishRepositoryTakeaways(
					tx,
					topicId,
					sha,
					buildInspectionMap(new Map([["src/load.ts", `export function load(){ return db.select() } //${sha}`]])),
				),
			)
		await publish("abc")
		const map = buildInspectionMap(new Map([["src/load.ts", "export function load(){ return db.select() } //abc"]]))
		expect((await repositoryBackground(topicId, ownerId, map, "script")).length).toBe(1)
		expect(await repositoryBackground(topicId, "other-owner", map, "read")).toEqual([])
		expect(
			await repositoryBackground(topicId, ownerId, buildInspectionMap(new Map([["src/load.ts", "unrelated"]])), "read"),
		).toEqual([])
		expect(await readRepositoryJournal(topicId, null, 1)).toBeNull()
		const journal = await readRepositoryJournal(topicId, ownerId, 1)
		const claim = journal?.items[0]
		if (!claim) {
			throw new Error("Missing authorized evidence")
		}
		expect(journal?.canRate).toBe(true)
		expect((await readRepositoryJournal(topicId, ownerId, 1, "product"))?.items).toEqual([])
		expect((await readRepositoryJournal(topicId, ownerId, 1, ["performance", "product"]))?.items).toEqual(
			journal?.items,
		)
		expect((await readRepositoryJournal(topicId, ownerId, 1, ["security", "upgrades"]))?.items).toEqual([])
		await Promise.all([
			rateRepositoryTakeaway(topicId, ownerId, claim.id, { rating: "down", note: "incorrect" }),
			rateRepositoryTakeaway(topicId, ownerId, claim.id, { rating: "up" }),
		])
		expect(await repositoryBackground(topicId, ownerId, map, "script")).toEqual([])
		expect(await repositoryBackground(topicId, ownerId, map, "read")).toEqual([
			JSON.stringify({ correction: "incorrect" }),
		])
		expect([...(await repositoryReadContext(topicId, ownerId, map, "read")).rejectedPaths]).toEqual(["src/load.ts"])
		expect((await readRepositoryJournal(topicId, ownerId, 1, "security"))?.items).toEqual([])
		await publish("def")
		expect((await readRepositoryJournal(topicId, ownerId, 1))?.items).toEqual([])
		expect(
			(await db.select().from(repositoryTakeaways).where(eq(repositoryTakeaways.sourceTopicId, topicId))).map(
				(row) => row.status,
			),
		).toEqual(["rejected"])
		// A newly private URL needs both the correct verified grant and a paused, private Topic.
		const [grant] = await db
			.insert(githubRepositoryGrants)
			.values({
				installationId: 987,
				ownerId,
				githubRepositoryId: 123,
				fullName: "owner-canary/name-canary",
				isPrivate: true,
			})
			.returning()
		const readPaused = async (): Promise<typeof inspectionRepositories.$inferSelect | undefined> =>
			(await db.select().from(inspectionRepositories).where(eq(inspectionRepositories.topicId, topicId)))[0]
		await db.transaction((tx) => reconnectPrivateRepositories(tx, ownerId, [123]))
		expect((await readPaused())?.githubGrantId).toBeNull()
		await db
			.update(inspectionRepositories)
			.set({ pauseReason: "unavailable", pausedAt: new Date() })
			.where(eq(inspectionRepositories.topicId, topicId))
		await db.transaction((tx) => reconnectPrivateRepositories(tx, ownerId, [456]))
		expect((await readPaused())?.githubGrantId).toBeNull()
		await db.transaction((tx) => reconnectPrivateRepositories(tx, ownerId, [123]))
		expect(await readPaused()).toMatchObject({
			githubGrantId: grant?.id,
			repositoryVisibility: "private",
			pauseReason: "unavailable",
			githubOwner: "selected",
			githubName: "repository",
		})
		await db
			.update(githubRepositoryGrants)
			.set({ revokedAt: new Date() })
			.where(eq(githubRepositoryGrants.ownerId, ownerId))
		expect(await readRepositoryJournal(topicId, ownerId, 1)).toBeNull()

		// Private repository access without an installation fails closed even for the owner.
		await db
			.update(inspectionRepositories)
			.set({
				githubGrantId: null,
				repositoryVisibility: "private",
				...protectedRepository(
					{ githubOwner: "owner-canary", githubName: "name-canary", defaultBranch: "branch-canary" },
					"private",
				),
				...protectedModules(["path-canary"], "private"),
			})
			.where(eq(inspectionRepositories.topicId, topicId))
		expect(await readRepositoryJournal(topicId, ownerId, 1)).toBeNull()
		const [ordinary] = await db
			.select({
				name: inspectionRepositories.githubName,
				owner: inspectionRepositories.githubOwner,
				modulePaths: inspectionRepositories.modulePaths,
				branch: inspectionRepositories.defaultBranch,
			})
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
		expect(ordinary).toEqual({ name: "repository", owner: "selected", branch: "default", modulePaths: null })
		const [worker] = await db
			.select(authorizedRepositoryColumns)
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
		expect(worker).toMatchObject({
			githubOwner: "owner-canary",
			githubName: "name-canary",
			defaultBranch: "branch-canary",
			modulePaths: ["path-canary"],
		})
	} finally {
		await db.delete(topics).where(eq(topics.id, topicId))
		await db.delete(users).where(eq(users.id, ownerId))
	}
})
