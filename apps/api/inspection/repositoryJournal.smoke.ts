import { expect, spyOn, test } from "bun:test"
import { type InspectionPackageChange, inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { db } from "@carlnotes/db"
import {
	authorizedRepositoryColumns,
	protectedModules,
	protectedRepository,
	reconnectInspectionRepositories,
} from "@carlnotes/db/inspectionMetadata"
import { repositoryTakeaways } from "@carlnotes/db/schema/inspectionFieldNotes"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import { decideInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadDecision"
import { markPartialRead, stageInspectionEvidence } from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { loadPinnedInspection, succeedInspection } from "@carlnotes/pipeline/inspections/inspectionStages"
import { planInspectionPodcastEpisode } from "@carlnotes/pipeline/inspections/planInspectionPodcastEpisode"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { publishRepositoryTakeaways, rateRepositoryTakeaway } from "@carlnotes/pipeline/inspections/repositoryJournal"
import {
	performanceSites,
	readRepositoryJournal,
	repositoryBackground,
	repositoryReadContext,
	scriptJournalBackground,
} from "@carlnotes/pipeline/inspections/repositoryJournalReads"
import { readTestMap, readTestSource } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { eq } from "drizzle-orm"
import { toAcceptedTermsFields } from "../testSession"
import { readFixPrompt, readFixPromptExport } from "./fixPromptRead"
import { readInspectionPackageChanges, readInspectionPackageCoverage } from "./inspectionPackageChanges"

async function verifyBaselinePublication(topicId: string, ownerId: string): Promise<void> {
	// Verify publication through the production transaction and encrypted columns, including retries.
	const baseline = async (): Promise<unknown> =>
		(
			await db
				.select({ evidence: inspectionRepositories.readBaseline })
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topicId))
		)[0]?.evidence
	// stage an inspection at the requested commit
	const stage = async (commitSha: string, path: string): ReturnType<typeof loadPinnedInspection> => {
		const id = crypto.randomUUID()
		await db.insert(inspections).values({
			id,
			topicId,
			billedUserId: ownerId,
			inspectionKind: "performance",
			trigger: "manual",
			repositoryVisibility: "public",
			githubOwner: "selected",
			commitSha,
		})
		const pinned = await loadPinnedInspection(id)
		const sourceRead = readTestSource(new Map([[path, "const value = 42"]]))
		const aiModelAlias = "test-identity"
		const selection = "all"
		const decision = decideInspectionRead({
			current: sourceRead.map,
			first: true,
			selection,
			isAncestor: false,
			rules: "snapshot-v1/notes-v1",
			now: new Date(),
		})
		await stageInspectionEvidence(
			pinned,
			{ ...sourceRead, inspectionPayer: "platform", decision, aiModelAlias, selection, commitCount: null },
			{ architecture: EMPTY_ARCHITECTURE },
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
	// complete a partial read and inspect the baseline
	const incomplete = await stage("3333333", "third.ts")
	await markPartialRead(incomplete)
	await succeedInspection(incomplete)
	expect(await baseline()).toEqual(saved)
	// finish inspections out of order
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
			topicKind: "inspection",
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
					readTestMap(new Map([["src/load.ts", `export function load(){ return db.select() } //${sha}`]])),
				),
			)
		await publish("abc")
		const repositoryMap = readTestMap(new Map([["src/load.ts", "export function load(){ return db.select() } //abc"]]))
		expect((await repositoryBackground(topicId, ownerId, repositoryMap, "script")).length).toBe(1)
		expect(await repositoryBackground(topicId, "other-owner", repositoryMap, "read")).toEqual([])
		expect(
			await repositoryBackground(topicId, ownerId, readTestMap(new Map([["src/load.ts", "unrelated"]])), "read"),
		).toEqual([])
		expect(await readRepositoryJournal(topicId, null, 1)).toBeNull()
		// read the journal and require a claim
		const journal = await readRepositoryJournal(topicId, ownerId, 1)
		const claim = journal?.items[0]
		if (!claim) {
			throw new Error("Missing authorized evidence")
		}
		// check the owner's rating permission and journal tag filters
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
		expect(await repositoryBackground(topicId, ownerId, repositoryMap, "script")).toEqual([])
		expect(await repositoryBackground(topicId, ownerId, repositoryMap, "read")).toEqual([
			JSON.stringify({ correction: "incorrect" }),
		])
		expect([...(await repositoryReadContext(topicId, ownerId, repositoryMap, "read")).rejectedPaths]).toEqual([
			"src/load.ts",
		])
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
		// read the stored pause around each transaction
		const readPaused = async (): Promise<typeof inspectionRepositories.$inferSelect | undefined> =>
			(await db.select().from(inspectionRepositories).where(eq(inspectionRepositories.topicId, topicId)))[0]
		await db.transaction((tx) => reconnectInspectionRepositories(tx, ownerId, [123]))
		expect((await readPaused())?.githubGrantId).toBeNull()
		// change the pause reason
		await db
			.update(inspectionRepositories)
			.set({ pauseReason: "unavailable", pausedAt: new Date() })
			.where(eq(inspectionRepositories.topicId, topicId))
		// check recovery against the new reason
		await db.transaction((tx) => reconnectInspectionRepositories(tx, ownerId, [456]))
		expect((await readPaused())?.githubGrantId).toBeNull()
		await db.transaction((tx) => reconnectInspectionRepositories(tx, ownerId, [123]))
		expect(await readPaused()).toMatchObject({
			githubGrantId: grant?.id,
			repositoryVisibility: "private",
			pauseReason: null,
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
		// check the ordinary read
		expect(ordinary).toEqual({ name: "repository", owner: "selected", branch: "default", modulePaths: null })
		// compare the worker’s authorized fields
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

// Publish a real encrypted action and read it through the same projection as the package list and Fix all.
test("Tech Stack keeps citations through retries and isolates corrections across Team changes", async () => {
	const ownerId = crypto.randomUUID()
	const topicId = crypto.randomUUID()
	const teamId = crypto.randomUUID()
	const id = crypto.randomUUID()
	const filePath = "src/orders.ts"
	const repositoryMap = readTestMap(new Map([[filePath, 'import { page } from "page-kit"\npage()']]))
	const row: InspectionPackageChange = {
		packageName: "page-kit",
		installedPackageVersion: "1.0.0",
		latestStablePackageVersion: "1.2.0",
		targetPackageVersion: "1.1.0",
		packageVersionPublishedAt: "2026-11-01",
		declaringWorkspacePaths: ["."],
		packageChangeKinds: ["New features"],
		packageCallSites: [{ filePath, line: 2, api: "page", symbolName: "page" }],
		packageChangeSummary: "Stream results",
		packageChangeReason: "Read orders in batches.",
		packageEvidenceUrl: "https://github.com/example/page-kit/releases/tag/v1.1.0",
		packageChangeImpactScore: 10,
		isPackageMigrationPlanRequired: false,
		inspectionFindingFingerprint: "order-pages",
	}
	// A private Topic on a public repository shares nothing with the next owning Team.
	await db.insert(users).values({
		id: ownerId,
		name: ownerId,
		email: ownerId.concat("@example.com"),
		username: ownerId,
		usernameNormalized: ownerId,
		...toAcceptedTermsFields(),
	})
	// The synthetic repository has no remote checkpoint.
	const checkpoint = spyOn(store, "attachmentExists").mockResolvedValue(false)
	try {
		await db.insert(teams).values({ id: teamId, name: teamId })
		await db.insert(topics).values({
			id: topicId,
			ownerId,
			name: "Order pages",
			topicKind: "inspection",
			inspectionKind: "upgrades",
			visibility: "private",
			frequency: "weekly",
		})
		await db.insert(inspectionRepositories).values({
			topicId,
			ownerId,
			inspectionKind: "upgrades",
			githubRepositoryId: 123,
			githubOwner: "example",
			githubName: "shop",
			defaultBranch: "main",
			repositoryVisibility: "public",
			inspectableBytes: 400,
		})
		const snapshot = {
			topicId,
			billedUserId: ownerId,
			inspectionKind: "upgrades" as const,
			trigger: "scheduled" as const,
			repositoryVisibility: "public" as const,
			githubOwner: "example",
			commitSha: "1111111",
			readEvidence: { map: repositoryMap },
			inspectionPackageChanges: { rows: [row], incomplete: false },
		}
		await db.insert(inspections).values({ ...snapshot, id, startedAt: new Date("2026-11-01") })
		const findingId = crypto.randomUUID()
		await db.insert(inspectionFindings).values({
			id: findingId,
			topicId,
			fingerprint: "order-pages",
			findingType: "adoptPackageFeature",
			filePath,
			isPackagePathExcluded: !!inspectionPathExclusion(filePath),
			symbolName: "page",
			startLine: 2,
			endLine: 2,
			focusLine: 2,
			mechanism: row.packageChangeReason,
			fix: row.packageChangeSummary,
			impact: "medium",
			firstInspectionId: id,
			lastSeenInspectionId: id,
			lastSeenCommitSha: snapshot.commitSha,
			symbolLinesHash: "sample",
		})
		expect((await readInspectionPackageChanges(topicId)).inspectionPackageChanges).toEqual([])
		const pinned = await loadPinnedInspection(id)
		await succeedInspection(pinned)
		await succeedInspection(pinned)
		// Only a current, matching Performance issue can support a measured replacement.
		const performanceId = crypto.randomUUID()
		const runId = crypto.randomUUID()
		const evidenceId = crypto.randomUUID()
		await db.insert(topics).values({
			id: performanceId,
			ownerId,
			name: "Export timing",
			topicKind: "inspection",
			inspectionKind: "performance",
			visibility: "private",
			frequency: "weekly",
		})
		try {
			await db.insert(inspectionRepositories).values({
				topicId: performanceId,
				ownerId,
				inspectionKind: "performance",
				githubRepositoryId: 123,
				githubOwner: "example",
				githubName: "shop",
				defaultBranch: "main",
				repositoryVisibility: "public",
				inspectableBytes: 400,
			})
			await db.insert(inspections).values({
				...snapshot,
				id: runId,
				topicId: performanceId,
				inspectionKind: "performance",
				inspectionPackageChanges: null,
				startedAt: new Date("2026-11-01"),
				status: "succeeded",
			})
			await db.insert(inspectionFindings).values({
				id: evidenceId,
				topicId: performanceId,
				fingerprint: "batch-time",
				findingType: "synchronousIoOnHotPath",
				filePath,
				isPackagePathExcluded: !!inspectionPathExclusion(filePath),
				symbolName: "page",
				startLine: 2,
				endLine: 2,
				focusLine: 2,
				mechanism: "Export time",
				fix: "Batch exports",
				impact: "medium",
				firstInspectionId: runId,
				lastSeenInspectionId: runId,
				lastSeenCommitSha: snapshot.commitSha,
				symbolLinesHash: "sample",
			})
			// A different owner, commit, visibility or Team cannot reuse the evidence.
			const sites = (): ReturnType<typeof performanceSites> => performanceSites(topicId, ownerId, snapshot.commitSha)
			expect(await sites()).toEqual([{ filePath, line: 2 }])
			expect(await performanceSites(topicId, "unrelated", snapshot.commitSha)).toEqual([])
			expect(await performanceSites(topicId, ownerId, "2222222")).toEqual([])
			// exclude team and public topics
			await db.update(topics).set({ teamId }).where(eq(topics.id, performanceId))
			expect(await sites()).toEqual([])
			await db.update(topics).set({ teamId: null, visibility: "public" }).where(eq(topics.id, performanceId))
			expect(await sites()).toEqual([])
			// restore private access and dismiss the inspection finding
			await db.update(topics).set({ visibility: "private" }).where(eq(topics.id, performanceId))
			expect(await sites()).toHaveLength(1)
			await db.update(inspectionFindings).set({ status: "dismissed" }).where(eq(inspectionFindings.id, evidenceId))
			expect(await sites()).toEqual([])
		} finally {
			// remove the temporary topic
			await db.delete(topics).where(eq(topics.id, performanceId))
		}
		// inspect the published package snapshot
		const firstRead = await readInspectionPackageChanges(topicId)
		expect(firstRead.packageInspectionSnapshot).toEqual({ date: "2026-11-01", commitSha: snapshot.commitSha })
		const published = firstRead.inspectionPackageChanges
		expect(published).toHaveLength(1)
		expect(published[0]).toMatchObject({
			inspectionFindingId: findingId,
			packageEvidenceUrl: row.packageEvidenceUrl,
			packageCallSites: row.packageCallSites,
		})
		expect(published[0]).not.toHaveProperty("inspectionFindingFingerprint")

		// Two changes at one symbol share the issue, but each prompt uses only its own encrypted fix.
		const firstActionId = "a".repeat(64)
		const secondActionId = "b".repeat(64)
		const fixGuidanceByPackageChangeActionId = {
			[firstActionId]: "Use stream mode",
			[secondActionId]: "Use cursor mode",
		}
		const sharedRows = [
			{ ...row, packageChangeActionId: firstActionId },
			{
				...row,
				packageChangeSummary: "Add cursors",
				isPackageMigrationPlanRequired: true,
				packageChangeImpactScore: 1,
				packageChangeActionId: secondActionId,
			},
		]
		// update the stored package inspection
		await db
			.update(inspections)
			.set({ inspectionPackageChanges: { rows: sharedRows, fixGuidanceByPackageChangeActionId, incomplete: false } })
			.where(eq(inspections.id, id))
		// check the public response
		const publicPage = await readInspectionPackageChanges(topicId)
		expect(publicPage.inspectionPackageChanges.map((item) => item.inspectionFindingId)).toEqual([findingId, findingId])
		expect(JSON.stringify(publicPage)).not.toContain("Use cursor mode")
		// load a fix prompt for the published change
		const promptOptions = { topicId, userId: ownerId, inspectionFindingId: findingId }
		const prompt = await readFixPrompt({ ...promptOptions, packageChangeActionId: secondActionId })
		if (prompt.outcome !== "returned") {
			throw new Error("Missing shared action prompt")
		}
		// check both fix prompt formats for the selected action
		for (const format of prompt.fixPrompt.formats) {
			expect(format.text).toContain("Use cursor mode")
			expect(format.text).not.toContain("Use stream mode")
			expect(format.text).toContain("Wait for approval")
		}
		// request the fix prompt export for both actions
		const bulk = await readFixPromptExport({
			topicId,
			userId: ownerId,
			packageNameSearch: "page",
			statuses: ["open", "reopened"],
		})
		if (bulk.outcome !== "returned") {
			throw new Error("Missing shared action export")
		}
		expect(bulk.fixPromptExport.issueCount).toBe(1)
		expect(bulk.fixPromptExport.text).toContain("Use cursor mode")
		expect(bulk.fixPromptExport.text).toContain("Use stream mode")

		// Recording retries must reuse the episode and the same ranked finding.
		const first = await planInspectionPodcastEpisode(id)
		expect(first.plan.chapters).toMatchObject([{ chapterKind: "finding", inspectionFindingId: findingId }])
		expect((await planInspectionPodcastEpisode(id)).podcastEpisodeId).toBe(first.podcastEpisodeId)

		// Only actionable issues can offer prompts. Citations stay on the package.
		await db.update(inspectionFindings).set({ status: "dismissed" }).where(eq(inspectionFindings.id, findingId))
		const dismissed = (await readInspectionPackageChanges(topicId)).inspectionPackageChanges[0]
		expect(dismissed?.inspectionFindingId).toBeUndefined()
		expect(dismissed?.packageEvidenceUrl).toBe(row.packageEvidenceUrl)
		expect(await readFixPrompt({ ...promptOptions, packageChangeActionId: firstActionId })).toEqual({
			outcome: "notFound",
		})
		// read the single recorded fact
		const facts = await db.select().from(repositoryTakeaways).where(eq(repositoryTakeaways.sourceTopicId, topicId))
		expect(facts).toHaveLength(1)
		const fact = facts[0]
		if (!fact) {
			throw new Error("Missing library usage")
		}
		// check its tag and evidence
		expect(fact.tag).toBe("upgrades")
		expect(fact.evidence.text).toContain("page-kit")
		// seed a restricted security takeaway
		await db.insert(repositoryTakeaways).values({
			pool: fact.pool,
			sourceTopicId: topicId,
			sourceVisibility: "private",
			tag: "security",
			identity: "restricted",
			learnedSha: snapshot.commitSha,
			evidence: { ...fact.evidence, text: "restricted-marker" },
		})
		for (const purpose of ["read", "script"] as const) {
			const background = await repositoryBackground(topicId, ownerId, repositoryMap, purpose)
			expect(background).toHaveLength(1)
			expect(background.join(" ")).not.toContain("restricted-marker")
		}

		// The script gets the package count only for the current owner.
		expect((await readInspectionPackageChanges(topicId)).inspectionPackageChanges).toHaveLength(sharedRows.length)
		const script = await scriptJournalBackground(id, topicId, ownerId)
		expect(script.join(" ")).toContain('"packagesWithEvidence":1')
		expect(script.join(" ")).not.toContain("restricted-")
		expect(await scriptJournalBackground(id, topicId, "other-owner")).toEqual([])

		// A comparison may advance the issue before publication, even if the newer read then fails.
		const failedId = crypto.randomUUID()
		await db.insert(inspections).values({ ...snapshot, id: failedId, startedAt: new Date("2026-11-15") })
		await db
			.update(inspectionFindings)
			.set({ status: "open", lastSeenInspectionId: failedId })
			.where(eq(inspectionFindings.id, findingId))
		expect((await readInspectionPackageChanges(topicId)).inspectionPackageChanges[0]?.inspectionFindingId).toBe(
			findingId,
		)
		await db.update(inspections).set({ status: "failed" }).where(eq(inspections.id, failedId))
		expect((await readInspectionPackageChanges(topicId)).inspectionPackageChanges[0]?.inspectionFindingId).toBe(
			findingId,
		)

		// A later partial list must neither retire a cited fact nor link the old action to a new inspection.
		const partialId = crypto.randomUUID()
		await db.insert(inspections).values({
			...snapshot,
			id: partialId,
			startedAt: new Date("2026-12-01"),
			commitSha: "2222222",
			inspectionPackageChanges: {
				rows: [],
				incomplete: true,
				packageCoverageGaps: [{ packageName: "pages", packageCoverageReason: "The npm metadata request timed out." }],
			},
		})
		const repeat = await scriptJournalBackground(partialId, topicId, ownerId)
		expect(repeat.join(" ")).toContain('"partialCoverage":true')
		// expect only an architecture chapter for partial package coverage
		const quiet = await planInspectionPodcastEpisode(partialId)
		expect(quiet.plan.chapters).toEqual([{ chapterKind: "architecture", minutes: 1 }])
		expect(quiet.plan.dismissedMentionFindingIds).toEqual([])
		// finish the inspection and check the saved state
		await succeedInspection(await loadPinnedInspection(partialId))
		expect((await loadPinnedInspection(partialId)).readReasons).toContain("incomplete")
		expect(await readInspectionPackageChanges(topicId)).toMatchObject({
			inspectionPackageChanges: [],
			isPackageCoverageIncomplete: true,
		})
		expect((await readInspectionPackageCoverage(topicId, partialId))?.packageCoverageGaps).toEqual([
			{ packageName: "pages", packageCoverageReason: "The npm metadata request timed out." },
		])
		expect((await readRepositoryJournal(topicId, ownerId, 1, "upgrades"))?.items).toHaveLength(1)

		// Moving pools removes the original evidence. Corrections guide the next read but never the script.
		await db.update(topics).set({ teamId }).where(eq(topics.id, topicId))
		expect(await repositoryBackground(topicId, ownerId, repositoryMap, "read")).toEqual([])
		await db.update(topics).set({ teamId: null }).where(eq(topics.id, topicId))
		expect(await rateRepositoryTakeaway(topicId, ownerId, fact.id, { rating: "down", note: "Only in exports" })).toBe(
			true,
		)
		expect(await repositoryBackground(topicId, ownerId, repositoryMap, "script")).toEqual([])
		expect(await repositoryBackground(topicId, ownerId, repositoryMap, "read")).toEqual([
			JSON.stringify({ correction: "Only in exports" }),
		])
	} finally {
		checkpoint.mockRestore()
		await db.delete(topics).where(eq(topics.id, topicId))
		await db.delete(teams).where(eq(teams.id, teamId))
		await db.delete(users).where(eq(users.id, ownerId))
	}
})
