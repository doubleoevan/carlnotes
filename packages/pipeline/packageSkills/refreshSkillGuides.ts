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
	const id = guideExtractionId(name, await currentWriterVersion())
	await tx
		.insert(skillExtractions)
		.values({ id, topicId, name, generation, budget: SKILL_GUIDE_BUDGET_DOLLARS })
		.onConflictDoUpdate({ target: skillExtractions.id, set: { topicId, generation } })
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
		for (const assignment of missing) {
			if (assignment.topicId) {
				await scheduleSkillGuide(tx, assignment.topicId, assignment.name, assignment.generation)
			}
		}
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
		const receipts = await tx
			.select({
				evidence: skillEntryRevisions.evidence,
				source: skillExtractionCalls.source,
				sourceId: skillCoverageLines.sourceId,
				proposal: skillCoverageLines.proposal,
				line: skillCoverageLines.line,
				entryId: skillEntryRevisions.entryId,
			})
			.from(skillEntryRevisions)
			.innerJoin(skillCoverageLines, eq(skillCoverageLines.digest, skillEntryRevisions.digest))
			.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
			.innerJoin(skillEntries, eq(skillEntries.id, skillEntryRevisions.entryId))
			.where(eq(skillEntries.name, name))
		// Ignore additional readings linked to an existing proof. Only its original bytes may invalidate it.
		const evidence = new Map(
			receipts
				.filter((r) => r.source && skillDigest(r.source) === r.evidence)
				.map((r) => [`${r.evidence}:${r.entryId}`, r]),
		)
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
				await tx
					.insert(skillCoverageLines)
					.values({ extractionId, sourceId, proposal, line, state: "validation", reason })
			}
			// Withdraw the invalid entry before the next publication.
			await clearInvalidEntry(tx, row, revision.digest)
			await tx.update(skillPublications).set({ nextRun: new Date() }).where(eq(skillPublications.name, name))
		}
	})
}

async function clearInvalidEntry(tx: DbTransaction, row: typeof skillEntries.$inferSelect, digest: string) {
	const clear = {
		...(row.desired === digest ? { desired: null } : {}),
		...(row.published === digest ? { published: null } : {}),
	}
	// Guard against a concurrent retirement before queueing withdrawal.
	await tx
		.update(skillEntries)
		.set(clear)
		.where(and(eq(skillEntries.id, row.id), isNull(skillEntries.retiredAt)))
}
