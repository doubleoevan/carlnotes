// the six Health Code Inspection tools, registered after every other tool: create_inspection,
// read_inspection_findings, read_inspection_report_card, read_fix_prompt, mark_inspection_finding_fixed, and
// dismiss_inspection_finding. each
// calls the function its web route calls, which asks the gate on every call, and fences what a repository or a model
// wrote. the creation tool can also convert a free Topic after confirmation
import { inspectionKinds, isInspectionEnabled } from "@carlnotes/contracts/enums"
import { fixPromptFormats } from "@carlnotes/contracts/fixPrompts"
import {
	INSPECTION_FINDINGS_PAGE_SIZE,
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionFinding,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	type InspectionSubject,
	inspectionDismissalReasons,
	inspectionFindingStatuses,
	inspectionSubjects,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { CONTROL_CHARACTER_PATTERN } from "@carlnotes/contracts/socialText"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import type { CallToolResult } from "@modelcontextprotocol/server"
import { eq } from "drizzle-orm"
import { z } from "zod"
import { readInspectionFindings } from "../inspection/inspectionFindingsRead"
import { type InspectionFindingAction, updateInspectionFinding } from "../inspection/inspectionFindingUpdates"
import { callCreateInspection } from "./createInspectionResults"
import { callReadFixPrompt, MISSING_INSPECTION_FINDING_TEXT } from "./fixPromptResults"
import { registerReadInspectionReportCardTool } from "./inspectionReportCardTool"
import {
	BOUND_SERVER_TEXT,
	CONNECT_ACCOUNT_TEXT,
	loadVisibleTopic,
	MCP_PAGE_MAX_CHARS,
	type McpPage,
	packPage,
	REPOSITORY_TEXT_NOTICE,
	toToolTopicId,
} from "./results"
import {
	type RegisterToolsOptions,
	toJsonResult,
	toPageResult,
	topicIdArgument,
	toStatusResult,
	toTextResult,
} from "./toolShapes"

// an Inspection Finding's id, which read_inspection_findings returns
const inspectionFindingIdArgument = z
	.string()
	.max(200)
	.refine((id) => !CONTROL_CHARACTER_PATTERN.test(id), "Inspection finding ids cannot contain control characters")
	.describe("The finding's inspectionFindingId, which read_inspection_findings returns.")

// an Inspection Finding as a read_inspection_findings item holds it: every field the findings read returns, which
// leaves out the fix sketch, with what a repository or a model wrote fenced. never an McpFinding, which is a Scan
// Finding's
type McpInspectionFinding = Omit<InspectionFinding, "id" | "rating"> & { inspectionFindingId: string }

// a read_inspection_findings page: the findings, the next cursor, and the latest compared Inspection's counts
type McpInspectionFindingsPage = McpPage<McpInspectionFinding> & {
	counts: InspectionFindingsResponse["counts"]
	notice: string
}

// what a finding status tool's result says after the update, and what it says if the status refuses it
type InspectionFindingStatusTexts = {
	updatedText: string
	toRefusedText: (findingStatus: InspectionFindingStatus) => string
}

// the line every finding status tool's result ends with
const RESTORE_LINE = "It can be restored on the topic page."

/**
 * Registers the six inspection tools, last of every tool.
 */
export function registerInspectionTools(registerToolsOptions: RegisterToolsOptions): void {
	registerCreateInspectionTool(registerToolsOptions)
	registerReadInspectionFindingsTool(registerToolsOptions)
	registerReadInspectionReportCardTool(registerToolsOptions)
	registerReadFixPromptTool(registerToolsOptions)
	registerInspectionFindingStatusTools(registerToolsOptions)
}

// create_inspection, which takes no topic and acts alike on the bound route
function registerCreateInspectionTool({ mcpServer, toolCaller }: RegisterToolsOptions): void {
	// Keep the advertised inputs in sync with the available inspection kinds.
	const isQualityEnabled = isInspectionEnabled("quality")
	const overview = isQualityEnabled
		? "Preview a public GitHub repository for a CarlNotes Health Code Inspection. After confirmation, create a private inspection topic or switch the existing free topic to paid inspections. The account can use one free monthly Quality inspection for a public repo."
		: "Preview a public GitHub repository for a CarlNotes Health Code Inspection. After confirmation, create a private inspection topic."
	mcpServer.registerTool(
		"create_inspection",
		{
			title: "Create an inspection",
			description: `${overview} The first call creates and spends nothing. It returns the repository's modules with their sizes, what is picked against the ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)} inspection size limit, an estimate in cents, and a confirmation. Show the estimate to the user and wait for them to confirm, then repeat the same fields with that confirmation, which starts the inspection. Paid inspections use the monthly budget. A repository over the limit needs module_paths whose total fits. Use it when the user asks Carl or CarlNotes to inspect a repository, with phrases like inspect my repo or check my repo's performance.`,
			inputSchema: {
				repository_url: z.string().max(2000).describe("The repository's url, as https://github.com/owner/name."),
				...(isQualityEnabled
					? {
							uses_free_public_inspection_allowance: z
								.boolean()
								.optional()
								.describe("Use the free monthly Quality inspection for a public repo. Defaults to true for Quality."),
						}
					: {}),
				inspection_kind: z
					.enum(inspectionKinds.filter((inspectionKind) => isInspectionEnabled(inspectionKind)))
					.describe("What to inspect the repository for."),
				module_paths: z
					.array(z.string().max(500))
					.max(200)
					.optional()
					.describe("The repository's module paths to inspect, from the preview. Leave out for all of it."),
				confirmation: z
					.string()
					.max(200)
					.optional()
					.describe("The confirmation of the preview the user agreed to. Leave out to preview."),
			},
			annotations: {
				title: "Create an inspection",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: true,
			},
		},
		async ({ repository_url, inspection_kind, module_paths, confirmation, uses_free_public_inspection_allowance }) => {
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT)
			}
			// A free request must never fall through to a paid Performance preview.
			if (uses_free_public_inspection_allowance === true && inspection_kind !== "quality") {
				return toTextResult("uses_free_public_inspection_allowance applies only to Quality inspections.", true)
			}
			return callCreateInspection({
				userId: toolCaller.userId,
				plan: toolCaller.plan,
				clientId: toolCaller.clientId,
				repositoryUrl: repository_url.trim(),
				inspectionKind: inspection_kind,
				usesFreePublicInspectionAllowance:
					isQualityEnabled && typeof uses_free_public_inspection_allowance === "boolean"
						? uses_free_public_inspection_allowance
						: undefined,
				modulePaths: module_paths,
				confirmation,
			})
		},
	)
}

