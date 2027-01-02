import { toChunks } from "@carlnotes/contracts/arrays"
import { SKILL_GUIDE_BUDGET_DOLLARS, type SkillEntry, type SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { type DbTransaction, db } from "@carlnotes/db"
import {
	packageSkills,
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, isNotNull, isNull, or, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import { skillMigrationText } from "./proposeSkillEntries"
import { skillDigest, verifiedSkillEntry } from "./renderSkillFiles"
import { checkSkillLiterals } from "./skillAdviceChecks"
import { sourceNamesApi } from "./skillEvidenceRules"
import { needsSkillRewrite } from "./skillGuideReads"
import { checkMigrationAdvice } from "./skillMigrationAdvice"

// Include the exact shipped writer, check contracts and validation code in the backfill key.
export const writerInputs = [
	"../../models/prompts/extract-skill-entries.md",
	"../../models/skillEntryWriter.ts",
	"../../contracts/packageSkills.ts",
	"./proposeSkillEntries.ts",
	"./skillEntryFromProposal.ts",
	"./skillGuideReads.ts",
	"./skillGuideAttempts.ts",
	"./skillGuideDiscovery.ts",
	"./skillGuideSources.ts",
	"./skillGuideSections.ts",
	"./skillReleaseNotes.ts",
	"./readGuidePage.ts",
	"./swiftGuideDeclarations.ts",
	"./skillWriterResponse.ts",
	"./skillEvidenceRules.ts",
	"./skillMigrationAdvice.ts",
	"./skillAdviceChecks.ts",
	"./renderSkillFiles.ts",
	"./languageSkillChecks.ts",
	"./exampleObservations.ts",
	"./skillReleaseChecks.ts",
	"./skillCheckReport.ts",
]
let revision: Promise<string> | undefined
export function currentWriterVersion() {
	revision ??= Promise.all(writerInputs.map((path) => Bun.file(new URL(path, import.meta.url)).text())).then(
		skillDigest,
	)
	return revision
}

export function guideExtractionId(name: string, version: string) {
	return `guide:${version}:${name}`
}

// Build the id of a package's guide job inside a query, for the current writer version.
async function currentGuideExtractionId(packageName: SQLWrapper): Promise<SQL<string>> {
	return sql<string>`${guideExtractionId("", await currentWriterVersion())}||${packageName}`
}

/**
 * Returns the filter for the jobs that still count: a Scan's job, and a guide job of the current writer version.
 */
export async function currentSkillJobFilter(): Promise<SQL | undefined> {
	return or(
		isNotNull(skillExtractions.scanId),
		eq(skillExtractions.id, await currentGuideExtractionId(skillExtractions.name)),
	)
}

// Preserve settled calls and the original budget when a package changes hands.
export async function scheduleSkillGuide(tx: DbTransaction, topicId: string, name: string, generation: number) {
	await saveGuideAssignments(tx, [{ topicId, name, generation }])
}

type GuideAssignment = Pick<typeof packageSkills.$inferSelect, "name" | "topicId" | "generation">

async function saveGuideAssignments(tx: DbTransaction, assignments: GuideAssignment[]): Promise<void> {
	// Resolve a single writer revision for the locked assignments.
	const version = await currentWriterVersion()
	const rows = assignments.flatMap(({ name, topicId, generation }) =>
		topicId
			? [{ id: guideExtractionId(name, version), topicId, name, generation, budget: SKILL_GUIDE_BUDGET_DOLLARS }]
			: [],
	)
	if (!rows.length) {
		return
	}
	// Keep the existing spending, progress and call receipts on conflict.
	await tx
		.insert(skillExtractions)
		.values(rows)
		.onConflictDoUpdate({
			target: skillExtractions.id,
			set: { topicId: sql`excluded.topic_id`, generation: sql`excluded.generation` },
		})
}

// Enqueue existing Skills even when no admin has touched their Topic since deployment.
export async function queueSkillGuideRefreshes(): Promise<void> {
	const currentGuideId = await currentGuideExtractionId(packageSkills.name)
	await db.transaction(async (tx) => {
		// Lock only package assignments that still need this writer.
		const missing = await tx
			.select({ name: packageSkills.name, topicId: packageSkills.topicId, generation: packageSkills.generation })
			.from(packageSkills)
			.innerJoin(topics, eq(topics.id, packageSkills.topicId))
			// Match the writer revision and canonical registry key together.
			.leftJoin(skillExtractions, eq(skillExtractions.id, currentGuideId))
			.where(and(isNull(skillExtractions.id), eq(topics.visibility, "public")))
			.limit(50)
			.for("update", { of: packageSkills, skipLocked: true })
		// Serialize concurrent sweeps with assignment changes. Never reset an existing job.
		await saveGuideAssignments(tx, missing)
	})
}

// Recheck the stored evidence without executing a package or changing the original proof.
function priorEntryIssue(raw: SkillEntry, evidence?: SkillEvidence | null) {
	try {
		const entry = verifiedSkillEntry(raw)
		if (!evidence) {
			return undefined
		}
		// Require the source to support the claim after removing fixes.
		const text = skillMigrationText(evidence.text)
		if (!text || entry.source !== evidence.url || !sourceNamesApi({ ...evidence, text }, entry)) {
			return "Source no longer supports this change"
		}
		// Require the exact API to survive removal of any fixes, even if it shares a receiver.
		if (text !== evidence.text && evidence.text.includes(entry.api) && !text.includes(entry.api)) {
			return "Source no longer supports this change"
		}
		// Apply the current wording rules to the surviving evidence.
		checkSkillLiterals(entry, text)
		checkMigrationAdvice(entry, text)
		return undefined
	} catch (error) {
		return error instanceof Error ? error.message : "Invalid prior proposal"
	}
}

export function stillValidSkillEntry(raw: SkillEntry, evidence?: SkillEvidence | null) {
	return !priorEntryIssue(raw, evidence)
}

export async function reviewPreviousSkills(name: string, extractionId: string) {
	await db.transaction(async (tx) => {
		const active = await tx
			.select({ row: skillEntries, revision: skillEntryRevisions })
			.from(skillEntries)
			.innerJoin(
				skillEntryRevisions,
				or(
					eq(skillEntryRevisions.digest, skillEntries.published),
					eq(skillEntryRevisions.digest, skillEntries.desired),
				),
			)
			.where(and(eq(skillEntries.name, name), isNull(skillEntries.retiredAt)))
			.for("update", { of: skillEntries })
		if (!active.length) {
			return
		}
		// Keep the original source when a release recheck moved the range to a new digest.
		const receipts = await readActiveSkillReceipts(
			tx,
			active.map(({ revision }) => revision),
		)
		const { repairs, clearDesired, clearPublished } = reviewActiveEntries(extractionId, active, receipts)
		if (!clearDesired.length && !clearPublished.length) {
			return
		}
		// The locked entry rows keep the selected pointers stable until commit.
		for (const batch of toChunks(repairs, 1000)) {
			await tx.insert(skillCoverageLines).values(batch)
		}
		if (clearDesired.length) {
			await tx.update(skillEntries).set({ desired: null }).where(openEntryIds(clearDesired))
		}
		// Withdraw public pointers independently of pending replacements.
		if (clearPublished.length) {
			await tx.update(skillEntries).set({ published: null }).where(openEntryIds(clearPublished))
		}
		await tx.update(skillPublications).set({ nextRun: new Date() }).where(eq(skillPublications.name, name))
	})
}

function reviewActiveEntries(
	extractionId: string,
	active: { row: typeof skillEntries.$inferSelect; revision: typeof skillEntryRevisions.$inferSelect }[],
	receipts: Awaited<ReturnType<typeof readActiveSkillReceipts>>,
) {
	// Ignore additional readings linked to an existing proof. Only its original bytes may invalidate it.
	const evidence = new Map(
		receipts
			.filter((receipt) => receipt.source && skillDigest(receipt.source) === receipt.evidence)
			.map((receipt) => [`${receipt.evidence}:${receipt.entryId}`, receipt]),
	)
	// Collect only the repairs and pointers that need changing.
	const repairs: (typeof skillCoverageLines.$inferInsert)[] = []
	const clearDesired: string[] = []
	const clearPublished: string[] = []
	// Withdraw invalid pointers only. Never edit a proof, a retirement or the immutable history.
	for (const { row, revision } of active) {
		const receipt = evidence.get(`${revision.evidence}:${revision.entryId}`)
		const reason = priorEntryIssue(revision.entry, receipt?.source)
		if (!reason) {
			continue
		}
		// Queue a single validation repair for old prose using the original excerpt and program.
		if (receipt?.proposal && needsSkillRewrite(reason)) {
			const { sourceId, line, proposal } = receipt
			repairs.push({ extractionId, sourceId, proposal, line, state: "validation", reason })
		}
		// Keep a valid pointer when only its sibling revision is invalid.
		if (row.desired === revision.digest) {
			clearDesired.push(row.id)
		}
		if (row.published === revision.digest) {
			clearPublished.push(row.id)
		}
	}

	return { repairs, clearDesired, clearPublished }
}

function openEntryIds(ids: string[]) {
	return and(isNull(skillEntries.retiredAt), sql`${skillEntries.id}=any(${sql.param(ids)}::text[])`)
}

async function readActiveSkillReceipts(
	tx: DbTransaction,
	active: Pick<typeof skillEntryRevisions.$inferSelect, "entryId" | "evidence">[],
) {
	// Pair the entry with its original evidence, even if a later release changed its checked range.
	const entries = active.filter((revision) => revision.evidence)
	if (!entries.length) {
		return []
	}
	// Match exact pairs with two array parameters.
	const ids = entries.map((revision) => revision.entryId)
	const evidence = entries.map((revision) => revision.evidence)
	return (
		tx
			.select({
				evidence: skillEntryRevisions.evidence,
				source: skillExtractionCalls.source,
				// Keep the proposal tied to its original excerpt.
				sourceId: skillCoverageLines.sourceId,
				proposal: skillCoverageLines.proposal,
				line: skillCoverageLines.line,
				entryId: skillEntryRevisions.entryId,
			})
			// Load only receipts whose identity is still under review.
			.from(skillEntryRevisions)
			.innerJoin(skillCoverageLines, eq(skillCoverageLines.digest, skillEntryRevisions.digest))
			.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
			.where(
				sql`(${skillEntryRevisions.entryId},${skillEntryRevisions.evidence}) in (select * from unnest(${sql.param(ids)}::text[],${sql.param(evidence)}::text[]))`,
			)
	)
}
