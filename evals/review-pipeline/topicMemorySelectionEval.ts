import { db } from "@carlnotes/db"
import { readRequestCounts, runWithQueryCount } from "@carlnotes/db/queryTracing"
import { EMBED_DIMENSIONS, EMBED_MODEL_NAME, findings, resources } from "@carlnotes/db/schema/scans"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories } from "@carlnotes/db/schema/topicMemories"
import type { Resource } from "@carlnotes/pipeline/review/filter"
import { loadResourceTopicMemories } from "@carlnotes/pipeline/review/resourceTopicMemories"
import { insertBrew as insertFixtureScan, withTopic } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { eq, sql } from "drizzle-orm"
import { requireDisposableDatabase } from "../evalPrivate"

/**
 * Builds the same independent vector directions for every fixture size.
 */
export function topicMemoryVector(embeddingIndex: number): number[] {
	const fixtureEmbedding = Array<number>(EMBED_DIMENSIONS).fill(0)
	fixtureEmbedding[embeddingIndex] = 1
	return fixtureEmbedding
}

/**
 * Measures the production read and rank on isolated synthetic evidence, without model traffic.
 */
export async function measureTopicMemorySelection(): Promise<void> {
	requireDisposableDatabase()
	await withTopic(async ({ topicId, ownerId }) => {
		const { scanId } = await insertFixtureScan(topicId, 1)
		// clean up directly inserted Resources even if measurement fails
		try {
			// give each claim a unique identity and an independently visible quotation
			let insertedTopicMemoryCount = 0
			for (const topicMemoryCount of [100, 1000, 10000]) {
				while (insertedTopicMemoryCount < topicMemoryCount) {
					const insertBatchSize = Math.min(topicMemoryCount - insertedTopicMemoryCount, 200)
					const fixtureResourceIndexes = Array.from(
						{ length: insertBatchSize },
						(_unusedResource, fixtureResourceIndex) => insertedTopicMemoryCount + fixtureResourceIndex,
					)
					const fixtureResources = fixtureResourceIndexes.map((fixtureResourceIndex) => ({
						id: crypto.randomUUID(),
						kind: "read" as const,
						url: `https://example.test/${topicId}/${fixtureResourceIndex}`,
						title: `Project ${fixtureResourceIndex} launched a new runtime.`,
					}))
					await db.insert(resources).values(fixtureResources)
					// attach the evidence to this Scan alone
					const fixtureFindings = fixtureResources.map((fixtureResource) => ({
						id: crypto.randomUUID(),
						resourceId: fixtureResource.id,
						scanId,
						topicId,
						relevanceScore: 0.8,
					}))
					await db.insert(findings).values(fixtureFindings)
					await db.insert(topicMemories).values(
						fixtureResourceIndexes.map((fixtureResourceIndex, resourceBatchIndex) => ({
							topicId,
							firstScanId: scanId,
							lastSeenScanId: scanId,
							kind: "fact" as const,
							isAtomic: true,
							importance: fixtureResourceIndex < EMBED_DIMENSIONS ? 0.9 : 0.8,
							subject: `Project ${fixtureResourceIndex}`,
							claimType: "launch" as const,
							value: "runtime",
							text: fixtureResources[resourceBatchIndex]?.title ?? "",
							findingIds: [fixtureFindings[resourceBatchIndex]?.id ?? ""],
							embedding: topicMemoryVector(fixtureResourceIndex % EMBED_DIMENSIONS),
							embeddingModel: TOPIC_MEMORY_EMBEDDING_MODEL,
						})),
					)
					insertedTopicMemoryCount += insertBatchSize
				}
				// compare one Resource with a mixed batch and the default full Scan budget
				for (const resourceCount of [1, 8, 30]) {
					const resourceBatch = Array.from(
						{ length: resourceCount },
						(_unusedResource, fixtureResourceIndex) =>
							({
								id: String(fixtureResourceIndex),
								title: null,
								snippet: null,
								embedding: null,
								embeddingModel: EMBED_MODEL_NAME,
							}) as Resource,
					)
					const relevantResources = resourceBatch.map((fixtureResource, fixtureResourceIndex) => ({
						resource: fixtureResource,
						embedding: topicMemoryVector(fixtureResourceIndex),
						similarity: 1,
					}))
					const selectionTimesMs: number[] = []
					const selectionCpuTimesMs: number[] = []
					const residentSamplesMiB: number[] = []
					let selectionQueryCount = 0
					// collect repeated wall times, process CPU and resident memory outside fixture setup
					for (let measurementIndex = 0; measurementIndex < 20; measurementIndex++) {
						await runWithQueryCount(undefined, async () => {
							const selectionStartMs = performance.now()
							const initialSelectionCpuUsage = process.cpuUsage()
							const resourceTopicMemories = await loadResourceTopicMemories({
								topicId,
								userId: ownerId,
								scanId,
								resources: resourceBatch,
								relevantResources,
							})
							const selectionCpuUsage = process.cpuUsage(initialSelectionCpuUsage)
							selectionCpuTimesMs.push((selectionCpuUsage.user + selectionCpuUsage.system) / 1000)
							selectionTimesMs.push(performance.now() - selectionStartMs)
							// fail on an empty fallback, a wrong direction or an extra query
							residentSamplesMiB.push(process.memoryUsage.rss() / 1048576)
							selectionQueryCount = readRequestCounts().queryCount
							if (
								selectionQueryCount !== 1 ||
								resourceBatch.some(
									(fixtureResource) =>
										!resourceTopicMemories.topicMemoryPromptsByResourceId
											.get(fixtureResource.id)
											?.includes(`Project ${fixtureResource.id} `),
								)
							) {
								throw Error(
									"Selection mismatch: " +
										JSON.stringify({
											queryCount: selectionQueryCount,
											topicMemoryCount,
											resourceCount,
											promptCount: resourceTopicMemories.topicMemoryPromptsByResourceId.size,
										}),
								)
							}
						})
					}
					console.log(
						JSON.stringify({
							topicMemoryCount,
							resourceCount,
							queryCount: selectionQueryCount,
							p95Ms: Math.ceil(
								selectionTimesMs.toSorted(
									(firstSelectionMs, secondSelectionMs) => firstSelectionMs - secondSelectionMs,
								)[18] ?? Infinity,
							),
							maxMs: Math.ceil(Math.max(...selectionTimesMs)),
							meanCpuMs: Math.ceil(
								selectionCpuTimesMs.reduce(
									(totalSelectionCpuMs, selectionCpuMs) => totalSelectionCpuMs + selectionCpuMs,
								) / selectionCpuTimesMs.length,
							),
							peakSampleMiB: Math.ceil(Math.max(...residentSamplesMiB)),
						}),
					)
				}
			}
			await measureDuplicateTopicMemories(topicId, ownerId, scanId)
		} finally {
			// remove only this run's disposable Resource rows even after a failed assertion
			await db.delete(resources).where(sql`${resources.url} like ${`https://example.test/${topicId}/%`}`)
		}
	})
}

async function measureDuplicateTopicMemories(topicId: string, ownerId: string, scanId: string): Promise<void> {
	// stress the same query with groups of 100 undated variants
	await db
		.update(topicMemories)
		.set({ subject: sql`split_part(${topicMemories.text},' ',2)::int / 100` })
		.where(eq(topicMemories.topicId, topicId))
	const selectionStartMs = performance.now()
	const initialSelectionCpuUsage = process.cpuUsage()
	const sampleResource = { id: "0", title: "Project", snippet: null, embedding: null } as Resource
	const resourceTopicMemories = await loadResourceTopicMemories({
		topicId,
		userId: ownerId,
		scanId,
		resources: [sampleResource],
		relevantResources: [{ resource: sampleResource, embedding: topicMemoryVector(0), similarity: 1 }],
	})
	// verify success and report the additional stress measurement separately
	const duplicateSelectionCpuUsage = process.cpuUsage(initialSelectionCpuUsage)
	if (!resourceTopicMemories.topicMemoryPromptsByResourceId.size) {
		throw Error("No matching duplicate group")
	}
	console.log(
		JSON.stringify({
			duplicateGroupCount: 100,
			elapsedMs: Math.ceil(performance.now() - selectionStartMs),
			cpuMs: Math.ceil((duplicateSelectionCpuUsage.system + duplicateSelectionCpuUsage.user) / 1000),
			residentMiB: Math.ceil(process.memoryUsage.rss() / 1048576),
		}),
	)
}