// read_inspection_findings, which any caller who may read the Topic calls
function registerReadInspectionFindingsTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_inspection_findings",
		{
			title: "Read inspection findings",
			description: `Read the findings of a CarlNotes Health Code Inspection topic, with the most severe open issues first by default. Use recent for the issues most recently seen first and subject to filter the results. Each finding includes its inspectionFindingId, title, file, symbol, lines, mechanism, fix, impact, status, dismissal reason, note, and GitHub permalink, with the latest inspection's counts of new, fixed, still open, and reopened. A page holds up to ${INSPECTION_FINDINGS_PAGE_SIZE} whole findings. Pass its nextCursor for the next. statuses narrows the page. Use it when the user asks Carl or CarlNotes what did the inspection find, or what Carl found in their repository.`,
			inputSchema: {
				topic_id: topicIdArgument,
				subject: z.enum(inspectionSubjects).optional(),
				sort: z.enum(["rank", "recent"]).optional(),
				statuses: z
					.array(z.enum(inspectionFindingStatuses))
					.max(inspectionFindingStatuses.length)
					.optional()
					.describe("The finding statuses to read. Leave out for every status."),
				cursor: z.string().max(2000).optional().describe("The nextCursor of the previous page."),
			},
			annotations: { title: "Read inspection findings", readOnlyHint: true },
		},
		async ({ topic_id, statuses, cursor, subject, sort }) => {
			// the bound Topic or the argument
			const toolTopicId = toToolTopicId(routeTopicId, topic_id ?? null)
			if ("rejection" in toolTopicId) {
				return toTextResult(toolTopicId.rejection, true)
			}

			// a Topic the caller may not read reads as missing, and a Topic with no inspection lists nothing
			const topic = await loadVisibleTopic(toolCaller, toolTopicId.topicId)
			if (!topic) {
				return toPageResult(null)
			}
			if (!topic.inspectionKind) {
				const emptyPage = { items: [], nextCursor: null, counts: null }
				return toStatusResult("That topic has no inspection, so it has no inspection findings.", emptyPage)
			}

			// one page, or a cursor that does not parse
			const findingsPage = await readInspectionFindingsPage({ topicId: topic.id, statuses, cursor, subject, sort })
			if (!findingsPage) {
				return toTextResult("That cursor is not one read_inspection_findings returned.", true)
			}
			return toJsonResult(findingsPage)
		},
	)
}

