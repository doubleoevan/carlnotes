// the tests of the sentence that explains a placeholder: a request that can hold a placeholder says it once, and any
// other request stays as it was
import { afterEach, beforeEach, expect, test } from "bun:test"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { z } from "zod"
import { type FindInspectionFindingsOptions, findInspectionFindings } from "./findInspectionFindings"
import {
	hasReadFile,
	restoreInspectionFindingModel,
	SNAPSHOT_FILES,
	sentRequests,
	stubInspectionFindingModel,
	toReadFileTurn,
} from "./findInspectionFindingsTestFixtures"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { NEXUS_PLACEHOLDER, PRIVATE_REPOSITORY, PUBLIC_REPOSITORY } from "./packageRepositoryTestFixtures"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"
import { readTestSource } from "./sourceReadTestFixtures"

// a placeholder of the private repository, and the sentence that explains it
const NEXUS_ADDRESS = `https://${NEXUS_PLACEHOLDER}`
const PLACEHOLDER_EXPLANATION = await loadPromptFragment("inspection-server-placeholders")

beforeEach(stubInspectionFindingModel)
afterEach(restoreInspectionFindingModel)

test("the sentence is loaded only for a text with a placeholder, and holds no placeholder that a model could copy", async () => {
	expect(await loadServerPlaceholderExplanation(["No placeholder.", NEXUS_ADDRESS])).toBe(PLACEHOLDER_EXPLANATION)
	expect(await loadServerPlaceholderExplanation(["No placeholder.", "https://[hidden]@pypi.org/simple"])).toBe("")
	expect(await loadServerPlaceholderExplanation([PLACEHOLDER_EXPLANATION])).toBe("")
})

test.each([
	["one legacy session", { readerVersion: 1 }],
	["subject sessions in turn", { readerVersion: 2 }],
	["one combined incremental session", { readerVersion: 2, readMode: "incremental" }],
	["concurrent subject sessions", { readerVersion: 2, readMode: "full", scopedReads: true }],
] as const)("each request of a read with %s explains the placeholders once", async (_, readOptions) => {
	// a private repository whose package file names its server
	const privateRequests = await sendFinderRequests("https://nexus.acme.example/kit.tgz", readOptions)
	expect(privateRequests.length).toBeGreaterThan(1)
	for (const privateRequest of privateRequests) {
		expect(privateRequest.split(JSON.stringify(PLACEHOLDER_EXPLANATION).slice(1, -1)).length - 1).toBe(1)
	}

	// a private repository with a public registry, and a public repository with the same private one
	const publicRequests = [
		...(await sendFinderRequests("https://registry.npmjs.org/kit/-/kit-1.0.0.tgz", readOptions)),
		...(await sendFinderRequests("https://nexus.acme.example/kit.tgz", {
			...readOptions,
			repository: PUBLIC_REPOSITORY,
		})),
	]
	expect(publicRequests.join()).not.toContain("private-server-")
})

test("a call with no tools explains the placeholders once beside its own system prompt", async () => {
	const systemPrompts: unknown[] = []
	stubInspectModel(async (modelRequest) => {
		systemPrompts.push(modelRequest.system)
		return toStubTextTurn('{"isIssueFixed": true}')
	})

	// a call with and without a system prompt, each with and without a placeholder
	for (const systemPrompt of [undefined, "Check one finding."]) {
		for (const userPrompt of [`Add ${NEXUS_ADDRESS} as a source.`, "Add nuget.org as a source."]) {
			const outputSchema = z.object({ isIssueFixed: z.boolean() })
			await sendSchemaLockedInspectionCall({
				inspectionKind: "quality",
				system: systemPrompt,
				prompt: userPrompt,
				outputSchema,
			})
		}
	}
	expect(systemPrompts).toEqual([
		PLACEHOLDER_EXPLANATION,
		undefined,
		`Check one finding.\n\n${PLACEHOLDER_EXPLANATION}`,
		"Check one finding.",
	])
})

// run the finding work over the orders file and a package file with one address, and return each finder request as text
async function sendFinderRequests(
	packageAddress: string,
	findingOptions: Partial<FindInspectionFindingsOptions>,
): Promise<string[]> {
	// read the orders file once in each session and then finish
	sentRequests.length = 0
	stubInspectModel(async (modelRequest) => {
		sentRequests.push(modelRequest)
		return modelRequest.tools && !hasReadFile(modelRequest) ? toReadFileTurn() : toStubTextTurn('{"riskPlaces": []}')
	})
	const snapshotFiles = new Map([
		...SNAPSHOT_FILES,
		["package.json", `{ "dependencies": { "kit": "${packageAddress}" } }`],
	])
	await findInspectionFindings({
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(snapshotFiles),
		treeEntries: Array.from(snapshotFiles, ([filePath, fileText]) => ({ path: filePath, size: fileText.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53_000,
		...findingOptions,
	})
	return sentRequests.filter((modelRequest) => modelRequest.tools).map((modelRequest) => JSON.stringify(modelRequest))
}
