import { db } from "@carlnotes/db"
import { isUserPastDailySpendCutoff } from "@carlnotes/db/dailySpendCutoffs"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import {
	packageSkills,
	skillCoverageLines,
	skillExtractionCalls,
	skillExtractions,
} from "@carlnotes/db/schema/packageSkills"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { reserveUserSpend } from "@carlnotes/models/spendReservations"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm"
import { toTopicMemoryFindingFilter } from "../topicMemoryEvidence"
import { downloadedPackageVersions, readSkillPackage } from "./npmSkillPackage"
import { prepareSkillProposals } from "./proposeSkillEntries"
import { skillDigest } from "./renderSkillFiles"
import { discoverSkillGuides, readSkillEvidence, type SkillEvidence } from "./skillGuideSources"
import { reserveSkillCall, type SkillCoverageLine, type SkillExtraction, settleSkillCall } from "./skillWriterReceipts"

/** Keep the Scan and the guide backfill on separate receipts. */
export async function queueSkillScan(scanId: string, topicId: string, name: string) {
	const [assignment] = await db
		.select()
		.from(packageSkills)
		.where(and(eq(packageSkills.name, name), eq(packageSkills.topicId, topicId)))
	if (!assignment) {
		return
	}
	// Deduplicate child starts by Scan ID.
	const id = `scan:${scanId}`
	await db
		.insert(skillExtractions)
		.values({ id, topicId, name, generation: assignment.generation, scanId, budget: 0.75 })
		.onConflictDoNothing()
	return id
}

async function collectSkillEvidence(job: SkillExtraction, signal: AbortSignal, gaps: string[]) {
	const meta = await readSkillPackage(job.name)
	// Retain stable distribution tags when download counts are unavailable.
	const downloaded = job.scanId
		? []
		: await downloadedPackageVersions(job.name, signal).catch(() => {
				gaps.push("Weekly npm usage unavailable")
				return []
			})
	// Choose public Finding links or the verified guide list.
	const urls = job.scanId
		? (
				await db
					.select({ url: resources.url })
					.from(findings)
					.innerJoin(resources, eq(resources.id, findings.resourceId))
					.where(
						and(
							toTopicMemoryFindingFilter(job.topicId),
							or(eq(findings.scanId, job.scanId), eq(findings.foundScanId, job.scanId)),
						),
					)
					.orderBy(findings.id)
			).map((row) => row.url)
		: await discoverSkillGuides(meta, downloaded, signal)
	const evidence: SkillEvidence[] = []
	// Reject each unrelated origin before any request.
	for (const url of new Set(urls)) {
		signal.throwIfAborted()
		const sections = await readSkillEvidence(meta, url, signal).catch(() => [])
		// Record a missing guide without using an unverified alternative.
		if (!job.scanId && !sections.length) {
			gaps.push(`Missing guide ${gaps.length + 1}`)
		}
		evidence.push(...sections)
	}
	return evidence
}

async function isSkillExtractionPaused(job: SkillExtraction, ownerId: string): Promise<boolean> {
	return Boolean(job.scanId && (await isUserPastDailySpendCutoff(ownerId, "scheduledScans")))
}

/** Match receipts to immutable excerpts even when upstream pages move. */
export function selectUnpaidSkillSections(
	jobId: string,
	selected: SkillEvidence[],
	receipts: { id: string; cost: number | null }[],
) {
	if (receipts.some((row) => row.cost === null)) {
		return null
	}
	// Skip settled sections and repeated URLs within this response.
	const used = new Set(receipts.map((row) => row.id))
	return selected.flatMap((source) => {
		const id = `${jobId}:${skillDigest([source.name, source.url, source.text])}`
		if (used.has(id)) {
			return []
		}
		// Retain only the first occurrence.
		used.add(id)
		return [{ id, source }]
	})
}
// Load receipts before reserving new work.
async function unpaidGuideSections(job: SkillExtraction, selected: SkillEvidence[]) {
	const receipts = await db
		.select({ id: skillExtractionCalls.id, cost: skillExtractionCalls.cost, hold: skillExtractionCalls.hold })
		.from(skillExtractionCalls)
		.where(eq(skillExtractionCalls.extractionId, job.id))
	// Retain ambiguous attempts at their full hold without billing a guessed amount.
	const settled = receipts.map((row) => {
		if (row.cost === null) {
			job.spent += row.hold
			job.gaps.push(`Awaiting provider receipt for ${row.id}`)
		}
		// Keep the evidence key unavailable for a second charge.
		return { id: row.id, cost: row.cost ?? row.hold }
	})
	return selectUnpaidSkillSections(job.id, selected, settled)
}