// read_fix_prompt, which asks the gate on every call
function registerReadFixPromptTool({ mcpServer, toolCaller, routeTopicId }: RegisterToolsOptions): void {
	mcpServer.registerTool(
		"read_fix_prompt",
		{
			title: "Read a fix prompt",
			description: `Return a fix prompt for a CarlNotes Health Code Inspection finding: a prompt for the user's own coding agent that checks the finding still holds, then fixes it, with Carl's tested models. It is built from the finding at once and costs nothing. format picks agentPrompt or githubIssue. Use it when the user asks Carl or CarlNotes for a fix prompt or to fix this finding.`,
			inputSchema: {
				inspection_finding_id: inspectionFindingIdArgument,
				format: z.enum(fixPromptFormats).optional().describe("The fix prompt's format. Leave out for agentPrompt."),
			},
			annotations: {
				title: "Read a fix prompt",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ inspection_finding_id, format }) => {
			// a visitor reads no Fix Prompt
			if (toolCaller.kind !== "user") {
				return toTextResult(CONNECT_ACCOUNT_TEXT)
			}

			// the finding's Topic, which a bound server keeps to its own
			const findingTopic = await loadInspectionFindingTopicId(routeTopicId, inspection_finding_id)
			if ("rejection" in findingTopic) {
				return findingTopic.rejection
			}
			const readOptions = {
				userId: toolCaller.userId,
				topicId: findingTopic.topicId,
				inspectionFindingId: inspection_finding_id,
			}
			return callReadFixPrompt({ readOptions, format: format ?? "agentPrompt" })
		},
	)
}

// mark_inspection_finding_fixed and dismiss_inspection_finding, which a member who passes inspectionFinding:update
// calls. neither is irreversible, because a member restores either on the topic page
function registerInspectionFindingStatusTools(registerToolsOptions: RegisterToolsOptions): void {
	const { mcpServer } = registerToolsOptions
	const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
	mcpServer.registerTool(
		"mark_inspection_finding_fixed",
		{
			title: "Mark a finding fixed",
			description: `Mark a CarlNotes Health Code Inspection finding fixed. It stays fixed unverified until Carl's next inspection confirms it or reopens it. ${RESTORE_LINE} Use it when the user tells Carl or CarlNotes to mark this fixed, or that they fixed a finding.`,
			inputSchema: { inspection_finding_id: inspectionFindingIdArgument },
			annotations: { title: "Mark a finding fixed", ...annotations },
		},
		async ({ inspection_finding_id }) =>
			updateInspectionFindingStatus(
				registerToolsOptions,
				inspection_finding_id,
				{ kind: "markFixed" },
				MARK_FIXED_TEXTS,
			),
	)
	mcpServer.registerTool(
		"dismiss_inspection_finding",
		{
			title: "Dismiss a finding",
			description: `Dismiss a CarlNotes Health Code Inspection finding with a dismissal reason, wontFix or falsePositive, so Carl's list shows it as dismissed. ${RESTORE_LINE} Use it when the user tells Carl or CarlNotes a finding is won't fix, or that it is a false positive.`,
			inputSchema: {
				inspection_finding_id: inspectionFindingIdArgument,
				dismissal_reason: z.enum(inspectionDismissalReasons).describe("Why the finding is dismissed."),
			},
			annotations: { title: "Dismiss a finding", ...annotations },
		},
		async ({ inspection_finding_id, dismissal_reason }) => {
			const action = { kind: "dismiss", issueDismissalReason: dismissal_reason } as const
			return updateInspectionFindingStatus(registerToolsOptions, inspection_finding_id, action, DISMISS_TEXTS)
		},
	)
}

// what mark_inspection_finding_fixed says
const MARK_FIXED_TEXTS: InspectionFindingStatusTexts = {
	updatedText: "The finding is fixed unverified. Carl's next inspection confirms it or reopens it.",
	toRefusedText: (findingStatus) => `The finding is ${findingStatus}, so it cannot be marked fixed.`,
}

// what dismiss_inspection_finding says
const DISMISS_TEXTS: InspectionFindingStatusTexts = {
	updatedText: "The finding is dismissed.",
	toRefusedText: () => "A fixed finding cannot be dismissed.",
}

