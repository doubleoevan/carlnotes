// the price of a read that has the notes of its files. the quote counts the leads that the finding pass then asks
// again, also after a changed prompt made every earlier verdict useless
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as estimates from "@carlnotes/contracts/inspectionEstimates"
import * as savedNotes from "@carlnotes/db/inspectionFileNotes"
import * as proxy from "@carlnotes/models/litellmProxy"
import * as promptRegistry from "@carlnotes/models/prompts/fetch"
import * as monitoring from "@carlnotes/server/monitoring"
import { estimateFileNotes } from "./estimateFileNotes"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import type { PreviewRepository } from "./inspectionReadPreview"
import { type LeadRun, runLeadPass } from "./leadPassTestFixtures"
import * as storedFindings from "./recheckInspectionFindings"
import { readTestSource } from "./sourceReadTestFixtures"

// three files with a lead each. the next commit changes the last one
const SHOP_FILES = new Map([
	["src/mail.ts", 'import { Worker } from "bullmq"\nexport const mail = new Worker("mail", send)'],
	["src/orders.ts", "export const orders = ids.map((id) => db.query(id)) // suspect nPlusOneQuery"],
	["src/users.ts", "export const users = ids.map((id) => db.query(id)) // suspect nPlusOneQuery"],
])
const CHANGED_PATH = "src/users.ts"
const NEXT_FILES = new Map(SHOP_FILES).set(CHANGED_PATH, `${SHOP_FILES.get(CHANGED_PATH)}\n`)

afterEach(() => {
	mock.restore()
})

function runPass(files: Map<string, string>, earlierRun?: LeadRun): Promise<LeadRun> {
	return runLeadPass({
		inspectionKind: "performance",
		files,
		sourceRead: readTestSource(files),
		earlierRun,
		selectedPaths: earlierRun && [CHANGED_PATH],
	})
}

// return how many known leads the quotes of a small read and of a full one count, with the notes of the earlier run
async function countQuotedLeads({ fixturePair, prior }: LeadRun): Promise<number[]> {
	spyOn(proxy, "readLiteLLMModelPrices").mockResolvedValue({} as never)
	spyOn(savedNotes, "previewFileNotes").mockResolvedValue(fixturePair.notes)
	spyOn(savedNotes, "fileReadSamples").mockResolvedValue([])
	spyOn(storedFindings, "loadRecheckableInspectionFindings").mockResolvedValue([])
	const priceSpy = spyOn(estimates, "fileReadEstimate")

	// quote the read of the next commit
	const repository = {
		topicId: "topic-1",
		ownerId: "owner-1",
		repository: { githubRepositoryId: 42, visibility: "public" },
		inspectionKind: "performance",
		inspectionModel: "anthropicStandard",
	} as PreviewRepository
	const decision = { mode: "incremental", reasons: [], paths: [CHANGED_PATH] }
	const readPlan = { ...readTestSource(NEXT_FILES), decision, prior, inspectionPayer: "platform" }
	const estimate = await estimateFileNotes(repository, readPlan as unknown as InspectionReadPlan, NEXT_FILES)

	// read the counts that the two prices start from
	priceSpy.mockClear()
	estimate(false)
	estimate(true)
	return priceSpy.mock.calls.map(([estimateInput]) => estimateInput.knownLeads ?? 0)
}

// serve another text of one prompt, or none
function changePrompt(changedPromptName: string, toTemplate: (template: string) => string): void {
	const { fetchPromptTemplate } = promptRegistry
	spyOn(promptRegistry, "fetchPromptTemplate").mockImplementation(async (promptName) => {
		const prompt = await fetchPromptTemplate(promptName)
		return promptName === changedPromptName ? { ...prompt, template: toTemplate(prompt.template) } : prompt
	})
}

test("the quote counts the leads that the finding pass asks again, also after a changed verdict prompt", async () => {
	// know the notes of every file, the changed one included
	const firstRun = await runPass(SHOP_FILES)
	const secondRun = await runPass(NEXT_FILES, firstRun)
	expect(secondRun.pass.usage.dueLeads).toBe(1)
	const knownRun = { ...firstRun, fixturePair: secondRun.fixturePair }
	expect(await countQuotedLeads(knownRun)).toEqual([1, 3])

	// every verdict has another identity with other verdict rules
	changePrompt("inspection-performance-verdicts", (template) => `${template}\nJudge the limit first.`)
	expect(await countQuotedLeads(knownRun)).toEqual([3, 3])
	expect((await runPass(NEXT_FILES, knownRun)).pass.usage.dueLeads).toBe(3)
})

test("the quote counts every lead if the instructions of the judge can't be loaded", async () => {
	const firstRun = await runPass(SHOP_FILES)
	const { fixturePair } = await runPass(NEXT_FILES, firstRun)

	// fail only the quote
	const reportErrorName = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})
	changePrompt("analyze-inspection-leads", () => {
		throw Error("The registry is down")
	})
	expect(await countQuotedLeads({ ...firstRun, fixturePair })).toEqual([3, 3])
	expect(reportErrorName.mock.calls.map(([, , context]) => context)).toEqual([{ step: "loadLeadIdentity" }])
})
