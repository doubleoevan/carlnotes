// the Fix Prompt route tests' fixtures: the finding as the page read returns it, its model line, a public inspection
// Topic, the read's and the export's paths, and the stubbed pool, finding reads, Topic, and gate each test starts from
import { mock, spyOn } from "bun:test"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import * as dbAuthorization from "@carlnotes/db/authorization"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as fixPromptModelRecommendations from "@carlnotes/db/fixPromptModelRecommendations"
import type { topics } from "@carlnotes/db/schema/topics"
import { toSignedInApp } from "../testSession"
import * as accessibleFindings from "../topic/accessibleFindings"
import * as fixPromptFindingsRead from "./fixPromptFindingsRead"
import { fixPromptRoute } from "./fixPromptRoute"
import * as inspectionFindingsRead from "./inspectionFindingsRead"

// the commit of the Inspection that last saw the finding, and its subject
export const LAST_SEEN_COMMIT_SHA = "1f9e8d7c6b5a"
export const LAST_SEEN_COMMIT_SUBJECT = "Load the cart once"

// the finding as the page read returns it
export const FINDING: InspectionFinding = {
	id: "finding-1",
	findingType: "nPlusOneQuery",
	filePath: "src/orders.ts",
	symbolName: "OrderService.listOrders",
	startLine: 40,
	endLine: 60,
	focusLine: 52,
	mechanism: "Each order on the page loads its customer with its own select.",
	fix: "Load every customer of the page in one select.",
	impact: "high",
	status: "open",
	issueDismissalReason: null,
	note: null,
	isNotInspected: false,
	isNew: false,
	lastSeenCommitSha: LAST_SEEN_COMMIT_SHA,
	lastSeenCommitSubject: LAST_SEEN_COMMIT_SUBJECT,
	lastSeenAt: "2026-12-01T00:00:00.000Z",
	permalink: "https://github.com/acme/shop/blob/1f9e8d7c6b5a/src/orders.ts#L40-L60",
	title: "One select per order",
}

// the model line the table holds
export const MODEL_LINE = { codingAgent: "Claude Code", modelName: "Fable 5.2", modelEffortName: "high", note: null }

// a public inspection Topic, which a user named outsider may not view
export const INSPECTION_TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	visibility: "public",
	inspectionKind: "performance",
}

// the path of the read, and of the export of the open and reopened issues
export const FIX_PROMPT_PATH = "/topics/topic-1/inspection-findings/finding-1/fix-prompt"
export const FIX_PROMPT_EXPORT_PATH = "/topics/topic-1/fix-prompt?statuses=open,reopened"

// the finding the read returns, null for none, and the queries the pool was sent
type StubbedFixPromptRead = { finding: InspectionFinding | null; sentQueries: SentQuery[] }

// the test's stubbed read, which stubFixPromptRoute fills before each test
export const stubbedFixPromptRead: StubbedFixPromptRead = { finding: null, sentQueries: [] }

/**
 * Stubs a finding with a fix sketch, a member who may read Fix Prompts, and the model line.
 */
export function stubFixPromptRoute(): void {
	// the finding, and a pool that returns its fix sketch
	stubbedFixPromptRead.finding = FINDING
	const fixSketchRow = [toStoredText("const customers = await loadCustomers(customerIds)"), "small", null, null]
	stubbedFixPromptRead.sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('select "fix_sketch"') ? [fixSketchRow] : [],
	)

	// the Topic, which an outsider may not view, and the gate, which only the member passes
	spyOn(accessibleFindings, "loadViewableTopic").mockImplementation(async (userId) =>
		userId === "outsider" ? null : (INSPECTION_TOPIC as typeof topics.$inferSelect),
	)
	spyOn(dbAuthorization, "isAllowed").mockImplementation(
		async (userId, capability) => userId === "member-1" && capability === "fixPrompt:read",
	)

	// the finding reads and the model lines
	spyOn(inspectionFindingsRead, "readInspectionFinding").mockImplementation(async () => stubbedFixPromptRead.finding)
	spyOn(fixPromptFindingsRead, "readFixPromptFindings").mockResolvedValue([
		{ finding: FINDING, fixSketch: "const customers = await loadCustomers(customerIds)", fixEffort: "small" },
		{
			finding: {
				...FINDING,
				id: "finding-2",
				title: "Every cart line priced alone",
				fix: "Batch cart pricing.",
				filePath: "src/cart.ts",
				symbolName: "CartService.priceLines",
			},
			fixSketch: null,
			fixEffort: "medium",
		},
	])
	spyOn(fixPromptModelRecommendations, "loadFixPromptModelLines").mockResolvedValue([MODEL_LINE])
}

/**
 * Puts the pool and the spies back.
 */
export function restoreFixPromptRoute(): void {
	restoreConnectionPool()
	mock.restore()
}

/**
 * Reads the Fix Prompt, or another path, as a user, and returns its status and body.
 */
export async function requestFixPrompt(userId: string, path = FIX_PROMPT_PATH): Promise<[number, unknown]> {
	const response = await toSignedInApp(fixPromptRoute, userId).request(path)
	return [response.status, await response.json()]
}
