// a Security Topic's Fix Prompts: the export lists the test-first steps once with the ranked issues in file order, the
// GitHub issue says to track it privately, and neither read makes a model call
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { fixPromptExportResponse, fixPromptResponse } from "@carlnotes/contracts/fixPrompts"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import * as fixPromptModelRecommendations from "@carlnotes/db/fixPromptModelRecommendations"
import type { topics } from "@carlnotes/db/schema/topics"
import * as accessibleFindings from "../topic/accessibleFindings"
import { PRIVATE_TRACKING_LINE, UNTRUSTED_DATA_PARAGRAPH } from "./assembleFixPrompt"
import * as fixPromptFindingsRead from "./fixPromptFindingsRead"
import {
	FINDING,
	FIX_PROMPT_EXPORT_PATH,
	INSPECTION_TOPIC,
	requestFixPrompt,
	restoreFixPromptRoute,
	stubbedFixPromptRead,
	stubFixPromptRoute,
} from "./fixPromptRouteTestFixtures"

// a finding with a fix sketch, a member who may read Fix Prompts, and the model line
beforeEach(stubFixPromptRoute)

// put the pool and the spies back
afterEach(restoreFixPromptRoute)

// a Security Topic's ranked Access control issues, the first exposed, as the Fix Prompt read returns them
const SECURITY_FINDINGS: InspectionFinding[] = [
	{
		...FINDING,
		id: "finding-7",
		findingType: "insecureDirectObjectReference",
		title: "Any account's invoice by its id",
		filePath: "src/invoices.ts",
		symbolName: "getInvoice",
		mechanism: "getInvoice returns the invoice its id names, and no check ties it to the session's account.",
		fix: "Read the invoice by its id and the session's account.",
	},
	{
		...FINDING,
		id: "finding-3",
		findingType: "missingAuthorization",
		title: "The user export has no admin check",
		filePath: "src/users.ts",
		symbolName: "exportAllUsers",
		mechanism: "exportAllUsers returns every user, and no role check guards the route.",
		fix: "Require the admin role on the route.",
	},
]

// the Claude Code line Security's rows hold
const SECURITY_MODEL_LINE = { codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "high", note: null }

// a Security Topic, its Fix Prompt reads, its model line, and a spy on every outbound request
function stubSecurityTopic(): ReturnType<typeof spyOn> {
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue({
		...INSPECTION_TOPIC,
		visibility: "invite",
		inspectionKind: "security",
	} as typeof topics.$inferSelect)
	spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue(
		SECURITY_FINDINGS.map((securityFinding) => ({ finding: securityFinding, fixSketch: null, fixEffort: "medium" })),
	)
	spyOn(fixPromptModelRecommendations, "loadFixPromptModelLines").mockResolvedValue([SECURITY_MODEL_LINE])
	return spyOn(globalThis, "fetch")
}

test("Security Fix all exports one subject's ranked inspected issues once each by file, test first, with no model call", async () => {
	// a subject row's Fix all reads the ranked order of the latest read's open issues within the limit
	const fetchSpy = stubSecurityTopic()
	const fixPromptExportPath = `${FIX_PROMPT_EXPORT_PATH}&subject=accessControl&order=severity&isInspected=true`
	const [status, body] = await requestFixPrompt("member-1", fixPromptExportPath)
	expect(status).toBe(200)
	expect(fixPromptFindingsRead.readFixPromptFindings).toHaveBeenCalledWith({
		topicId: "topic-1",
		userId: "member-1",
		statuses: ["open", "reopened"],
		subject: "accessControl",
		order: "list",
		isInspected: true,
		limit: 500,
	})

	// each issue once in file order, under the test-first steps, with Security's Claude Code line
	const { issueCount: fixGroupCount, text, modelLines } = fixPromptExportResponse.parse(body)
	expect(fixGroupCount).toBe(2)
	expect(text.indexOf("## Issue 1: Any account")).toBeLessThan(text.indexOf("## Issue 2: The user export"))
	expect(text.match(/Write a test that shows the weakness/g)).toHaveLength(1)
	expect(modelLines).toEqual([SECURITY_MODEL_LINE])
	expect(fixPromptModelRecommendations.loadFixPromptModelLines).toHaveBeenCalledWith({
		inspectionKind: "security",
		caseName: "default",
		fixEffort: "medium",
	})

	// the export sent selects alone and no outbound request, so no model call, GitHub read, or charge
	expect(stubbedFixPromptRead.sentQueries.every(({ text: queryText }) => queryText.startsWith("select"))).toBe(true)
	expect(fetchSpy).not.toHaveBeenCalled()
})

test("a Security Fix Prompt's GitHub issue says to track it privately, and its read makes no model call", async () => {
	// the read of a Security finding with Security's Claude Code line
	const fetchSpy = stubSecurityTopic()
	stubbedFixPromptRead.finding = SECURITY_FINDINGS[0] ?? null
	const [status, body] = await requestFixPrompt("member-1")
	expect(status).toBe(200)
	const { formats, modelLines } = fixPromptResponse.parse(body)
	expect(modelLines).toEqual([SECURITY_MODEL_LINE])

	// the GitHub issue opens with the private tracking line, and the agent prompt gives the test-first steps
	const issueText = formats.find(({ format }) => format === "githubIssue")?.text ?? ""
	expect(issueText.startsWith(`${UNTRUSTED_DATA_PARAGRAPH}\n\n${PRIVATE_TRACKING_LINE}\n\n`)).toBe(true)
	const agentText = formats.find(({ format }) => format === "agentPrompt")?.text ?? ""
	expect(agentText).toContain("2. Write a test that shows the weakness")

	// the read sent selects alone and no outbound request
	expect(stubbedFixPromptRead.sentQueries.every(({ text }) => text.startsWith("select"))).toBe(true)
	expect(fetchSpy).not.toHaveBeenCalled()
})