// Keep one durable request per stage, including ambiguous timeouts.
async function requestSkillEntries(
	job: SkillExtraction,
	ownerId: string,
	signal: AbortSignal,
	source: SkillEvidence,
	id: string,
	line?: SkillCoverageLine,
) {
	signal.throwIfAborted()
	if (await isSkillExtractionPaused(job, ownerId)) {
		return false
	}
	const repair = line
		? {
				line: line.line,
				proposal: line.proposal,
				reason: line.reason ?? "Missing entry",
				observations: line.observations ?? undefined,
			}
		: undefined
	const request = await prepareSkillProposals(source, repair)
	// Count repairs against the original owner and the original batch.
	const reservation = job.scanId
		? await reserveUserSpend({ userId: ownerId, kind: "skillEntries", maxDollars: request.hold })
		: undefined
	if (reservation === "rejected") {
		return false
	}
	// Resolve the owner key before reserving the durable request.
	try {
		const key = reservation ? await loadOrProvisionUserLiteLLMKey(ownerId) : undefined
		signal.throwIfAborted()
		if (!(await reserveSkillCall(job, id, source, request.hold, line))) {
			return false
		}
		// Retry only the receipt transaction after crossing the model boundary.
		const result = await request.send(signal, key)
		if (result.empty) {
			job.gaps.push("Empty Skill response")
		}
		await runWithRetries({
			attempts: 3,
			delayMs: 250,
			runAttempt: () => settleSkillCall(job, id, source, result, line),
		})
		// Advance the section count only after its first receipt.
		job.spent += result.cost
		if (!line) {
			job.cursor++
		}
		return true
	} finally {
		// Release unused account credit on every exit.
		await reservation?.release()
	}
}

// Give each rejected entry one validation repair and each failed proof one check repair.
async function repairSkillLines(job: SkillExtraction, ownerId: string, signal: AbortSignal, checks: boolean) {
	for (const state of checks ? (["repair", "validation"] as const) : (["validation"] as const)) {
		const pending = await db
			.select({ line: skillCoverageLines, source: skillExtractionCalls.source })
			.from(skillCoverageLines)
			.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
			.where(and(eq(skillCoverageLines.extractionId, job.id), eq(skillCoverageLines.state, state)))
			.orderBy(skillCoverageLines.createdAt)
		// Consume each stage once, even after a worker restart.
		for (const { line, source } of pending) {
			const used = state === "validation" ? line.validationUsed : line.checkUsed
			const id = `${line.id}:${state}`
			if (source && !used && (await requestSkillEntries(job, ownerId, signal, source, id, line))) {
				continue
			}
			// Keep an unavailable, unaffordable or already dispatched repair out of the folder.
			await db
				.update(skillCoverageLines)
				.set({ state: "gap", reason: "No further repair available" })
				.where(and(eq(skillCoverageLines.id, line.id), eq(skillCoverageLines.state, state)))
		}
	}
}

async function dispatchSkillExtraction(job: SkillExtraction, ownerId: string, signal: AbortSignal) {
	await repairSkillLines(job, ownerId, signal, false)
	if (await isSkillExtractionPaused(job, ownerId)) {
		return
	}
	// Choose only original sections without a receipt.
	const selections = await collectSkillEvidence(job, signal, job.gaps)
	const evidence = await unpaidGuideSections(job, selections)
	if (!evidence) {
		return
	}
	// Record missing guides separately from lines lacking proof.
	if (!selections.length) {
		job.gaps.push("No verified public release guide")
	}
	// Stop before dispatch when the remaining allowance cannot cover the request.
	for (const { source, id } of evidence) {
		if (!(await requestSkillEntries(job, ownerId, signal, source, id))) {
			job.gaps.push(`No remaining allowance at section ${job.cursor}`)
			break
		}
		// Give a rejected line its turn before the next excerpt.
		await repairSkillLines(job, ownerId, signal, false)
	}
	await db.update(skillExtractions).set({ doneAt: new Date(), gaps: job.gaps }).where(eq(skillExtractions.id, job.id))
}

