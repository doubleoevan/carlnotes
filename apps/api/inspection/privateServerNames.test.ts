// a finding about a private package feed, as a reader who may read its code gets it: each format of the Fix Prompt, the
// export and the MCP tools show the feed's real address in every text, and none shows a placeholder or a credential
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { fixPromptExportResponse, fixPromptResponse } from "@carlnotes/contracts/fixPrompts"
import * as dbAuthorization from "@carlnotes/db/authorization"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as fixPromptModelRecommendations from "@carlnotes/db/fixPromptModelRecommendations"
import type { topics } from "@carlnotes/db/schema/topics"
import {
	PRIVATE_FEED,
	SERVER_PLACEHOLDER_PATTERN,
	stubFeedFindingRows,
} from "@carlnotes/pipeline/inspections/privateFeedTestFixtures"
import { callTool, INSPECTION_TOPIC } from "../mcp/inspectionToolTestFixtures"
import * as accessibleFindings from "../topic/accessibleFindings"
import { FIX_PROMPT_EXPORT_PATH, FIX_PROMPT_PATH, requestFixPrompt } from "./fixPromptRouteTestFixtures"

// return the finding and its repository from the connection pool, for a member who may read Fix Prompts
beforeEach(() => {
	stubFeedFindingRows((queryText) => (queryText.includes('from "topic_repositories"') ? [["acme", "shop"]] : []))
	spyOn(accessibleFindings, "loadViewableTopic").mockResolvedValue(INSPECTION_TOPIC as typeof topics.$inferSelect)
	spyOn(dbAuthorization, "isAllowed").mockResolvedValue(true)
	spyOn(fixPromptModelRecommendations, "loadFixPromptModelLines").mockResolvedValue([])
})

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("each format of a Fix Prompt shows the real address in the mechanism, the guidance and the sketch", async () => {
	const [responseStatus, responseBody] = await requestFixPrompt("member-1", FIX_PROMPT_PATH)
	expect(responseStatus).toBe(200)
	const { formats: fixPromptFormats } = fixPromptResponse.parse(responseBody)
	expect(fixPromptFormats).toHaveLength(2)

	// the agent prompt and the GitHub issue both hold the three texts
	for (const { text: fixPromptText } of fixPromptFormats) {
		expect(fixPromptText).toContain(`Each restore asks ${PRIVATE_FEED.realAddress} for every package.`)
		expect(fixPromptText).toContain(`Name ${PRIVATE_FEED.realAddress} in packageSourceMapping.`)
		expect(fixPromptText).toContain(`<add key="acme" value="${PRIVATE_FEED.realAddress}" />`)
		expect(fixPromptText).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
	}
})

test("the export shows the real address in each issue", async () => {
	const [responseStatus, responseBody] = await requestFixPrompt("member-1", FIX_PROMPT_EXPORT_PATH)
	expect(responseStatus).toBe(200)
	const { text: fixPromptExportText } = fixPromptExportResponse.parse(responseBody)
	expect(fixPromptExportText).toContain(`Pin ${PRIVATE_FEED.realAddress}`)
	expect(fixPromptExportText).toContain(`<add key="acme" value="${PRIVATE_FEED.realAddress}" />`)
	expect(fixPromptExportText).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
})

test("the MCP tools show the real address in a finding and in its Fix Prompt", async () => {
	const findingsResult = await callTool("read_inspection_findings", { topic_id: "topic-1" })
	const fixPromptResult = await callTool("read_fix_prompt", { inspection_finding_id: "finding-1" })

	// both results hold the feed's address as the package file writes it
	for (const toolResult of [findingsResult, fixPromptResult]) {
		expect(toolResult.isError).toBeFalsy()
		expect(JSON.stringify(toolResult)).toContain(PRIVATE_FEED.realAddress)
		expect(JSON.stringify(toolResult)).not.toMatch(SERVER_PLACEHOLDER_PATTERN)
	}
})
