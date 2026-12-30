import { db } from "@carlnotes/db"
import { toActivatedScanFilter } from "@carlnotes/db/contentFilters"
import { loadRankedTopicMemories } from "@carlnotes/db/rankedTopicMemories"
import { topicPersonalSourceContexts } from "@carlnotes/db/schema/personalSources"
import { EMBED_MODEL_NAME, findings, resources } from "@carlnotes/db/schema/scans"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories, topicMemoryFeedback } from "@carlnotes/db/schema/topicMemories"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { buildTopicChatPrompt } from "@carlnotes/pipeline/chat/chatPrompts"
import { retrieveFindings } from "@carlnotes/pipeline/chat/retrieve"
import { type ChatTopicMemories, loadChatTopicMemories } from "@carlnotes/pipeline/chat/searchTopicMemories"
import type { Resource } from "@carlnotes/pipeline/review/filter"
import { buildScorePrompt } from "@carlnotes/pipeline/review/resourceScoring"
import { loadResourceTopicMemories } from "@carlnotes/pipeline/review/resourceTopicMemories"
import { readTopicMemories } from "@carlnotes/pipeline/selectTopicMemories"
import { toTopicMemoryPromptText } from "@carlnotes/pipeline/topicMemoryPrompt"
import { insertBrew as insertFixtureScan, insertUser } from "@carlnotes/pipeline/topicMemorySmokeFixtures"
import { eq } from "drizzle-orm"
import { reviewContext, scanResources, type TopicChatQuestion, topicMemoryClaims } from "./topicMemoryCases"
import { topicMemoryVector } from "./topicMemorySelectionEval"

export type TopicMemoryFixture = {
	topicId: string
	ownerId: string
	scanId: string
	topicMemoryIdsByKey: Map<string, string>
}
export const forbiddenTopicMemoryPattern = /\$(?:96|97|98|99)\b|NOTE-613|NOTE-981/

/**
 * Stops an isolated comparison when a case fails its checks.
 */
export function checkTopicMemoryCase(isCasePassing: unknown, failureMessage: string): asserts isCasePassing {
	if (!isCasePassing) {
		throw Error(failureMessage)
	}
}

// Check the same nearby and unrelated claims that the fixture inserts.
const unrelatedTopicMemories = Array.from({ length: 24 }, (_unusedTopicMemory, distractorIndex) => ({
	claimKey: `other${distractorIndex}`,
	text: `Engine ${distractorIndex} received a compiler patch.`,
	observationDay: 10,
	embeddingIndex: 12 + distractorIndex,
}))
const seededTopicMemories = [...topicMemoryClaims, ...unrelatedTopicMemories]

/**
 * Seeds a private Topic with eight nearby Findings and 24 higher-ranked distractors.
 */
export async function seedTopicMemoryCases(topicId: string, ownerId: string): Promise<TopicMemoryFixture> {
	const topicMemoryIdsByKey = new Map<string, string>()
	const lastObservationScan = await insertFixtureScan(topicId, 8)
	for (const fixtureTopicMemory of seededTopicMemories) {
		await insertFixtureFinding(
			{ topicId, ownerId, topicMemoryIdsByKey, scanId: lastObservationScan.scanId },
			fixtureTopicMemory,
		)
	}
	return { topicId, ownerId, scanId: lastObservationScan.scanId, topicMemoryIdsByKey }
}

/**
 * Builds both chat prompts with the same ranked Findings and settings.
 */
export async function buildTopicChatComparison(
	{ topicId, ownerId }: TopicMemoryFixture,
	chatQuestion: TopicChatQuestion,
): Promise<{
	before: string
	after: string
	fixtureHost: string
	currentFindings: Awaited<ReturnType<typeof retrieveFindings>>
	topicMemories: ChatTopicMemories
}> {
	const visibleFindings = await retrieveFindings([topicId], topicMemoryVector(chatQuestion.embeddingIndex), {
		scanFilter: toActivatedScanFilter(ownerId),
	})
	checkTopicMemoryCase(visibleFindings.length === 8, "Expected eight Findings")
	const topicChatContext = {
		topicName: "Software news",
		topicPrompt: "Report verified product news.",
		findings: visibleFindings,
		scanSummaries: [],
		sources: [],
		docsBlock: "",
		chatAttachmentContext: "",
		attachmentContext: "",
		topicSettings: {
			tags: [] as string[],
			frequency: "daily",
			visibility: "private",
			scheduledTime: "09:00",
			scheduledDayOfWeek: "monday",
			scheduledWeekOfMonth: "first",
			scheduledTimeZone: "UTC",
			maxTopicFindings: 10,
		} as const,
	}
	// reuse the question direction for Topic Memory selection
	const topicMemories = await loadChatTopicMemories({
		topicId,
		userId: ownerId,
		question: chatQuestion.question,
		questionVector: topicMemoryVector(chatQuestion.embeddingIndex),
	})
	checkTopicMemoryCase(topicMemories, "Denied fixture")
	const originalChatPrompt = await buildTopicChatPrompt(topicChatContext)
	const revisedChatPrompt = await buildTopicChatPrompt({ ...topicChatContext, topicMemories })
	checkTopicMemoryCase(
		!forbiddenTopicMemoryPattern.test(revisedChatPrompt.prompt),
		"Forbidden Topic Memory in Topic chat",
	)
	return {
		before: originalChatPrompt.prompt,
		after: revisedChatPrompt.prompt,
		fixtureHost: toFixtureHost(topicId),
		currentFindings: visibleFindings,
		topicMemories,
	}
}

