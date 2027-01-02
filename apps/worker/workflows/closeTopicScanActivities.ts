import { skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { db } from "@carlnotes/db"
import { findingPersonalAnnotations } from "@carlnotes/db/schema/personalSources"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import type { Budget } from "@carlnotes/models/scanBudget"
import { notifyIndexNow } from "@carlnotes/pipeline/indexNow"
import { saveTopicVectors } from "@carlnotes/pipeline/meanVectors"
import { queueSkillScan } from "@carlnotes/pipeline/packageSkills/extractSkillEntries"
import { trackEvent } from "@carlnotes/server/analytics"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { and, count, eq, isNull, type SQL, sql } from "drizzle-orm"
import type { IngestStageResult, ReviewStageResult } from "./runTopicScanActivities"
import { toScanSourceResults } from "./scanSourceResults"

/**
 * Finishes the Scan by storing its counts and cost, saving its topic's vectors, and telling IndexNow if a public topic
 * gained or lost a finding.
 */
export async function finishScan(
	scanId: string,
	topicId: string,
	ownerId: string,
	ingestResult: IngestStageResult,
	reviewResult: ReviewStageResult,
): Promise<string | undefined> {
	const { review, budget } = reviewResult

	// what the Scan kept, read once from its own Findings instead of from the review, so the kept count and each
	// Source's kept count agree
	const keptFindingRows = await db
		.select({ url: resources.url, personalSourceScoreBonus: findings.personalSourceScoreBonus })
		.from(findings)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.where(eq(findings.scanId, scanId))
	const keptFindingUrls = keptFindingRows.map((keptFindingRow) => keptFindingRow.url)

	// what the review read again from the topic's earlier findings. a review from a worker before this count read none
	const earlierFoundCount = review.earlierFoundCount ?? 0

	// each Source's kept count beside its result, or null for a payload from a worker before source results
	const sourceResults = ingestResult.sourceResults
		? toScanSourceResults({
				ingestSourceResults: ingestResult.sourceResults,
				discoveredResources: ingestResult.resources,
				keptFindingUrls,
				earlierFoundCount,
			})
		: null

	// the write completes the Scan: what ingestion found and review read again, what review kept, each Source's result,
	// the per-stage costs, and the total
	const [finishedScan] = await db
		.update(scans)
		.set({
			status: ingestResult.status,
			foundCount: ingestResult.foundCount + earlierFoundCount,
			problemSources: ingestResult.problemSources,
			keptCount: keptFindingUrls.length,
			sourceResults,
			filteredCount: review.filteredCount,
			stageCosts: budget.stageCosts,
			scanSummary: review.scanSummary,
			reused: budget.fetchCounts.reusedCount,
			revalidated: budget.fetchCounts.revalidatedCount,
			fetched: budget.fetchCounts.fetchedCount,
			cost: budget.spentDollars.toString(),
			finishedAt: new Date(),
			// the sweep that marks a hung Scan failed writes its reason here, so a Scan that finishes afterward clears it
			error: null,
		})
		.where(eq(scans.id, scanId))
		.returning()
	if (!finishedScan) {
		return
	}

	// the Topic's scan status copy goes, so a poll reads the finished Scan
	await clearStatusReads("scan", topicId)

	// save the topic's vectors from what the scan kept
	await saveTopicVectorsAfterScan({ scanId, topicId })

	// load the topic for the analytics and the IndexNow notification, and stop if the topic was deleted
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!topic) {
		return
	}

	// report the scan with the owner's plan, and the owner's first succeeded scan once
	const [topicOwner] = await db.select({ plan: users.plan }).from(users).where(eq(users.id, ownerId))
	const scanAnalyticsProperties = {
		entryPoint: "worker",
		plan: topicOwner?.plan ?? "free",
		topicId,
		isTopicPublic: topic.visibility === "public",
	}
	trackEvent("scan_completed", ownerId, {
		...scanAnalyticsProperties,
		trigger: finishedScan.isManual ? "manual" : "scheduled",
		findingsKept: finishedScan.keptCount,
		status: finishedScan.status,
		personalFindingsKept: keptFindingRows.filter(({ personalSourceScoreBonus }) => personalSourceScoreBonus > 0).length,
		privateAnnotationsSaved: await countScanPrivateAnnotations(scanId),
	})
	if (ingestResult.status === "succeeded" && (await isFirstSucceededScan(ownerId))) {
		trackEvent("first_scan_completed", ownerId, scanAnalyticsProperties)
	}

	// tell IndexNow a public topic's page changed if a finding was added or filtered out
	const appUrl = appBaseUrl()
	if (appUrl && topic.visibility === "public" && review.addedOrFilteredFindingCount > 0) {
		await notifyIndexNow([`${appUrl}${toTopicPath(topic)}`])
	}
	if (topic.packageSkill && topic.visibility === "public" && ingestResult.status === "succeeded") {
		// Queue successful Scans of public Topics with a package assignment.
		return queueSkillScan(scanId, topicId, skillPackageKey(topic.packageSkill)).catch((error: unknown) => {
			// Leave missed extraction work for the scheduled repair.
			reportError(error, "worker", { scanId, topicId, operation: "queue-skill-extraction" })
			return undefined
		})
	}
	return undefined
}