export async function repairWaitingSkillChecks(signal: AbortSignal) {
	const pending = await db
		.selectDistinct({ id: skillExtractions.id })
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(
			packageSkills,
			and(
				eq(packageSkills.topicId, skillExtractions.topicId),
				eq(packageSkills.name, skillExtractions.name),
				eq(packageSkills.generation, skillExtractions.generation),
			),
		)
		.where(
			and(inArray(skillCoverageLines.state, ["repair", "validation"]), sql`${skillExtractions.doneAt} is not null`),
		)
		.limit(10)
	for (const row of pending) {
		await extractSkillEntries(row.id, signal, true)
	}
	return pending.length
}

/** Recheck the stored Scan result and audience at execution time. */
export async function extractSkillEntries(id: string, signal: AbortSignal, checks = false) {
	await runWithJobLease({
		jobName: `skill-extraction:${id}`,
		runTask: async (lease) => {
			const [row] = await db
				.select({ job: skillExtractions, ownerId: topics.ownerId })
				.from(skillExtractions)
				.innerJoin(
					packageSkills,
					and(
						eq(packageSkills.name, skillExtractions.name),
						eq(packageSkills.generation, skillExtractions.generation),
						eq(packageSkills.topicId, skillExtractions.topicId),
					),
				)
				.innerJoin(topics, eq(topics.id, skillExtractions.topicId))
				.where(
					and(
						eq(skillExtractions.id, id),
						checks ? undefined : isNull(skillExtractions.doneAt),
						eq(topics.visibility, "public"),
					),
				)
			if (!row || (await hasUnconvertedPersonalSources(row.job.topicId))) {
				return
			}
			// Check the saved Scan owner and final state before spending.
			if (row.job.scanId) {
				const [scan] = await db
					.select()
					.from(scans)
					.where(
						and(
							eq(scans.id, row.job.scanId),
							eq(scans.status, "succeeded"),
							isNull(scans.stoppedAt),
							eq(scans.topicId, row.job.topicId),
						),
					)
				if (!scan || scan.ownerId !== row.ownerId) {
					return
				}
			}
			const deadline = AbortSignal.any([signal, lease])
			// Keep proof repairs independent of new section discovery.
			if (checks) {
				await repairSkillLines(row.job, row.ownerId, deadline, true)
			} else {
				await dispatchSkillExtraction(row.job, row.ownerId, deadline)
			}
		},
	})
}

/** Recover a missed child and process one guide backfill within the sweep deadline. */
async function queueMissedSkillScan() {
	// Select successful Scans only from the current assignment.
	const [missed] = await db
		.select({ scanId: scans.id, topicId: packageSkills.topicId, name: packageSkills.name })
		.from(packageSkills)
		.innerJoin(scans, and(eq(scans.topicId, packageSkills.topicId), gte(scans.startedAt, packageSkills.updatedAt)))
		.leftJoin(skillExtractions, eq(skillExtractions.scanId, scans.id))
		.where(and(isNull(skillExtractions.id), eq(scans.status, "succeeded"), isNull(scans.stoppedAt)))
		.orderBy(scans.startedAt)
		.limit(1)
	// Let the Scan key absorb a simultaneous completion.
	if (missed?.topicId) {
		await queueSkillScan(missed.scanId, missed.topicId, missed.name)
	}
}

export async function recoverSkillExtractions() {
	await queueMissedSkillScan()
	const pending = await db
		.select({ id: skillExtractions.id })
		.from(skillExtractions)
		.innerJoin(
			packageSkills,
			and(
				eq(packageSkills.generation, skillExtractions.generation),
				eq(packageSkills.topicId, skillExtractions.topicId),
				eq(packageSkills.name, skillExtractions.name),
			),
		)
		.where(
			and(
				isNull(skillExtractions.doneAt),
				sql`not exists (select 1 from ${skillExtractionCalls} where ${skillExtractionCalls.extractionId}=${skillExtractions.id} and ${skillExtractionCalls.cost} is null and ${skillExtractionCalls.createdAt}>now()-interval '4 minutes')`,
			),
		)
		.orderBy(skillExtractions.updatedAt)
		.limit(1)
	for (const job of pending) {
		// Give another Topic the next turn if a cutoff pauses this one.
		await db.update(skillExtractions).set({ updatedAt: new Date() }).where(eq(skillExtractions.id, job.id))
		await extractSkillEntries(job.id, AbortSignal.timeout(210000))
	}
}
