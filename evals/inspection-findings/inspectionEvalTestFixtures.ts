// the fixture tests' shared helpers: a fetch that refuses every request and a verified finding to score
import { onTestFinished, spyOn } from "bun:test"
import type { InspectionFixEffort } from "@carlnotes/contracts/inspectionFindings"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"

/**
 * Replaces fetch with a function that throws an error until the test ends. A fixture load that sends a request fails.
 */
export function refuseRequests(): ReturnType<typeof spyOn> {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("the fixture load sent a request")
	}) as unknown as typeof fetch)
	onTestFinished(() => fetchSpy.mockRestore())
	return fetchSpy
}

/**
 * Lists the files whose text differs from their text in the predecessor of a changed read.
 */
export function listChangedPaths(snapshotFiles: Map<string, string>, predecessorFiles: Map<string, string>): string[] {
	return [...snapshotFiles.keys()].filter(
		(snapshotPath) => predecessorFiles.get(snapshotPath) !== snapshotFiles.get(snapshotPath),
	)
}

/**
 * Returns a verified finding of a file's symbol, with a fingerprint of its own and a small fix unless given others.
 */
export function toTestInspectionFinding(
	filePath: string,
	symbolName: string,
	fingerprint = `${filePath}:${symbolName}`,
	fixEffort: InspectionFixEffort = "small",
): VerifiedInspectionFinding {
	return {
		filePath,
		symbolName,
		fingerprint,
		findingType: "nPlusOneQuery",
		fixEffort,
		mechanism: "a query",
	} as VerifiedInspectionFinding
}
