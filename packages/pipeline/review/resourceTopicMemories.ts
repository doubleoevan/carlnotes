import { EMBED_MODEL_NAME } from "@carlnotes/db/schema/scans"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { rankTopicMemories, readTopicMemories } from "../selectTopicMemories"
import { toTopicMemoryPromptText } from "../topicMemoryPrompt"
import type { RelevantResource, Resource } from "./filter"

// bound the number of similarity columns in one database result
const RESOURCE_BATCH_SIZE = 64
type ResourceTopicMemoriesOptions = {
	onPageTextClaim?: () => void
	topicId: string
	userId: string
	scanId: string
	resources: Resource[]
	relevantResources: RelevantResource[]
	stopSignal?: AbortSignal
}

/**
 * Keeps fresh gate vectors through deduplication and binds background to a Resource, never to batch position.
 */
export async function loadResourceTopicMemories({
	onPageTextClaim,
	topicId,
	userId,
	scanId,
	resources: resourcesToScore,
	relevantResources,
	stopSignal,
}: ResourceTopicMemoriesOptions): Promise<{
	topicMemoryPromptsByResourceId: Map<string, string>
	topicMemoryCount: number
	matchPageText?: (resourceId: string, pageText: string) => string | undefined
}> {
	const topicMemoryMatchersByResourceId = new Map<string, (pageText: string) => string>()
	const topicMemoryPromptsByResourceId = new Map<string, string>()
	const embeddingsByResourceId = new Map(
		relevantResources.map(({ resource: relevantResource, embedding: resourceEmbedding }) => [
			relevantResource.id,
			relevantResource.embedding && relevantResource.embeddingModel !== EMBED_MODEL_NAME ? null : resourceEmbedding,
		]),
	)
	let topicMemoryCount = 0
	let topicMemoryTemplate: string | undefined
	// share one evidence read across the batch and leave failed batches empty
	for (let batchStartIndex = 0; batchStartIndex < resourcesToScore.length; batchStartIndex += RESOURCE_BATCH_SIZE) {
		if (stopSignal?.aborted) {
			break
		}
		const resourceBatch = resourcesToScore.slice(batchStartIndex, batchStartIndex + RESOURCE_BATCH_SIZE)
		const resourceEmbeddings = resourceBatch.map(
			(batchResource) => embeddingsByResourceId.get(batchResource.id) ?? null,
		)
		// avoid loading the template for stopped, empty or failed batches
		const activeTopicMemories = await loadActiveTopicMemories({
			topicId,
			userId,
			scanId,
			embeddings: resourceEmbeddings,
		})
		if (!activeTopicMemories.length || stopSignal?.aborted) {
			continue
		}
		// reuse the same template across all batches
		topicMemoryTemplate ??= (await fetchPromptTemplate("scan-review-topic-memories")).template
		topicMemoryCount += await addResourceTopicMemoryPrompts({
			onPageTextClaim,
			resourceBatch,
			topicMemoryMatchersByResourceId,
			activeTopicMemories,
			topicMemoryTemplate,
			topicMemoryPromptsByResourceId,
			stopSignal,
		})
	}
	return {
		topicMemoryPromptsByResourceId,
		topicMemoryCount,
		...(topicMemoryMatchersByResourceId.size
			? {
					matchPageText: (resourceId: string, pageText: string) =>
						topicMemoryMatchersByResourceId.get(resourceId)?.(pageText),
				}
			: {}),
	}
}

type ResourcePromptBatch = {
	onPageTextClaim?: () => void
	topicMemoryMatchersByResourceId: Map<string, (pageText: string) => string>
	resourceBatch: Resource[]
	activeTopicMemories: ReturnType<typeof rankTopicMemories>
	topicMemoryTemplate: string
	topicMemoryPromptsByResourceId: Map<string, string>
	stopSignal?: AbortSignal
}

// count claims in the prepared prompts
async function addResourceTopicMemoryPrompts({
	onPageTextClaim,
	resourceBatch,
	topicMemoryMatchersByResourceId,
	activeTopicMemories,
	topicMemoryTemplate,
	topicMemoryPromptsByResourceId,
	stopSignal,
}: ResourcePromptBatch): Promise<number> {
	let topicMemoryCount = 0
	// use only public Resource text or its existing embedding, never a sender's private context
	for (const [resourceIndex, resourceToScore] of resourceBatch.entries()) {
		if (stopSignal?.aborted) {
			break
		}
		if (activeTopicMemories.length > 500) {
			await Bun.sleep(0)
		}
		// rank only this Resource's matches
		const resourceQuery = toResourceQuery(resourceToScore)
		const rankedTopicMemories = rankTopicMemories({
			topicMemoryGroups: activeTopicMemories,
			topicMemoryQuery: { query: resourceQuery },
			embeddingIndex: resourceIndex,
			isResourceQuery: true,
		})
		const topicMemoryPrompt = formatResourceTopicMemories({
			rankedTopicMemories,
			topicMemoryTemplate,
			onIncludedClaim: () => {
				topicMemoryCount++
			},
		})
		// skip empty backgrounds
		if (topicMemoryPrompt) {
			topicMemoryPromptsByResourceId.set(resourceToScore.id, topicMemoryPrompt)
		} else if (!resourceToScore.snippet?.trim()) {
			// only inspect public page text when the title and embedding found no match
			topicMemoryMatchersByResourceId.set(resourceToScore.id, (pageText) => {
				const matchingTopicMemories = rankTopicMemories({
					topicMemoryGroups: activeTopicMemories,
					topicMemoryQuery: { query: pageText.slice(0, 500) },
					embeddingIndex: resourceIndex,
					isResourceQuery: true,
				})
				return formatResourceTopicMemories({
					rankedTopicMemories: matchingTopicMemories,
					topicMemoryTemplate,
					onIncludedClaim: onPageTextClaim,
				})
			})
		}
	}
	return topicMemoryCount
}

// keep historical revisions out of both scoring tiers
async function loadActiveTopicMemories(
	topicMemoryRead: Parameters<typeof readTopicMemories>[0],
): Promise<ReturnType<typeof rankTopicMemories>> {
	const topicMemorySelection = await readTopicMemories(topicMemoryRead)
	return topicMemorySelection.status === "ready"
		? topicMemorySelection.topicMemoryGroups.filter((topicMemory) => topicMemory.status === "active")
		: []
}

function toResourceQuery(queryResource: Resource): string {
	return [queryResource.title, queryResource.snippet?.slice(0, 500)].filter(Boolean).join(" ")
}

type FormatResourceTopicMemoriesOptions = {
	rankedTopicMemories: ReturnType<typeof rankTopicMemories>
	topicMemoryTemplate: string
	onIncludedClaim?: () => void
}

// preserve feedback flags without passing private notes to either scoring tier
function formatResourceTopicMemories({
	rankedTopicMemories,
	topicMemoryTemplate,
	onIncludedClaim,
}: FormatResourceTopicMemoriesOptions): string {
	const topicMemoryPromptRows = rankedTopicMemories.map((topicMemory) => ({
		lastSeenAt: topicMemory.lastSeenAt,
		factDate: topicMemory.factDate,
		correction: null,
		text: topicMemory.isDisputed
			? `Disputed: ${topicMemory.text}`
			: topicMemory.isSaved
				? `Saved: ${topicMemory.text}`
				: topicMemory.text,
	}))

	return toTopicMemoryPromptText(topicMemoryPromptRows, { topicMemoryTemplate, onIncludedClaim })
}