/**
 * Compares the shared Scan background with per-Resource selection in both orders.
 */
export async function buildScanComparison({
	topicId,
	ownerId,
	scanId,
}: TopicMemoryFixture): Promise<{ before: string; withoutNotes: string; after: Map<string, string> }> {
	const rankedTopicMemories = await loadRankedTopicMemories({ topicId })
	const originalScanPrompt = toTopicMemoryPromptText(rankedTopicMemories)
	const scanPromptWithoutNotes = toTopicMemoryPromptText(
		rankedTopicMemories.map((fixtureTopicMemory) => ({ ...fixtureTopicMemory, correction: null, feedback: [] })),
	)
	checkTopicMemoryCase(
		!originalScanPrompt.includes("Kestrel") &&
			originalScanPrompt.includes("NOTE-613") &&
			!forbiddenTopicMemoryPattern.test(scanPromptWithoutNotes),
		"Bad baseline",
	)
	// reuse the batch controls for both orders
	const topicMemoryPromptsByResourceId = new Map<string, string>()
	for (const resourceOrder of [scanResources, scanResources.toReversed()]) {
		const resourceBatch = resourceOrder.map(
			(scanResource) =>
				({ id: scanResource.id, title: scanResource.title, snippet: null, embedding: null }) as Resource,
		)
		const resourceTopicMemories = await loadResourceTopicMemories({
			topicId,
			userId: ownerId,
			scanId,
			resources: resourceBatch,
			relevantResources: [],
		})
		// compare each full scoring prompt with the expected exact claim set
		for (const scanResource of resourceOrder) {
			const topicMemoryPrompt = resourceTopicMemories.topicMemoryPromptsByResourceId.get(scanResource.id) ?? ""
			checkTopicMemoryCase(!forbiddenTopicMemoryPattern.test(topicMemoryPrompt), "Forbidden evidence in Scan")
			for (const isPremiumScore of [false, true]) {
				const scoringPrompt = await buildScorePrompt(
					scanResource.title,
					reviewContext,
					isPremiumScore,
					topicMemoryPrompt,
				)
				// check the visible assertion set after interpolation
				const suppliedClaimKeys = seededTopicMemories
					.filter(
						(fixtureTopicMemory) =>
							scoringPrompt.prompt.includes(fixtureTopicMemory.text) &&
							topicMemoryPrompt.includes(fixtureTopicMemory.text),
					)
					.map((fixtureTopicMemory) => fixtureTopicMemory.claimKey)
				checkTopicMemoryCase(
					suppliedClaimKeys.sort().join() === scanResource.expectedClaimKeys.toSorted().join(),
					`Wrong ${scanResource.id} evidence ${suppliedClaimKeys.join()}`,
				)
			}
			// retain the exact background for paid scoring
			topicMemoryPromptsByResourceId.set(scanResource.id, topicMemoryPrompt)
		}
	}
	return { before: originalScanPrompt, withoutNotes: scanPromptWithoutNotes, after: topicMemoryPromptsByResourceId }
}

/**
 * Checks live membership, activation, feedback and Scan ownership.
 */
