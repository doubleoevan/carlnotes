import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import { LOW_REASONING_PROVIDER_OPTIONS } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { generateText, Output } from "ai"
import { z } from "zod"
import { pinnedGrader } from "../evalGraders"
import { privatePath } from "../evalPrivate"
import { currentMeasurement } from "../evalSpend"
import { SUPPORT_RUBRIC as scan } from "../scan-report/scanReportRubrics"
import { FAITHFUL_RUBRIC as post } from "../topic-post-summary/topicPostSummaryRubrics"
import { type Card, type ChatEvidence, chatSource, chooseCards, type Material, savePrivate } from "./labelCards"

type ChatInput = { question: string; chatContext?: ChatEvidence; teamChatContext?: ChatEvidence }
type ChatResult = {
	testIdx: number
	testCase: { vars: ChatInput }
	response?: { output?: string }
	gradingResult?: { componentResults?: { assertion?: { metric?: string }; pass?: boolean; reason?: string }[] }
}

// only synthetic promptfoo examples, never account conversations
function chatCandidates(kind: "team-chat" | "topic-chat"): Card[] {
	const cards: Card[] = []
	const files = readdirSync("logs")
		.filter((path) => /^\d+\.zip$/.test(path))
		.sort()
		.reverse()
	// read retained promptfoo evidence without a new writer call
	for (const file of files) {
		const source = Bun.spawnSync(["unzip", "-p", `logs/${file}`, `eval-${kind}.json`])
		if (!source.success) {
			continue
		}
		const { results } = JSON.parse(source.stdout.toString()) as { results: ChatResult[] }
		// keep only source-grounded cases
		for (const row of results) {
			const card = toReviewCard(row, kind)
			if (card) {
				cards.push(card)
			}
		}
	}
	// return the full sample pool before shuffling
	return cards
}
function toReviewCard(row: ChatResult, kind: "topic-chat" | "team-chat"): Card | undefined {
	// use only finding questions, with their matching support criterion
	if (!(kind === "team-chat" ? [0, 1, 3] : [0, 2, 5]).includes(row.testIdx)) {
		return undefined
	}
	const grade = row.gradingResult?.componentResults?.find(
		(c) => c.assertion?.metric === "credits the findings only with what they say",
	)
	// require a valid saved answer and a specific support judgment
	const answer = row.response?.output
	if (!answer || typeof grade?.pass !== "boolean" || !grade.reason || /error|invalid json/i.test(grade.reason)) {
		return undefined
	}
	// retain the original question and public finding evidence
	const { question, chatContext, teamChatContext } = row.testCase.vars
	const context = chatContext ?? teamChatContext
	if (!context?.findings.length || /general knowledge|from what i know|outside (these|the) findings/i.test(answer)) {
		return undefined
	}
	return { kind, id: randomUUID(), answer, source: chatSource(question, context), graderFoundSupport: grade.pass }
}

export async function prepareCards(): Promise<void> {
	// never replace an assigned sample or its judgments
	if (await Bun.file(privatePath("cards.json")).exists()) {
		throw Error("Cards already saved")
	}
	const file = Bun.file(privatePath("public.json"))
	const items: Material[] = (await file.exists()) ? await file.json() : []
	const pool = [...chatCandidates("topic-chat"), ...chatCandidates("team-chat")]
	// verify the private grader differs from both writers
	const meter = currentMeasurement()
	if (
		!meter?.prices.has("eval-kimi-k3") ||
		!meter.prices.has("cheap-model") ||
		meter.prices.get("eval-kimi-k3")?.model === meter.prices.get("cheap-model")?.model
	) {
		throw Error("Use the metered independent grader")
	}
	// keep public evidence out of ordinary eval logs
	for (const item of items) {
		// submit only the authorized evidence with the corresponding support criterion
		const criterion =
			item.kind === "scan-report" ? scan : post.slice(0, post.indexOf("Fail the output if it addresses"))
		try {
			const { output } = await generateText({
				model: pinnedGrader("eval-kimi-k3"),
				system: criterion,
				prompt: JSON.stringify({ source: item.source, answer: item.answer }),
				output: Output.object({ schema: z.object({ reason: z.string(), pass: z.boolean() }) }),
				providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
				...PRIVATE_MODEL_OPTIONS,
			})
			pool.push({ ...item, id: randomUUID(), graderFoundSupport: output.pass })
		} catch {
			console.warn("Skipped a card because the grader could not check the evidence")
		}
	}
	// persist the blind order only after all judgments are known
	const { chosen, missing } = chooseCards(pool)
	if (chosen.length) {
		savePrivate("cards.json", chosen)
	}
	console.log(
		"Saved",
		chosen.length,
		"answers the grader found lacked evidence",
		chosen.filter((c) => !c.graderFoundSupport).length,
		"shortfall",
		missing,
	)
}
