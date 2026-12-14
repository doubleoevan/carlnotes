// the Fix Prompt model recommendations: one ordered list of model lines for an inspection kind, case, and fix effort,
// read through a one minute cache across replicas when a Fix Prompt is shown, and dropped by each admin save and delete
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { FixPromptModelLine } from "@carlnotes/contracts/fixPrompts"
import type { InspectionFixEffort } from "@carlnotes/contracts/inspectionFindings"
import { reportError } from "@carlnotes/server/monitoring"
import { asc } from "drizzle-orm"
import { db } from "./index"
import { cacheJson, deleteRedisKeys } from "./redis"
import { fixPromptModelRecommendations } from "./schema/fixPrompts"

// one stored line with the kind, case, fix effort, and position it belongs at
type StoredModelLine = FixPromptModelLine & {
	inspectionKind: string
	caseName: string
	fixEffort: InspectionFixEffort
	position: number
}

// the Redis key every replica reads the whole table through, and how long it is kept there
const FIX_PROMPT_MODEL_LINES_KEY = "fix-prompt-model-recommendations:v2"
const FIX_PROMPT_MODEL_LINES_TTL_MS = 60_000

// no line after a read that failed. it is its own array, never a fresh literal, so the cache can tell it apart from an
// empty table by identity and leave it unstored
const UNREAD_MODEL_LINES: StoredModelLine[] = []

// the kind, case, and fix effort whose lines are read
export type LoadFixPromptModelLinesOptions = {
	inspectionKind: InspectionKind
	caseName: string
	fixEffort: InspectionFixEffort
}

/**
 * Returns the model lines of an inspection kind, case, and fix effort in order of position, so the first is the
 * recommended line. The table is cached a minute across replicas, and a failed read returns no line.
 */
export async function loadFixPromptModelLines({
	inspectionKind,
	caseName,
	fixEffort,
}: LoadFixPromptModelLinesOptions): Promise<FixPromptModelLine[]> {
	// every stored line, cached as one list
	const storedLines = await cacheJson({
		key: FIX_PROMPT_MODEL_LINES_KEY,
		ttlMs: FIX_PROMPT_MODEL_LINES_TTL_MS,
		load: loadStoredModelLines,
		isStorable: (loadedLines) => loadedLines !== UNREAD_MODEL_LINES,
	})

	// the kind, case, and fix effort's lines, which the read already put in order of position
	const fixEffortLines = storedLines.filter(
		(line) => line.inspectionKind === inspectionKind && line.caseName === caseName && line.fixEffort === fixEffort,
	)
	return fixEffortLines.map(({ codingAgent, modelName, modelEffortName, note }) => ({
		codingAgent,
		modelName,
		modelEffortName,
		note,
	}))
}

/**
 * Drops the cached lines, so every replica reads the table again on its next read.
 */
export async function clearFixPromptModelLines(): Promise<void> {
	await deleteRedisKeys(FIX_PROMPT_MODEL_LINES_KEY)
}

// every stored line in order of kind, case, fix effort, and position, or none when the read fails
async function loadStoredModelLines(): Promise<StoredModelLine[]> {
	try {
		return await db
			.select({
				inspectionKind: fixPromptModelRecommendations.inspectionKind,
				caseName: fixPromptModelRecommendations.caseName,
				fixEffort: fixPromptModelRecommendations.fixEffort,
				position: fixPromptModelRecommendations.position,
				codingAgent: fixPromptModelRecommendations.codingAgent,
				modelName: fixPromptModelRecommendations.modelName,
				modelEffortName: fixPromptModelRecommendations.modelEffortName,
				note: fixPromptModelRecommendations.note,
			})
			.from(fixPromptModelRecommendations)
			.orderBy(
				asc(fixPromptModelRecommendations.inspectionKind),
				asc(fixPromptModelRecommendations.caseName),
				asc(fixPromptModelRecommendations.fixEffort),
				asc(fixPromptModelRecommendations.position),
			)
	} catch (error) {
		// show the tested sentence alone while the table cannot be read
		reportError(error, "database", { read: FIX_PROMPT_MODEL_LINES_KEY })
		return UNREAD_MODEL_LINES
	}
}
