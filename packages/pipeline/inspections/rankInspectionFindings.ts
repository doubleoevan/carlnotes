// Carl ranks open and reopened issues after writing titles. Performance saves up to 30 model ranks from 400 candidates.
// Quality and Security rank every eligible issue in code, with no model call. The podcast episode uses the first 30.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	INSPECTION_TOP_FINDING_COUNT,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { toUnmergedFindingFilter } from "@carlnotes/db/inspectionReports"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, desc, eq, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm"
import { z } from "zod"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"

// Performance sends up to 400 candidates, selected by impact and recency.
const RANK_READ_LIMIT = 400

// The kinds ranked in code, each with its order. Quality goes by severity and breadth. Security goes by severity, then
// exposure on the hot path, then reopening, then distinct cited sites. The fingerprint breaks every remaining tie.
const CODE_RANK_ORDERS: Partial<Record<InspectionKind, SQL>> = {
	quality: sql`severity, affected_modules desc, affected_sites desc, (status = 'reopened') desc, fingerprint`,
	security: sql`severity, is_on_hot_path desc, (status = 'reopened') desc, affected_sites desc, fingerprint`,
}

/**
 * Returns whether code ranks a kind's issues: every eligible Quality and Security issue, each kind in its own order.
 */
export function isRankedInCode(inspectionKind: InspectionKind): boolean {
	return inspectionKind in CODE_RANK_ORDERS
}

// the call's output. code keeps the ids it was given, once each and at most 30, which structured outputs do not enforce
const findingRanksOutput = z.strictObject({ rankedIds: z.array(z.string()) })
type InspectionFindingRanksOutput = z.infer<typeof findingRanksOutput>

// one open or reopened finding as the call reads it
export type RankableInspectionFinding = Pick<
	typeof inspectionFindings.$inferSelect,
	"id" | "impact" | "findingType" | "subject" | "title" | "filePath" | "symbolName" | "mechanism"
>

// how many findings the ranking holds, and what its call cost
export type InspectionFindingRanksResult = { rankedCount: number; dollars: number }

/**
 * Replaces current ranks. Quality and Security rank in the database. An unreadable Performance result clears old ranks.
 */
export async function rankInspectionFindings({
	signal,
	topicId,
	inspectionKind,
}: {
	topicId: string
	inspectionKind: InspectionKind
	signal?: AbortSignal
}): Promise<InspectionFindingRanksResult> {
	// a kind ranked in code makes no call
	const codeRankOrder = CODE_RANK_ORDERS[inspectionKind]
	if (codeRankOrder) {
		// number the open and reopened issues from 1 in the kind's order without the merged ones, and clear every other
		// rank, in one statement
		const ranked = await db.execute(sql`with ranked as (
			select id, case when is_ranked then row_number() over (partition by is_ranked order by ${codeRankOrder}) end as position
			from (
				select *, status in ('open','reopened') and ${toUnmergedFindingFilter(topicId)} as is_ranked
				from ${inspectionFindings} where topic_id=${topicId}
			) as finding)
			update ${inspectionFindings} as current_finding set severity_rank=ranked.position
			from ranked where current_finding.id=ranked.id returning severity_rank`)

		// no visitor's copy of the Topic's page shows the findings in the old order
		await clearVisitorPagesOfTopic(topicId)
		return { rankedCount: ranked.rows.filter((row) => row.severity_rank !== null).length, dollars: 0 }
	}

	// Reuse the saved action order when several actions share an Inspection Finding.
	if (inspectionKind === "upgrades") {
		// the latest saved action list
		const [latest] = await db
			.select({ rows: inspections.inspectionPackageChanges })
			.from(inspections)
			.where(and(eq(inspections.topicId, topicId), isNotNull(inspections.inspectionPackageChanges)))
			.orderBy(desc(inspections.startedAt))
			.limit(1)

		// Match every named action before applying the ranking cap. Resolved actions cannot take a place.
		const fingerprints = [
			...new Set((latest?.rows?.rows ?? []).flatMap((row) => row.inspectionFindingFingerprint ?? [])),
		]
		const actions = fingerprints.length
			? await db
					.select({ id: inspectionFindings.id, fingerprint: inspectionFindings.fingerprint })
					.from(inspectionFindings)
					.where(
						and(
							eq(inspectionFindings.topicId, topicId),
							inArray(inspectionFindings.status, ["open", "reopened"]),
							inArray(inspectionFindings.fingerprint, fingerprints),
						),
					)
			: []
		// Preserve the original action order and count a repeated finding once.
		const inspectionFindingIdByFingerprint = new Map(actions.map((row) => [row.fingerprint, row.id]))
		const ids = [
			...new Set(
				(latest?.rows?.rows ?? []).flatMap(
					(row) => inspectionFindingIdByFingerprint.get(row.inspectionFindingFingerprint ?? "") ?? [],
				),
			),
		]

		// the first 30 saved as the ranks
		const top = ids.slice(0, INSPECTION_TOP_FINDING_COUNT)
		await saveFindingRanks(topicId, top)
		await clearVisitorPagesOfTopic(topicId)
		return { rankedCount: top.length, dollars: 0 }
	}
	// the open and reopened findings, or no call
	const findings = await loadRankableFindings(topicId)
	if (!findings.length) {
		await saveFindingRanks(topicId, [])
		return { rankedCount: 0, dollars: 0 }
	}

	// the call over their impacts, titles, and mechanisms
	const { prompt } = await buildInspectionFindingRanksPrompt({ inspectionKind, findings })
	const call = await sendSchemaLockedInspectionCall({
		inspectionKind,
		prompt,
		signal,
		outputSchema: findingRanksOutput,
	})
	if (!call.output) {
		reportError(new Error(`the finding ranks call returned no result: ${call.stopReason}`), "inspection", { topicId })
	}

	// the ranks, and no visitor's copy of the Topic's page shows the findings in the old order
	const rankedIds = call.output ? toRankedInspectionFindingIds(call.output, findings) : []
	await saveFindingRanks(topicId, rankedIds)
	await clearVisitorPagesOfTopic(topicId)
	return { rankedCount: rankedIds.length, dollars: call.dollars }
}

