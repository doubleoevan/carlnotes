import type { DbTransaction } from "@carlnotes/db"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { and, eq } from "drizzle-orm"
import type { InspectionCheckpoint, InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { packLeadDecisions, unpackLeadDecisions } from "./leadDecisionFiles"

type SubjectPaths = Record<string, string[]>
type ScopePathIndex = number | string
type InspectionScopeIndex = { paths: string[]; scopes: Record<string, number[]> }
type CursorCoverage = {
	scopeKey: string
	readRanges?: [ScopePathIndex, number, number][]
	subjectReads?: Record<string, ScopePathIndex[]>
	coveredPaths?: ScopePathIndex[]
}
type StoredInspectionCursor = InspectionCheckpoint & { coverage?: CursorCoverage }
type ScopeDictionary = { index: InspectionScopeIndex; ids: Map<string, number>; key: string; storedFor?: string }
const scopeDictionaries = new WeakMap<SubjectPaths, ScopeDictionary>()

function indexScope(scopePathsBySubject: SubjectPaths): ScopeDictionary {
	const cachedDictionary = scopeDictionaries.get(scopePathsBySubject)
	if (cachedDictionary) {
		return cachedDictionary
	}
	// Preserve each subject's exact ordering, including leads that move a path ahead of its peers.
	const pathIds = new Map<string, number>()
	const offsetsBySubject: InspectionScopeIndex["scopes"] = {}
	for (const [inspectionSubject, subjectPaths] of Object.entries(scopePathsBySubject)) {
		// Reuse one offset wherever subjects share a path.
		offsetsBySubject[inspectionSubject] = subjectPaths.map((filePath) => {
			const scopePathId = pathIds.get(filePath) ?? pathIds.size
			pathIds.set(filePath, scopePathId)
			return scopePathId
		})
	}
	// Identify each immutable ordering across activity retries.
	const scopeIndex = { paths: [...pathIds.keys()], scopes: offsetsBySubject }
	const scopeKey = `scope:${new Bun.CryptoHasher("sha256").update(JSON.stringify(scopeIndex)).digest("hex")}`
	const scopeDictionary = { index: scopeIndex, ids: pathIds, key: scopeKey }
	scopeDictionaries.set(scopePathsBySubject, scopeDictionary)
	return scopeDictionary
}

/** Persist the immutable dictionary once and use offsets on subsequent turns. */
export function prepareInspectionCursor(
	checkpoint: InspectionCheckpoint,
	inspectionId: string,
	topicId: string,
	revision: number,
): {
	payload: StoredInspectionCursor
	saveScope: (transaction: DbTransaction) => Promise<void>
	committed: () => void
} {
	const packedFindingPass = packLeadDecisions(checkpoint.pass)
	const { scopePathsBySubject, readRanges, subjectReads, coveredPaths, ...findingPass } = packedFindingPass
	const scopeDictionary = scopePathsBySubject ? indexScope(scopePathsBySubject) : undefined
	const cursorPayload: StoredInspectionCursor = {
		...checkpoint,
		inspectionId,
		revision,
		pass: { ...packedFindingPass, findings: [] },
	}
	if (scopeDictionary) {
		const pathId = (filePath: string): ScopePathIndex => scopeDictionary.ids.get(filePath) ?? filePath
		cursorPayload.pass = { ...findingPass, findings: [] }
		cursorPayload.coverage = {
			scopeKey: scopeDictionary.key,
			readRanges: readRanges?.map(({ path: filePath, start: startLine, end: endLine }) => [
				pathId(filePath),
				startLine,
				endLine,
			]),
			subjectReads:
				subjectReads &&
				Object.fromEntries(
					Object.entries(subjectReads).map(([inspectionSubject, subjectPaths]) => [
						inspectionSubject,
						subjectPaths.map(pathId),
					]),
				),
			coveredPaths: coveredPaths?.map(pathId),
		}
	}
	return {
		payload: cursorPayload,
		async saveScope(transaction: DbTransaction): Promise<void> {
			if (!scopeDictionary || scopeDictionary.storedFor === inspectionId) {
				return
			}
			await transaction
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, revision, stepKey: scopeDictionary.key, payload: scopeDictionary.index })
				.onConflictDoNothing()
		},
		committed(): void {
			if (scopeDictionary) {
				scopeDictionary.storedFor = inspectionId
			}
		},
	}
}

export async function restoreInspectionCursor(
	transaction: DbTransaction,
	inspectionId: string,
	cursor: StoredInspectionCursor,
): Promise<InspectionCheckpoint> {
	const { coverage: cursorCoverage, ...checkpoint } = cursor
	checkpoint.pass = unpackLeadDecisions(checkpoint.pass)
	if (!cursorCoverage) {
		return checkpoint
	}
	// Read under the same transaction snapshot as the cursor.
	const [scopeRow] = await transaction
		.select({ payload: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, cursorCoverage.scopeKey)))
	const scopeIndex = scopeRow?.payload as InspectionScopeIndex | undefined
	if (!scopeIndex) {
		throw new Error("Missing Inspection scope")
	}
	// Accept literal paths carried over from an earlier selection.
	const pathFor = (scopePathId: ScopePathIndex): string => {
		if (typeof scopePathId === "string") {
			return scopePathId
		}
		// Reject invalid offsets before counting coverage.
		const filePath = scopeIndex.paths[scopePathId]
		if (filePath === undefined) {
			throw new Error("Missing Inspection path")
		}
		return filePath
	}
	// Restore exact paths and ranges for the next step.
	const pathsFor = (pathsBySubject: Record<string, ScopePathIndex[]>): SubjectPaths =>
		Object.fromEntries(
			Object.entries(pathsBySubject).map(([inspectionSubject, subjectPaths]) => [
				inspectionSubject,
				subjectPaths.map(pathFor),
			]),
		)
	const findingPass: InspectionFindingPassCheckpoint = checkpoint.pass
	findingPass.scopePathsBySubject = pathsFor(scopeIndex.scopes)
	findingPass.coveredPaths = cursorCoverage.coveredPaths?.map(pathFor)
	findingPass.subjectReads = cursorCoverage.subjectReads && pathsFor(cursorCoverage.subjectReads)
	// Retain original source coordinates.
	findingPass.readRanges = cursorCoverage.readRanges?.map(([scopePathId, startLine, endLine]) => ({
		path: pathFor(scopePathId),
		start: startLine,
		end: endLine,
	}))
	return checkpoint
}