/**
 * Close a Scan the user stopped, keeping what it managed to keep. It saves as succeeded instead of failed,
 * because its Findings are real and its cost is owed. The stoppedAt timestamp is what gives its daily scan back
 * and what tells the topic page it was stopped.
 * Nothing is emailed: a manual Scan reports to the page whoever stopped it is watching, and a scheduled
 * one sends no topic scan email for a Topic read only part way.
 * The spend is left as each stage recorded it. A cancelled stage's own totals never reach the workflow. The topic's
 * vectors are saved from what the Scan kept.
 */
export async function stopScan(scanId: string): Promise<void> {
	// the Scan saves the moment the stop arrives, while its cancelled stage is still winding down
	const [stoppedScan] = await db
		.update(scans)
		.set({ status: "succeeded", stoppedAt: new Date(), finishedAt: new Date() })
		.where(and(eq(scans.id, scanId), isNull(scans.finishedAt)))
		.returning({ topicId: scans.topicId })

	// clear the Topic's scan status copy, and save the topic's vectors from what the stopped scan kept
	if (stoppedScan?.topicId) {
		await clearStatusReads("scan", stoppedScan.topicId)
		await saveTopicVectorsAfterScan({ scanId, topicId: stoppedScan.topicId })
	}
}

// the scan that ended, and its topic
type SaveTopicVectorsAfterScanOptions = { scanId: string; topicId: string }

// save the topic's vectors after a scan ends. a failed save is reported and never fails the scan
async function saveTopicVectorsAfterScan({ scanId, topicId }: SaveTopicVectorsAfterScanOptions): Promise<void> {
	await saveTopicVectors(topicId).catch((error: unknown) => reportError(error, "database", { scanId, topicId }))
}

// how many sender-only annotations the Scan's Findings hold
async function countScanPrivateAnnotations(scanId: string): Promise<number> {
	const [annotationCountRow] = await db
		.select({ count: count() })
		.from(findingPersonalAnnotations)
		.innerJoin(findings, eq(findings.id, findingPersonalAnnotations.findingId))
		.where(eq(findings.scanId, scanId))
	return annotationCountRow?.count ?? 0
}

// whether the Scan that just finished is this owner's first Scan to succeed
async function isFirstSucceededScan(ownerId: string): Promise<boolean> {
	const [scanCountRow] = await db
		.select({ count: count() })
		.from(scans)
		.where(and(eq(scans.ownerId, ownerId), eq(scans.status, "succeeded")))
	return scanCountRow?.count === 1
}

/**
 * Record a Scan as failed along with what it had already spent, for a workflow whose stage threw an error, and save
 * the topic's vectors from what the Scan kept before it failed.
 */
export async function failScan(scanId: string, reason: string, budget?: Budget): Promise<void> {
	// a Scan that failed before its first stage returned has no spend to record. a stage that saved more spend before
	// it failed keeps its saved cost and stage costs, so the failure never lowers what the Scan spent
	const spend = budget ? toFailedScanSpend(budget) : {}
	const [failedScan] = await db
		.update(scans)
		.set({ status: "failed", error: reason, finishedAt: new Date(), ...spend })
		.where(eq(scans.id, scanId))
		.returning({ topicId: scans.topicId })

	// clear the Topic's scan status copy, and save the topic's vectors from what the failed scan kept before its stage
	// threw
	if (failedScan?.topicId) {
		await clearStatusReads("scan", failedScan.topicId)
		await saveTopicVectorsAfterScan({ scanId, topicId: failedScan.topicId })
	}
}

// the spend a failed Scan records: the budget's cost and stage costs, unless the row already holds a higher cost
function toFailedScanSpend(budget: Budget): { cost: SQL; stageCosts: SQL } {
	const cost = budget.spentDollars.toString()
	return {
		cost: sql`greatest(${scans.cost}, ${cost}::numeric)`,
		stageCosts: sql`case when ${scans.cost} > ${cost}::numeric then ${scans.stageCosts} else ${JSON.stringify(budget.stageCosts)}::jsonb end`,
	}
}
