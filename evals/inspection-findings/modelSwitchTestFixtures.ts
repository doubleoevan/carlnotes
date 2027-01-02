// a scripted model for the offline reads of a Performance fixture. the model responds to each http request of a read,
// so a test runs the real aliases, prices and receipts without a paid call
import { spyOn } from "bun:test"
import * as proxy from "@carlnotes/models/litellmProxy"
import { FABLE_PRICES } from "@carlnotes/models/modelPriceTestFixtures"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { type InspectionFixture, loadNamedFixture } from "./inspectionFixtures"

// an issue that the fixture's change fixes. only the changed repository has the changed text
type ScriptedFix = { filePath: string; focusLine: number; changedText: string }
type ScriptedFixture = InspectionFixture & { scriptedFix?: ScriptedFix }
type PlantedFinding = InspectionFixture["labels"]["plantedFindings"][number]
type SentModelRequest = { model: string; messages: { content: unknown }[]; tools?: unknown[] }
type ContentBlock = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown }

// the model that the proxy runs behind each alias, by the alias's first words
const MODEL_ID_BY_ALIAS_PREFIX = {
	"health-inspection-standard": "claude-opus-5-6",
	"health-inspection-performance": "claude-fable-5-2",
	"health-inspection-openai-premium": "gpt-6.2-astra",
	"health-inspection-finding-titles": "claude-haiku-5-5",
}

/**
 * Stubs the model proxy for the reads of one fixture and returns the alias of each request in order. The model reports
 * each planted issue of the files that it reads. An issue that the caller names as fixed is gone after the change.
 */
export async function stubFixtureModel(fixtureName: string, scriptedFix?: ScriptedFix): Promise<string[]> {
	const scriptedFixture = { ...(await loadNamedFixture(fixtureName)), scriptedFix }
	const requestedAiModelAliases: string[] = []

	// give each alias its own price row, because the row names the model behind the alias
	const pricesByAlias = new Map<string, typeof FABLE_PRICES>()
	spyOn(proxy, "readLiteLLMModelPrices").mockImplementation(async (aiModelAlias) => {
		const modelPrices = pricesByAlias.get(aiModelAlias) ?? { ...FABLE_PRICES }
		pricesByAlias.set(aiModelAlias, modelPrices)
		return modelPrices
	})
	// find the alias of a price row again
	spyOn(proxy, "configuredModelId").mockImplementation((modelPrices) => {
		const aiModelAlias = [...pricesByAlias].find(([, aliasPrices]) => aliasPrices === modelPrices)?.[0]
		return aiModelAlias && toModelId(aiModelAlias)
	})

	// respond to each request with one complete turn
	spyOn(globalThis, "fetch").mockImplementation((async (_input: unknown, requestInit: RequestInit) => {
		const sentModelRequest: SentModelRequest = await new Response(requestInit.body).json()
		requestedAiModelAliases.push(sentModelRequest.model)
		const scriptedContent = toScriptedContent(sentModelRequest, scriptedFixture)
		return Response.json({
			id: crypto.randomUUID(),
			type: "message",
			role: "assistant",
			model: toModelId(sentModelRequest.model),
			stop_reason: scriptedContent[0]?.type === "tool_use" ? "tool_use" : "end_turn",
			content: scriptedContent,
			usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
		})
	}) as unknown as typeof fetch)
	return requestedAiModelAliases
}

function toModelId(aiModelAlias: string): string | undefined {
	return Object.entries(MODEL_ID_BY_ALIAS_PREFIX).find(([aliasPrefix]) => aiModelAlias.startsWith(aliasPrefix))?.[1]
}

// write the turn that each kind of request asks for, starting with the notes on a group of files
function toScriptedContent(sentModelRequest: SentModelRequest, scriptedFixture: ScriptedFixture): ContentBlock[] {
	const requestText = toFirstMessageText(sentModelRequest)
	const noteFilesJson = findJsonLine({ requestText, lineStart: '[{"id":' })
	if (noteFilesJson) {
		return [toTextBlock(toFileNotes(noteFilesJson, scriptedFixture))]
	}
	// judge the leads of a file
	const leadFileJson = findJsonLine({ requestText, lineStart: '{"leads":' })
	if (leadFileJson) {
		return [toTextBlock(toLeadVerdicts(leadFileJson, scriptedFixture))]
	}
	// go on with a session that reads files through tools
	if (sentModelRequest.tools) {
		return toFinderTurn(sentModelRequest, scriptedFixture)
	}
	if (requestText.includes("You map one repository's architecture")) {
		return [toTextBlock(EMPTY_ARCHITECTURE)]
	}

	// confirm the fix of a new finding, or check an earlier finding again
	if (JSON.stringify(sentModelRequest).includes("mechanismStatus")) {
		return [toTextBlock(toRecheckVerdict(requestText, scriptedFixture))]
	}
	return [toTextBlock({ confirmed: true, guidance: "Set the limit and test both sides." })]
}

function toFirstMessageText({ messages }: SentModelRequest): string {
	const firstMessageContent = messages[0]?.content
	return typeof firstMessageContent === "string"
		? firstMessageContent
		: ((firstMessageContent as { text?: string }[] | undefined) ?? []).map(({ text }) => text ?? "").join("\n")
}

