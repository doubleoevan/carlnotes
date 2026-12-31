import { type PublishedSkill, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { isReadySharedSource } from "@carlnotes/db/contentFilters"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { currentSkillAssignmentFilter, loadPublishedSkill } from "@carlnotes/db/packageSkills"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import {
	packageSkills,
	skillCoverageLines,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "@carlnotes/db/schema/packageSkills"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { skillWriterTimeoutMs } from "@carlnotes/models/skillEntryWriter"
import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm"
import { toTopicMemoryFindingFilter } from "../topicMemoryEvidence"
import { skillMigrationText } from "./proposeSkillEntries"
import {
	currentWriterVersion,
	guideExtractionId,
	queueSkillGuideRefreshes,
	reviewPreviousSkills,
} from "./refreshSkillGuides"
import { skillDigest } from "./renderSkillFiles"
import {
	isSkillExtractionPaused,
	nextGuideFocus,
	readSkillReceipts,
	requestSkillEntries,
	SkillReadDeadlineReached,
} from "./skillGuideAttempts"
import { discoverSkillGuides } from "./skillGuideDiscovery"
import { focusOnUncoveredChanges, publishedChangesInSection, skillGuideReads } from "./skillGuideReads"
import { readSkillEvidence, type SkillEvidence } from "./skillGuideSources"
import { downloadedPackageVersions, readSkillPackage } from "./skillPackageReleases"
import type { SkillExtraction } from "./skillWriterReceipts"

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

// Use public, ready Topic Sources only as hints for the registry's authority check.
async function publicGuideLinks(topicId: string) {
	// Ignore private Sources and unfinished conversions.
	const links = await db
		.select({ config: sources.config })
		.from(sources)
		.where(and(eq(sources.topicId, topicId), isReadySharedSource, inArray(sources.kind, ["url", "rss"])))
	return links.flatMap(({ config }) => (typeof config.url === "string" ? [config.url] : []))
}
async function collectSkillEvidence(job: SkillExtraction, signal: AbortSignal, gaps: string[]) {
	const packageMetadata = await readSkillPackage(job.name, signal)
	// Retain stable distribution tags when download counts are unavailable.
	const downloaded =
		job.scanId || (packageMetadata.registry && packageMetadata.registry !== "npm")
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
		: await discoverSkillGuides(packageMetadata, downloaded, signal, await publicGuideLinks(job.topicId))
	const evidence: SkillEvidence[] = []
	// Reject each unrelated origin before any request.
	for (const url of new Set(urls)) {
		signal.throwIfAborted()
		const sections = await readSkillEvidence(packageMetadata, url, signal).catch(() => [])
		// Record a missing guide without using an unverified alternative.
		if (!job.scanId && !sections.length) {
			gaps.push(`Missing guide ${gaps.length + 1}`)
		}
		evidence.push(...sections.map((section) => ({ ...section, text: section.text.replaceAll("\u0000", "") })))
	}
	return evidence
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
		const id = `${jobId}:${skillDigest([skillPackageKey({ registry: source.registry ?? "npm", name: source.name }), source.url, source.text])}`
		if (used.has(id)) {
			return []
		}
		// Retain only the first occurrence.
		used.add(id)
		return [{ id, source }]
	})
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
				.set({ state: "refused", reason: "No further repair available" })
				.where(and(eq(skillCoverageLines.id, line.id), eq(skillCoverageLines.state, state)))
			// Refresh the published count when a repair cannot run.
			await db.update(skillPublications).set({ nextRun: new Date() }).where(eq(skillPublications.name, job.name))
		}
	}
}

async function readGuidePass({
	job,
	ownerId,
	signal,
	pass,
	published,
	receipts,
	evidence,
}: {
	job: SkillExtraction
	ownerId: string
	signal: AbortSignal
	pass: 1 | 2 | 3
	published: PublishedSkill["entries"]
	receipts: Awaited<ReturnType<typeof readSkillReceipts>>
	evidence: { id: string; source: SkillEvidence }[]
}) {
	for (const { source, id } of evidence) {
		const text = skillMigrationText(source.text)
		if (!text) {
			continue
		}
		// Keep the original receipt key independent of changing answers and retries.
		const stage = pass === 1 ? id : `${id}:read:${pass}`
		if (receipts.some((r) => r.id === stage && r.cost !== null && !r.incomplete)) {
			continue
		}
		// Revisit only gaps supported by this exact excerpt.
		const excerpt = { ...source, text }
		const previous = publishedChangesInSection(excerpt, published)
		const focus =
			pass === 1 ? focusOnUncoveredChanges(previous) : await nextGuideFocus(excerpt, id, pass, receipts, previous)
		// Skip a completed follow-up without touching the original hold.
		if (pass !== 1 && !focus) {
			continue
		}
		if (!(await requestSkillEntries(job, ownerId, signal, source, stage, undefined, focus))) {
			return false
		}
		// Give refused prose its own turn before the next excerpt.
		await repairSkillLines(job, ownerId, signal, false)
	}
	return true
}
// Resume unfinished repairs before reading another section.
async function dispatchSkillExtraction(job: SkillExtraction, ownerId: string, signal: AbortSignal) {
	await repairSkillLines(job, ownerId, signal, false)
	if (await isSkillExtractionPaused(job, ownerId)) {
		return
	}
	// Recheck historical rules once before dispatching the first read of a new version.
	if (!job.scanId && job.cursor === 0) {
		await reviewPreviousSkills(job.name, job.id)
		await repairSkillLines(job, ownerId, signal, false)
	}
	// Discover eligible excerpts before reserving any new call.
	const selections = await collectSkillEvidence(job, signal, job.gaps)
	const evidence = selectUnpaidSkillSections(job.id, selections, []) ?? []
	if (!evidence.length) {
		job.gaps.push("No verified public release guide")
	}
	// Give every section a first read before paying for a second or third pass.
	// Use the same confirmed revision as the public Topic and Inspection readers.
	const published = job.scanId ? [] : ((await loadPublishedSkill(job.topicId, job.name))?.entries ?? [])
	for (const pass of skillGuideReads) {
		const receipts = await readSkillReceipts(job.id)
		const completed = await readGuidePass({ job, ownerId, signal, pass, published, receipts, evidence })
		if (!completed) {
			// Leave paused work pending without closing the job.
			if (await isSkillExtractionPaused(job, ownerId)) {
				return
			}
			// Record the first section that could not be funded.
			job.gaps.push(`No remaining allowance at section ${job.cursor}`)
			break
		}
	}
	await db.update(skillExtractions).set({ doneAt: new Date(), gaps: job.gaps }).where(eq(skillExtractions.id, job.id))
}

