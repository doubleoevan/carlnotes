// Select only the writing tasks that earned a different route in paired comparisons.
import type { LanguageModel } from "ai"
import { GLM_STANDARD_RATES, generationCost, TOPIC_CHAT_RATES } from "./budget"
import { createModelProxyClient } from "./models"

// Use the same alias for tasks with the same deployment and settings.
const writers = {
	finding: "glm-5p4",
	personalContext: "glm-5p3-flash",
	personalScore: "minimax-m4",
	memoryReplacement: "minimax-m4",
	suggestedReply: "minimax-m4",
	imageNotes: "kimi-k3p1-pro",
	teamChat: "kimi-k3p1-pro",
	newTopicChat: "kimi-k3p1-pro",
	topicPostChat: "kimi-k3p1-pro",
	topicChat: "chat-model",
} as const
type WritingTask = keyof typeof writers

// Match the deployed Standard rates per million tokens.
const prices = {
	"glm-5p4": GLM_STANDARD_RATES,
	"glm-5p3-flash": { input: 0.15, cached: 0.03, output: 0.5 },
	"minimax-m4": { input: 0.8, cached: 0.05, output: 3.1 },
	"kimi-k3p1-pro": { input: 2, cached: 0.2, output: 10 },
	"chat-model": TOPIC_CHAT_RATES,
}

/** Identify the route whose scores can resume after an interrupted review. */
export function personalScoreModelName(): string {
	return writers.personalScore
}

/** Keep the caller's billing key on each task. */
export function writingModel(task: WritingTask, litellmApiKey?: string): LanguageModel {
	return createModelProxyClient(litellmApiKey).chat(writers[task])
}

/** Price a writer's reported usage or its bounded reservation. */
export function writingCost(task: WritingTask, usage: Parameters<typeof generationCost>[0]): number {
	return generationCost(usage, prices[writers[task]])
}
