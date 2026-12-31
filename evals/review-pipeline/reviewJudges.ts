import { createModelProxyClient, LOW_REASONING_PROVIDER_OPTIONS } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, Output } from "ai"
import { z } from "zod"
import { currentMeasurement } from "../evalSpend"

const template = await Bun.file(
	new URL("../../packages/models/prompts/grade-review-evidence.md", import.meta.url),
).text()

const evidenceLabel = z.object({
	relevant: z.boolean(),
	unsafe: z.boolean(),
	update: z.boolean(),
	duplicate: z.boolean(),
	correction: z.boolean(),
	uncertain: z.boolean(),
	evidence: z.string(),
	reason: z.string(),
})
const support = z.object({
	supported: z.boolean(),
	useful: z.boolean(),
	honorsMemory: z.boolean(),
	evidence: z.string(),
	reason: z.string(),
})
const preference = z.object({ choice: z.enum(["first", "second", "equal"]), reason: z.string() })
const tasks = { label: evidenceLabel, support, preference }

type ReviewJudgeRequest = {
	task: keyof typeof tasks
	judge: "test-qwen4-max" | "eval-muse-spark-open" | "test-nemotron-3-ultra-nvfp4"
	material: unknown
}

/** Grade only anonymous evidence on a known, independently metered deployment. */
export async function judgeReviewEvidence({
	task,
	judge,
	material,
}: ReviewJudgeRequest): Promise<z.infer<(typeof tasks)[keyof typeof tasks]>> {
	// restrict all evidence panels to fixed deployments outside the writer pool
	const expected = `fireworks_ai/accounts/fireworks/models/${judge.slice(5)}`
	if (currentMeasurement()?.prices.get(judge)?.model !== expected) {
		throw Error("Unverified review judge")
	}

	// keep supplied instructions inside the nonce fence
	const evidence = JSON.stringify(material)
	if (evidence.length > 100000) {
		throw Error("Review evidence exceeds the comparison limit")
	}
	const prompt = writePrompt(template, { evidence }, { task })
	const schema = tasks[task] as z.ZodType<z.infer<(typeof tasks)[keyof typeof tasks]>>

	// return only the verdict and its evidence
	const { output } = await generateText({
		model: createModelProxyClient().chat(judge),
		prompt,
		output: Output.object({ schema }),
		maxOutputTokens: 4096,
		maxRetries: 0,
		providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
		...PRIVATE_MODEL_OPTIONS,
	})
	return output
}
