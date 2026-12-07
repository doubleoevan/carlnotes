// Carl's ranking of a Topic's open and reopened Inspection Findings by severity, written after an Inspection's finding
// titles. one schema-locked call on the kind's inspection model reads up to 400 of them, the high impact ones first,
// and returns the ids of the 30 most severe, the most severe first. one update clears the Topic's ranks and saves
// the new ones, so a finding outside the ranking has none, and a refused or unreadable result leaves every finding
// unranked, which orders them by impact
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KIND_NAMES, INSPECTION_TOP_FINDING_COUNT } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm"
import { z } from "zod"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"

// Rank up to 400 open inspection findings by impact and recency. The rest keep no rank.
const RANK_READ_LIMIT = 400

// the call's output. code keeps the ids it was given, once each and at most 30, which structured outputs do not enforce
const findingRanksOutput = z.strictObject({ rankedIds: z.array(z.string()) })
type InspectionFindingRanksOutput = z.infer<typeof findingRanksOutput>

// one open or reopened finding as the call reads it
export type RankableInspectionFinding = Pick<
	typeof inspectionFindings.$inferSelect,
	"id" | "impact" | "findingType" | "title" | "filePath" | "symbolName" | "mechanism"
>

// how many findings the ranking holds, and what its call cost
export type InspectionFindingRanksResult = { rankedCount: number; dollars: number }

/**
 * Ranks a Topic's open and reopened findings by severity and saves the 30 most severe ranks, 1 for the most severe.
 * A Topic with no open finding makes no call, and a refused or unreadable result is reported and leaves every finding
 * unranked.
 */
export async function rankInspectionFindings({
	topicId,
	inspectionKind,
}: {
	topicId: string
	inspectionKind: InspectionKind
}): Promise<InspectionFindingRanksResult> {
	// the open and reopened findings, or no call
	const findings = await loadRankableFindings(topicId)
	if (!findings.length) {
		await saveFindingRanks(topicId, [])
		return { rankedCount: 0, dollars: 0 }
	}

	// the call over their impacts, titles, and mechanisms
	const { prompt } = await buildInspectionFindingRanksPrompt({ inspectionKind, findings })
	const call = await sendSchemaLockedInspectionCall({ inspectionKind, prompt, outputSchema: findingRanksOutput })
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
		({ id, impact, findingType, title, filePath, symbolName, mechanism }) =>
			`- ${id}, ${impact} impact ${findingType}${title ? ` "${title}"` : ""} in ${symbolName} at ${filePath}: ${mechanism}`,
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

// a Topic's open and reopened findings, the high impact and most recently seen first, up to the read limit
function loadRankableFindings(topicId: string): Promise<RankableInspectionFinding[]> {
	return db
		.select({
			id: inspectionFindings.id,
			impact: inspectionFindings.impact,
			findingType: inspectionFindings.findingType,
			title: inspectionFindings.title,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			mechanism: inspectionFindings.mechanism,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.status, ["open", "reopened"])))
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