function findJsonLine({ requestText, lineStart }: { requestText: string; lineStart: string }): string | undefined {
	return requestText.split("\n").find((requestLine) => requestLine.startsWith(lineStart))
}

function toTextBlock(scriptedReply: unknown): ContentBlock {
	return { type: "text", text: JSON.stringify(scriptedReply) }
}

function toToolBlock(toolName: string, toolInput: unknown): ContentBlock {
	return { type: "tool_use", id: `toolu_${crypto.randomUUID()}`, name: toolName, input: toolInput }
}

// describe each declaration of a file, with a lead for each planted issue of the file
function toFileNotes(noteFilesJson: string, { labels, snapshotFiles }: ScriptedFixture): unknown {
	const noteFiles = JSON.parse(noteFilesJson) as { id: number; declarations: number[]; source: string }[]
	return noteFiles.map(({ id, declarations, source }) => ({
		id,
		facts: declarations.map((declarationLine) => ({
			line: declarationLine,
			purpose: "Declares code",
			operations: [],
			flows: [],
			packages: [],
		})),
		// a note request names no path, so find the file by the text of the planted line
		leads: labels.plantedFindings
			.filter(({ filePath, focusLine = 1 }) =>
				source.includes(`${focusLine} ${snapshotFiles.get(filePath)?.split("\n")[focusLine - 1]}`),
			)
			.map(({ findingType, subject, focusLine }) => ({
				kind: "performance",
				findingType,
				subject,
				line: focusLine,
				reason: "The work has no limit",
				strength: "strong",
			})),
	}))
}

// report a lead that names a planted issue, and reject every other lead
function toLeadVerdicts(leadFileJson: string, { labels }: ScriptedFixture): unknown {
	const { leads, anchor } = JSON.parse(leadFileJson) as {
		leads: { id: number; line: number; findingType: string }[]
		anchor: { path: string }
	}
	return leads.map(({ id, line, findingType }) => {
		const reportedFinding = labels.plantedFindings.find(
			(plantedFinding) =>
				plantedFinding.filePath === anchor.path &&
				plantedFinding.focusLine === line &&
				plantedFinding.findingType === findingType,
		)
		return reportedFinding
			? { id, report: toInspectionFindingReport(reportedFinding) }
			: { id, reason: "The caller sets a limit", lines: [{ path: anchor.path, line }] }
	})
}

// read each file that the session names, report the planted issues of these files, and end the session
function toFinderTurn(sentModelRequest: SentModelRequest, { labels, scriptedFix }: ScriptedFixture): ContentBlock[] {
	const messageCount = sentModelRequest.messages.length
	const unreadFilePaths: string[] = JSON.parse(
		toFirstMessageText(sentModelRequest).match(/"unreadFiles":(\[.*?\])/)?.[1] ?? "[]",
	)
	if (messageCount === 1 && unreadFilePaths.length) {
		return unreadFilePaths.map((unreadFilePath) => toToolBlock("readFile", { path: unreadFilePath }))
	}

	// the third message holds the texts of the files. these texts show whether the fix is applied
	const isFixApplied = !!scriptedFix && JSON.stringify(sentModelRequest).includes(scriptedFix.changedText)
	const reportedFindings = labels.plantedFindings.filter(
		(plantedFinding) =>
			unreadFilePaths.includes(plantedFinding.filePath) &&
			!(isFixApplied && isFixedFinding(plantedFinding, scriptedFix)),
	)
	return messageCount === 3 && reportedFindings.length
		? reportedFindings.map((plantedFinding) =>
				toToolBlock("reportInspectionFinding", toInspectionFindingReport(plantedFinding)),
			)
		: [toTextBlock({ riskPlaces: [] })]
}

function isFixedFinding(plantedFinding: PlantedFinding, { filePath, focusLine }: ScriptedFix): boolean {
	return plantedFinding.filePath === filePath && plantedFinding.focusLine === focusLine
}

// cite the line of the fixed issue as the proof that the issue is gone
function toRecheckVerdict(requestText: string, { snapshotFiles, scriptedFix }: ScriptedFixture): unknown {
	const { filePath = "", focusLine = 1 } = scriptedFix ?? {}
	const isFindingFixed = !!filePath && requestText.includes(`\nfile: ${filePath}\n`)
	return {
		mechanismStatus: isFindingFixed ? "absent" : "present",
		contradiction: isFindingFixed
			? { filePath, line: focusLine, exactSourceLine: snapshotFiles.get(filePath)?.split("\n")[focusLine - 1] }
			: null,
		reason: isFindingFixed ? "The file no longer holds the reported call." : "The call still has no limit.",
		severity: "medium",
		isOnHotPath: false,
	}
}

function toInspectionFindingReport({
	filePath,
	symbolName,
	findingType,
	subject,
	fixEffort,
	focusLine,
}: PlantedFinding): unknown {
	return {
		filePath,
		symbolName,
		findingType,
		subject,
		fixEffort,
		focusLine,
		startLine: focusLine,
		endLine: focusLine,
		controlCheckExplanation: "The caller and the proxy set no limit.",
		mechanism: "The work has no limit.",
		fix: "Set a limit.",
		impact: "medium",
		severity: "medium",
		isOnHotPath: false,
	}
}