// a finding status tool's call: the finding's Topic, the update through the web's function and its gate, and the line
// that names what changed or why nothing did
async function updateInspectionFindingStatus(
	{ toolCaller, routeTopicId }: RegisterToolsOptions,
	inspectionFindingId: string,
	action: InspectionFindingAction,
	{ updatedText, toRefusedText }: InspectionFindingStatusTexts,
): Promise<CallToolResult> {
	// a visitor updates nothing, and a bound server keeps to its own Topic's findings
	if (toolCaller.kind !== "user") {
		return toTextResult(CONNECT_ACCOUNT_TEXT)
	}
	const findingTopic = await loadInspectionFindingTopicId(routeTopicId, inspectionFindingId)
	if ("rejection" in findingTopic) {
		return findingTopic.rejection
	}

	// the update, which asks inspectionFinding:update on every call
	const { userId } = toolCaller
	const updateResult = await updateInspectionFinding({
		userId,
		topicId: findingTopic.topicId,
		findingId: inspectionFindingId,
		action,
	})
	switch (updateResult.status) {
		// a Topic the caller may not read, and a gate the caller fails
		case "notFound":
			return toTextResult(MISSING_INSPECTION_FINDING_TEXT, true)
		case "forbidden":
			return toTextResult(
				"Only this topic's owner and the members of its team may update its inspection findings.",
				true,
			)
		// a status that refuses the action
		case "refused": {
			const refusedText = `${toRefusedText(updateResult.findingStatus)} Nothing changed.`
			const refusedFields = { status: "refused", findingStatus: updateResult.findingStatus }
			return { ...toStatusResult(refusedText, refusedFields), isError: true }
		}
		// the finding as it now is
		case "updated": {
			const finding = toMcpInspectionFinding(updateResult.finding, toUntrustedFence())
			const text = `${updatedText} ${RESTORE_LINE}\n${JSON.stringify(finding)}\n${REPOSITORY_TEXT_NOTICE}`
			return toStatusResult(text, { status: "updated", finding, notice: REPOSITORY_TEXT_NOTICE })
		}
	}
}

// the Topic of an Inspection Finding, or the result that rejects the call: no such finding, or a finding of another
// Topic on a bound server. the function the tool calls then checks that the caller may read the Topic
async function loadInspectionFindingTopicId(
	routeTopicId: string | null,
	inspectionFindingId: string,
): Promise<{ topicId: string } | { rejection: CallToolResult }> {
	// the finding's Topic, or no such finding
	const [findingRow] = await db
		.select({ topicId: inspectionFindings.topicId })
		.from(inspectionFindings)
		.where(eq(inspectionFindings.id, inspectionFindingId))
	if (!findingRow) {
		return { rejection: toTextResult(MISSING_INSPECTION_FINDING_TEXT, true) }
	}

	// a finding of another Topic on a bound server
	if (routeTopicId && findingRow.topicId !== routeTopicId) {
		return { rejection: toTextResult(BOUND_SERVER_TEXT, true) }
	}
	return { topicId: findingRow.topicId }
}

// one page of the findings read as the whole findings that fit the result's size limit, up to the read's 50, with the
// read's own cursor after the last one returned, or null for a cursor that does not parse
async function readInspectionFindingsPage(findingsRequest: {
	topicId: string
	subject?: InspectionSubject
	sort?: "rank" | "recent"
	statuses: InspectionFindingStatus[] | undefined
	cursor: string | undefined
}): Promise<McpInspectionFindingsPage | null> {
	// the read's page, or a cursor that does not parse. an item holds no thumbs, so the read joins no reader
	const findingsResponse = await readInspectionFindings({ ...findingsRequest, userId: null })
	if (!findingsResponse) {
		return null
	}

	// how many of its whole findings fit, and a page that all fit as it is
	const toFencedText = toUntrustedFence()
	const items = findingsResponse.findings.map((finding) => toMcpInspectionFinding(finding, toFencedText))
	const { items: fittingItems } = packPage(items, 0, MCP_PAGE_MAX_CHARS, INSPECTION_FINDINGS_PAGE_SIZE, 1)
	if (fittingItems.length === items.length) {
		const { nextCursor, counts } = findingsResponse
		return { items, nextCursor, counts, notice: REPOSITORY_TEXT_NOTICE }
	}

	// fewer fit, so the read runs again at that size, whose cursor starts after the last finding returned
	const fittingResponse = await readInspectionFindings({
		...findingsRequest,
		userId: null,
		pageSize: fittingItems.length,
	})
	if (!fittingResponse) {
		return null
	}
	return {
		items: fittingResponse.findings.map((finding) => toMcpInspectionFinding(finding, toFencedText)),
		nextCursor: fittingResponse.nextCursor,
		counts: fittingResponse.counts,
		notice: REPOSITORY_TEXT_NOTICE,
	}
}

// a finding as an item holds it, with its id as the other inspection tools take it, without the reader's thumbs, and
// with the title, file path, symbol name, mechanism, fix, and note fenced
function toMcpInspectionFinding(
	{ id, title, filePath, symbolName, mechanism, fix, note, rating: _rating, ...finding }: InspectionFinding,
	toFencedText: (text: string) => string,
): McpInspectionFinding {
	return {
		inspectionFindingId: id,
		...finding,
		title: title ? toFencedText(title) : null,
		filePath: toFencedText(filePath),
		symbolName: toFencedText(symbolName),
		mechanism: toFencedText(mechanism),
		fix: toFencedText(fix),
		note: note === null ? null : toFencedText(note),
	}
}