/**
 * Returns the ids in the call's output that name a finding it was given, in its order, once each and at most 30.
 */
export function toRankedInspectionFindingIds(
	output: InspectionFindingRanksOutput,
	findings: RankableInspectionFinding[],
): string[] {
	const givenIds = new Set(findings.map(({ id }) => id))
	const rankedIds = [...new Set(output.rankedIds)].filter((id) => givenIds.has(id))
	return rankedIds.slice(0, INSPECTION_TOP_FINDING_COUNT)
}

/**
 * Builds the finding ranks prompt, with each finding's id, impact, type, title, place, and mechanism fenced.
 */
export async function buildInspectionFindingRanksPrompt({
	inspectionKind,
	findings,
}: {
	inspectionKind: InspectionKind
	findings: RankableInspectionFinding[]
}): Promise<BuiltPrompt> {
	// one line for each finding, then the template with the findings fenced
	const findingLines = findings.map(
		({ id, impact, findingType, subject, title, filePath, symbolName, mechanism }) =>
			`- ${id}, ${impact} impact ${findingType} (${INSPECTION_SUBJECT_NAMES[toInspectionFindingSubject({ findingType, subject })]})${title ? ` "${title}"` : ""} in ${symbolName} at ${filePath}: ${mechanism}`,
	)
	const { template, name, registryPrompt } = await fetchPromptTemplate("inspection-finding-ranks")
	const prompt = writePrompt(
		template,
		{ findings: findingLines.join("\n") },
		{
			inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
			rankedCount: String(INSPECTION_TOP_FINDING_COUNT),
		},
	)
	return { prompt, name, registryPrompt }
}

// a Topic's open and reopened findings without the merged ones, the high impact and most recently seen first, up to the
// read limit
function loadRankableFindings(topicId: string): Promise<RankableInspectionFinding[]> {
	return db
		.select({
			id: inspectionFindings.id,
			impact: inspectionFindings.impact,
			findingType: inspectionFindings.findingType,
			subject: inspectionFindings.subject,
			title: inspectionFindings.title,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(inspectionFindings.status, ["open", "reopened"]),
				toUnmergedFindingFilter(topicId),
			),
		)
		.orderBy(asc(inspectionFindings.impact), desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
		.limit(RANK_READ_LIMIT)
}

// Write the new positions and clear discarded ranks together. An empty list clears only previously ranked rows.
async function saveFindingRanks(topicId: string, rankedIds: string[]): Promise<void> {
	// PostgreSQL positions start at one. A missing id has a null position.
	const ids = sql.join(
		rankedIds.map((id) => sql`${id}`),
		sql`, `,
	)
	const severityRank = sql`array_position(array[${ids}]::text[], ${inspectionFindings.id})`
	await db
		.update(inspectionFindings)
		.set({ severityRank })
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				or(isNotNull(inspectionFindings.severityRank), inArray(inspectionFindings.id, rankedIds)),
			),
		)
}