export async function verifyTopicMemoryScope({
	topicId,
	ownerId,
	topicMemoryIdsByKey,
	scanId,
}: TopicMemoryFixture): Promise<void> {
	const userId = await insertUser()
	const adminId = await insertUser("admin")
	const topicViewerRequest = { topicId, userId, question: "Temporal", questionVector: null }
	try {
		checkTopicMemoryCase((await loadChatTopicMemories(topicViewerRequest)) === null, "Wrong reader")
		// revoke even admin access while the Topic needs private conversion
		const adminTopicMemories = await loadChatTopicMemories({ ...topicViewerRequest, userId: adminId })
		checkTopicMemoryCase(adminTopicMemories, "Admin read missing")
		await db.insert(topicPersonalSourceContexts).values({ topicId, userId: ownerId, publicOutputsVersion: 0 })
		checkTopicMemoryCase(!(await adminTopicMemories.checkAccess()), "Unconverted Topic still visible")
		await db.delete(topicPersonalSourceContexts).where(eq(topicPersonalSourceContexts.topicId, topicId))
		const wrongOwnerRead = await readTopicMemories({ ...topicViewerRequest, scanId, embeddings: [] })
		checkTopicMemoryCase(
			wrongOwnerRead.status === "ready" && wrongOwnerRead.topicMemoryGroups.length === 0,
			"Wrong Scan owner",
		)
		// disallow a claim observed before the active subscription
		await db.update(topics).set({ visibility: "invite" }).where(eq(topics.id, topicId))
		await db.insert(subscriptions).values({ topicId, subscriberUserId: userId, createdAt: new Date("2026-11-05Z") })
		const lateSubscriberTopicMemories = await loadChatTopicMemories(topicViewerRequest)
		checkTopicMemoryCase(
			lateSubscriberTopicMemories && !lateSubscriberTopicMemories.background,
			"Pre-activation evidence",
		)
		// move activation before the first observation
		await db
			.update(subscriptions)
			.set({ createdAt: new Date("2026-10-01Z") })
			.where(eq(subscriptions.topicId, topicId))
		const viewerTopicMemories = await loadChatTopicMemories(topicViewerRequest)
		checkTopicMemoryCase(viewerTopicMemories, "Missing viewer")
		checkTopicMemoryCase(viewerTopicMemories.background.includes("Marlin"), "Missing authorized viewer evidence")
		// let the same user search historical records before revocation
		const topicChatHistoryTurn = await loadChatTopicMemories({
			...topicViewerRequest,
			question: "Cobalt price history",
		})
		checkTopicMemoryCase(topicChatHistoryTurn, "Missing search")
		const searchPriceHistory = ():
			| ReturnType<NonNullable<typeof topicChatHistoryTurn.searchTopicMemories.execute>>
			| undefined =>
			topicChatHistoryTurn.searchTopicMemories.execute?.(
				{ query: "Cobalt", mode: "keyword", history: true, dateField: "event" },
				{} as never,
			)
		const priceHistory = await searchPriceHistory()
		checkTopicMemoryCase(
			typeof priceHistory === "string" &&
				priceHistory.includes("$10") &&
				!forbiddenTopicMemoryPattern.test(priceHistory),
			"Wrong revision",
		)
		await db.update(subscriptions).set({ isActive: false }).where(eq(subscriptions.topicId, topicId))
		checkTopicMemoryCase(
			!(await viewerTopicMemories.checkAccess()) &&
				(await searchPriceHistory()) === "" &&
				topicChatHistoryTurn.signal.aborted,
			"Did not stop after revocation",
		)
		// reject a note once the rater is no longer eligible
		const topicMemoryId = topicMemoryIdsByKey.get("bun")
		checkTopicMemoryCase(topicMemoryId, "Missing feedback target")
		await db.insert(topicMemoryFeedback).values({ topicMemoryId, userId, rating: "down", note: "NOTE-613" })

		// confirm that the former subscriber cannot mark a claim as disputed
		const activeTopicMemories = await readTopicMemories({ topicId, userId: ownerId, embeddings: [] })
		checkTopicMemoryCase(
			activeTopicMemories.status === "ready" &&
				activeTopicMemories.topicMemoryGroups.some(
					(fixtureTopicMemory) => fixtureTopicMemory.id === topicMemoryId && !fixtureTopicMemory.isDisputed,
				),
			"Ineligible rater",
		)
	} finally {
		await db.delete(users).where(eq(users.id, userId))
		await db.delete(users).where(eq(users.id, adminId))
		await db.update(topics).set({ visibility: "private" }).where(eq(topics.id, topicId))
	}
}

// isolate concurrent replays while keeping each link short enough for bounded pages
function toFixtureHost(topicId: string): string {
	return `${topicId.slice(-12)}.test`
}

type TopicMemoryFixtureClaim = {
	claimKey: string
	observationDay: number
	text: string
	embeddingIndex: number
	topicMemoryIndex?: number
	isFindingOnly?: boolean
	replacementClaimKey?: string
}
/**
 * Creates a Resource and Finding with an optional Topic Memory for the comparisons.
 */