export async function repairWaitingSkillChecks(signal: AbortSignal) {
	const prefix = guideExtractionId("", await currentWriterVersion())
	const pending = await db
		.selectDistinct({ id: skillExtractions.id })
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(packageSkills, currentSkillAssignmentFilter)
		// Skip repairs from an earlier writer version.
		.where(
			and(
				sql`(${skillExtractions.scanId} is not null or ${skillExtractions.id}=${prefix}||${skillExtractions.name})`,
				inArray(skillCoverageLines.state, ["repair", "validation"]),
				sql`${skillExtractions.doneAt} is not null`,
			),
		)
		.limit(10)
	for (const row of pending) {
		await extractSkillEntries(row.id, signal, true)
	}
	return pending.length
}

/** Recheck the stored Scan result and audience at execution time. */
export async function extractSkillEntries(
	id: string,
	signal: AbortSignal,
	checks = false,
	startRequestsBeforeMs?: number,
) {
	await runWithJobLease({
		jobName: `skill-extraction:${id}`,
		runTask: async (lease) => {
			const [row] = await db
				.select({ job: skillExtractions, ownerId: topics.ownerId })
				.from(skillExtractions)
				.innerJoin(packageSkills, currentSkillAssignmentFilter)
				.innerJoin(topics, eq(topics.id, skillExtractions.topicId))
				.where(
					and(
						eq(skillExtractions.id, id),
						checks ? undefined : isNull(skillExtractions.doneAt),
						eq(topics.visibility, "public"),
					),
				)
			if (!row?.job.topicId || (await hasUnconvertedPersonalSources(row.job.topicId))) {
				return
			}
			// Refuse an obsolete guide job even if another worker scheduled it before deployment.
			const job = { ...row.job, topicId: row.job.topicId, startRequestsBeforeMs }
			if (!job.scanId && job.id !== guideExtractionId(job.name, await currentWriterVersion())) {
				return
			}
			// Check the saved Scan owner and final state before spending.
			if (job.scanId && !(await isCurrentSkillScan(job.scanId, job.topicId, row.ownerId))) {
				return
			}
			const deadline = AbortSignal.any([signal, lease])
			// Keep proof repairs independent of new section discovery.
			if (checks) {
				await repairSkillLines(job, row.ownerId, deadline, true)
			} else {
				await dispatchSkillExtraction(job, row.ownerId, deadline)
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
	const prefix = await queueSkillGuideRefreshes()
	// Pick one current job after queuing newly eligible guides.
	const pending = await db
		.select({ id: skillExtractions.id })
		.from(skillExtractions)
		.innerJoin(packageSkills, currentSkillAssignmentFilter)
		.where(
			and(
				isNull(skillExtractions.doneAt),
				sql`(${skillExtractions.scanId} is not null or ${skillExtractions.id}=${prefix}||${skillExtractions.name})`,
				sql`not exists (select 1 from ${skillExtractionCalls} where ${skillExtractionCalls.extractionId}=${skillExtractions.id} and ${skillExtractionCalls.cost} is null and ${skillExtractionCalls.createdAt}>now()-interval '4 minutes')`,
			),
		)
		.orderBy(skillExtractions.updatedAt)
		.limit(1)
	for (const job of pending) {
		// Give another Topic the next turn if a cutoff pauses this one.
		await db.update(skillExtractions).set({ updatedAt: new Date() }).where(eq(skillExtractions.id, job.id))
		// Reserve the writer's full three minutes plus five seconds to settle the receipt.
		try {
			const sweepWindowMs = 210_000
			const startRequestsBeforeMs = Date.now() + sweepWindowMs - skillWriterTimeoutMs - 5000
			await extractSkillEntries(job.id, AbortSignal.timeout(sweepWindowMs), false, startRequestsBeforeMs)
		} catch (error) {
			// Leave the unfinished job pending. Report any other failure to the sweep.
			if (!(error instanceof SkillReadDeadlineReached)) {
				throw error
			}
		}
	}
}

async function isCurrentSkillScan(scanId: string, topicId: string, ownerId: string) {
	const [scan] = await db
		.select({ id: scans.id })
		.from(scans)
		.where(
			and(
				eq(scans.id, scanId),
				eq(scans.topicId, topicId),
				eq(scans.ownerId, ownerId),
				eq(scans.status, "succeeded"),
				isNull(scans.stoppedAt),
			),
		)
	return !!scan
}
