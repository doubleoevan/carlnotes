// the fixture tests' shared helpers: a fetch that refuses every request, a fixture's check with one changed text and a
// verified finding to score
import { expect, onTestFinished, spyOn } from "bun:test"
import type { InspectionFixEffort } from "@carlnotes/contracts/inspectionFindings"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { type InspectionFixture, loadNamedFixture } from "./inspectionFixtures"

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

/** The name of a fixture and the check of its candidates. */
export type CheckedFixture = {
	fixtureName: string
	checkCandidates: (inspectionFixture: InspectionFixture, changedFiles: Map<string, string>) => Promise<void>
}

/** One text of one file to change, and the error that the check throws for it. */
export type RefusedChange = { filePath: string; originalText: string; changedText: string; errorText: string }

/**
 * Expects that the check of a fixture throws an error for one changed text.
 */
export async function expectRefusedChange(
	{ fixtureName, checkCandidates }: CheckedFixture,
	{ filePath, originalText, changedText, errorText }: RefusedChange,
): Promise<void> {
	// require the text that the test changes
	refuseRequests()
	const inspectionFixture = await loadNamedFixture(fixtureName)
	const fileText = inspectionFixture.snapshotFiles.get(filePath) ?? ""
	expect(fileText).toContain(originalText)

	// run the check with that one file changed
	const changedFiles = new Map([[filePath, fileText.replace(originalText, changedText)]])
	await expect(checkCandidates(inspectionFixture, changedFiles)).rejects.toThrow(errorText)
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
