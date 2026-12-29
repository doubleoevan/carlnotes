import type { InspectionSourceRead } from "./inspectionSourceRead"
import {
	type InspectionFindingCandidate,
	MAX_SUBJECT_CANDIDATES,
	validateInspectionFindingCandidates,
} from "./inspectionStaticChecks"
import { routeHandlers } from "./mappedCalls"
import type { SecurityStaticChecksRequest } from "./securityStaticChecks"
import { countCandidates } from "./staticCheckCounts"
import { readStaticChecksInChildProcess } from "./staticChecksReaderProcess"

/**
 * Joins the Security child’s static checks to named handlers from the selected route map.
 */
export async function readSecurityInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
	{
		candidates: sourceCandidates,
		map,
	}: Pick<InspectionSourceRead, "candidates"> & Partial<Pick<InspectionSourceRead, "map">>,
): Promise<InspectionFindingCandidate<"security">[]> {
	const staticChecksStartedAtMs = performance.now()
	const inspectionFindingCandidates = await readStaticChecksInChildProcess<
		InspectionFindingCandidate<"security">[],
		SecurityStaticChecksRequest
	>({
		childScriptUrl: new URL("./securityReaderChild.ts", import.meta.url),
		request: { sourceCandidates },
		files: snapshotFiles,
		readerName: "Security",
	})
	// resolve selected registrations without assuming whether a route requires a permission
	addRouteCandidates(inspectionFindingCandidates, snapshotFiles, map)
	validateInspectionFindingCandidates(snapshotFiles, inspectionFindingCandidates)
	countCandidates(inspectionFindingCandidates.length, staticChecksStartedAtMs)
	return inspectionFindingCandidates
}

function addRouteCandidates(
	inspectionFindingCandidates: InspectionFindingCandidate<"security">[],
	snapshotFiles: Map<string, string>,
	map?: InspectionSourceRead["map"],
): void {
	// scan route bindings only until this subject is full
	let accessControlCandidateCount = inspectionFindingCandidates.filter(
		(inspectionFindingCandidate) => inspectionFindingCandidate.subject === "accessControl",
	).length
	for (const file of map?.files ?? []) {
		if (!file.routes.length) {
			continue
		}
		// resolve the binding only inside this selected source file
		const lines = snapshotFiles.get(file.path)?.split("\n")
		if (!lines) {
			continue
		}
		// keep each route's middleware context even when it shares a handler
		const findHandlerLine = routeHandlers(file)
		for (const route of file.routes) {
			if (accessControlCandidateCount >= MAX_SUBJECT_CANDIDATES) {
				return
			}
			// keep only a uniquely bound local function
			const handlerLine = findHandlerLine(lines[route - 1] ?? "")
			if (!handlerLine) {
				continue
			}
			inspectionFindingCandidates.push({
				path: file.path,
				line: handlerLine,
				subject: "accessControl",
				checkName: "routeHandler",
				checkObservation: `Route at line ${route}`,
			})
			accessControlCandidateCount++
		}
	}
}