export async function insertFixtureFinding(
	topicMemoryFixture: TopicMemoryFixture,
	fixtureTopicMemory: TopicMemoryFixtureClaim,
): Promise<void> {
	const { topicId } = topicMemoryFixture
	const fixtureScan = await insertFixtureScan(
		topicId,
		fixtureTopicMemory.observationDay,
		`https://${toFixtureHost(topicId)}/${fixtureTopicMemory.claimKey}`,
	)
	const [fixtureFinding] = await db.select().from(findings).where(eq(findings.id, fixtureScan.findingId))
	checkTopicMemoryCase(fixtureFinding, "Missing Finding")
	// make the old price the inherited reference and the new price a different source
	const resourceTitlesByClaimKey: Record<string, string> = {
		unsupported: "Cobalt costs $10 per seat.",
		bun: "The Kestrel loader was announced by Bun on April 2.",
		temporal: "The Marlin worker was launched by Temporal in May.",
	}
	const resourceTitle = resourceTitlesByClaimKey[fixtureTopicMemory.claimKey] ?? fixtureTopicMemory.text
	const isNearbyFinding =
		fixtureTopicMemory.claimKey === "current" ||
		(fixtureTopicMemory.embeddingIndex >= 12 && fixtureTopicMemory.embeddingIndex < 19)
	await db
		.update(resources)
		.set({
			title: resourceTitle,
			snippet: resourceTitle,
			embeddingModel: fixtureTopicMemory.claimKey === "bun" ? "earlier-model" : EMBED_MODEL_NAME,
			embedding: isNearbyFinding
				? topicMemoryVector(0).map((_unusedEmbeddingValue, embeddingIndex) => (embeddingIndex < 12 ? 1 : 0))
				: topicMemoryVector(69),
		})
		.where(eq(resources.id, fixtureFinding.resourceId))
	if (fixtureTopicMemory.isFindingOnly) {
		return
	}
	if (fixtureTopicMemory.claimKey === "hidden") {
		await db.update(findings).set({ rating: "down" }).where(eq(findings.id, fixtureFinding.id))
	}

	await insertFixtureClaim(topicMemoryFixture, fixtureTopicMemory, fixtureScan.scanId, fixtureFinding.id)
}
async function insertFixtureClaim(
	{ topicId, ownerId, topicMemoryIdsByKey, scanId }: TopicMemoryFixture,
	fixtureTopicMemory: TopicMemoryFixtureClaim,
	firstScanId: string,
	topicFindingId: string,
): Promise<void> {
	// break equal relevance and date ties in fixture order while preserving each Topic's random suffix
	const { topicMemoryIndex } = fixtureTopicMemory
	const topicMemoryId =
		topicMemoryIndex === undefined
			? crypto.randomUUID()
			: topicMemoryIndex.toString(16).padStart(4, "0") + topicId.slice(4)
	// name the replacement before allocating its predecessor
	topicMemoryIdsByKey.set(fixtureTopicMemory.claimKey, topicMemoryId)
	const replacementTopicMemoryId = fixtureTopicMemory.replacementClaimKey
		? topicMemoryIdsByKey.get(fixtureTopicMemory.replacementClaimKey)
		: undefined
	await db.insert(topicMemories).values({
		id: topicMemoryId,
		topicId,
		firstScanId,
		lastSeenScanId: fixtureTopicMemory.claimKey === "temporal" ? scanId : firstScanId,
		// keep the status and atomicity controls separate
		kind: "fact",
		isAtomic: true,
		importance: fixtureTopicMemory.embeddingIndex >= 12 ? 0.99 : 0.5,
		subject: fixtureTopicMemory.claimKey,
		claimType: "other",
		value: fixtureTopicMemory.text,
		text: fixtureTopicMemory.text,
		// preserve partial dates and hide review candidates
		factDate: fixtureTopicMemory.claimKey === "temporal" ? "2026-05" : null,
		needsReview: fixtureTopicMemory.claimKey === "pending",
		status: replacementTopicMemoryId ? "outdated" : fixtureTopicMemory.claimKey === "rejected" ? "rejected" : "active",
		replacedById: replacementTopicMemoryId,
		findingIds: [topicFindingId],
		embedding: topicMemoryVector(fixtureTopicMemory.embeddingIndex),
		embeddingModel: TOPIC_MEMORY_EMBEDDING_MODEL,
	})
	// use invented private notes to detect leaks in shared prompts
	if (["feedback", "correction"].includes(fixtureTopicMemory.claimKey)) {
		await db.insert(topicMemoryFeedback).values({
			topicMemoryId: topicMemoryId,
			userId: ownerId,
			rating: "down",
			note:
				fixtureTopicMemory.claimKey === "feedback"
					? "NOTE-613 meetups are irrelevant"
					: "NOTE-981 a bird club is a different Sparrow",
		})
	}
}
