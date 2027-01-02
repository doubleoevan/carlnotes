// retrieval tests: the topic ranking's query collects the topics' findings in a materialized common table expression
// and ranks that set, and recency breaks a near-tie in that order
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { CHAT_ATTACHMENT_KEEP_LIMIT } from "@carlnotes/contracts/chat"
import { MAX_ATTACHMENT_CONTEXT_CHARS } from "@carlnotes/contracts/topics"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { chatAttachments } from "@carlnotes/db/schema/chat"
import * as topicMemorySelection from "@carlnotes/db/topicMemorySelection"
import * as models from "@carlnotes/models/models"
import { retrieveChatContext, searchTopicFindings, toRelevanceThenRecencyOrder } from "./retrieve"
import { retrieveTeamChatContext } from "./retrieveTeam"

// put the pool and the embedding spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("chat retrieval fits the newest kept files and separators inside the context budget", async () => {
	// Supply two encrypted files that exceed the budget together.
	const firstFile = "a".repeat(MAX_ATTACHMENT_CONTEXT_CHARS - 3)
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "name"')) {
			return [["Topic", "Prompt", "daily", null, null, "first", "UTC", "private", [], 10, null]]
		}
		// Keep a blank summary between the files to check separator accounting.
		if (text.includes('from "chat_attachments"')) {
			return [firstFile, " ", "second"].map((context) => [chatAttachments.context.mapToDriverValue(context)])
		}
		return []
	})
	// Break ties by ID and keep only the first letter of the older file.
	const result = await retrieveChatContext("topic-1", "question", "owner", true, { isCustomerPaid: true })
	const attachmentQuery = sentQueries.find((query) => query.text.includes('from "chat_attachments"'))
	expect(attachmentQuery?.text).toContain(
		'order by "chat_attachments"."created_at" desc, "chat_attachments"."id" desc limit',
	)
	expect(attachmentQuery?.values.at(-1)).toBe(CHAT_ATTACHMENT_KEEP_LIMIT)
	expect(result?.chatAttachmentContext).toBe(firstFile + "\n\ns")
})

// the ranking's statement: the topic filter inside the materialized expression, the order by distance outside it
test("the topic ranking filters to the topic inside a materialized expression and ranks outside it", async () => {
	// a question vector, and a pool that records the statement and returns no rows
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	const sentQueries = stubConnectionPool()
	expect(await searchTopicFindings("topic-1", null, "what changed", 8)).toEqual([])

	// one statement, with the fence, the topic filter, and the ranking in that order
	expect(sentQueries).toHaveLength(1)
	const statement = sentQueries[0]?.text ?? ""
	const fenceIndex = statement.indexOf("as materialized (")
	const topicFilterIndex = statement.indexOf('"findings"."topic_id" in (')
	const rankingIndex = statement.indexOf("select * from topic_findings order by distance limit")
	expect(statement).toStartWith("with topic_findings as materialized (")
	expect(topicFilterIndex).toBeGreaterThan(fenceIndex)
	expect(rankingIndex).toBeGreaterThan(topicFilterIndex)

	// no order inside the fence, and the topic, the question vector, and the limit among the values
	expect(statement.slice(0, rankingIndex)).not.toContain("order by")
	expect(sentQueries[0]?.values).toContain("topic-1")
	expect(sentQueries[0]?.values).toContain("[0.1,0.2,0.3]")
	expect(sentQueries[0]?.values.at(-1)).toBe(8)
})

// an invite that has not activated reads no finding from a scan before its activation
test("the topic ranking gates an invite topic's scans on the reader's activation", async () => {
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	const sentQueries = stubConnectionPool()
	await searchTopicFindings("topic-1", "invited-reader", "what changed", 8)

	// the gate reads the user's own active subscription and leaves a role on the topic and an admin account open
	const statement = sentQueries[0]?.text ?? ""
	expect(statement).toContain('"topics"."visibility" <> $')
	expect(statement).toContain('"scans"."started_at" > ((select min("created_at") from "subscriptions"')
	expect(statement).toContain('"subscriptions"."is_active" = $')
	expect(statement).toContain('"users"."role" = $')
	expect(statement).toContain('"topics"."owner_id" = $')
	expect(sentQueries[0]?.values).toContain("invited-reader")
})

// a visitor holds no subscription, so an invite topic's scans stay closed
test("a visitor's topic ranking reads no invite topic's scans", async () => {
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	const sentQueries = stubConnectionPool()
	await searchTopicFindings("topic-1", null, "what changed", 8)
	expect(sentQueries[0]?.text).toContain('"topics"."visibility" <> $')
	expect(sentQueries[0]?.text).not.toContain('"subscriptions"')
})

// a chat turn on a shared topic reads no personal Source and no Scan before the user's activation
test("chat retrieval leaves personal Sources out and gates Scan summaries", async () => {
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	spyOn(models, "embedVectors").mockResolvedValue([[0.1, 0.2, 0.3]])
	const sentQueries = stubConnectionPool((query) =>
		query.text.startsWith('select "name"')
			? [["Topic", "Prompt", "daily", null, null, "first", "UTC", "invite", [], 10]]
			: [],
	)
	await retrieveChatContext("topic-1", "what changed", "invited-reader", false, { litellmApiKey: "fixture-key" })

	// the Sources read names the shared kinds, and the summaries read includes the activation gate
	const sourcesQuery = sentQueries.find((query) => query.text.includes('from "sources"'))
	expect(sourcesQuery?.text).toContain('"sources"."kind" not in')
	expect(sourcesQuery?.values).toEqual(expect.arrayContaining(["ai_agent", "email"]))
	const summariesQuery = sentQueries.find((query) => query.text.includes('"scan_summary"'))
	expect(summariesQuery?.text).toContain('"scans"."started_at" > ((select min("created_at") from "subscriptions"')
	expect(summariesQuery?.values).toContain("invited-reader")
})

test("pass cancellation to the question embedding even without a usage callback", async () => {
	stubConnectionPool((retrievalQuery) =>
		retrievalQuery.text.startsWith('select "name"')
			? [["Topic", "Prompt", "daily", null, null, "first", "UTC", "private", [], 10, null]]
			: [],
	)
	const chatTurnController = new AbortController()
	const embedQuestionSpy = spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	await retrieveChatContext("topic-1", "edit", "owner", true, { chatTurnSignal: chatTurnController.signal })
	// verify that cancellation reaches the same pending request
	chatTurnController.abort()
	expect(embedQuestionSpy.mock.calls[0]?.[1]?.abortSignal).toBe(chatTurnController.signal)
	expect(embedQuestionSpy.mock.calls[0]?.[1]?.abortSignal?.aborted).toBeTrue()
})

test("stop before any context reads when the metered embedding is cancelled", async () => {
	// cancel after reading the Topic and before reading Findings or Topic Memories
	const retrievalQueries = stubConnectionPool((retrievalQuery) =>
		retrievalQuery.text.startsWith('select "name"')
			? [["Topic", "Prompt", "daily", null, null, "first", "UTC", "private", [], 10, null]]
			: [],
	)
	const chatTurnController = new AbortController()
	const loadSelectionSpy = spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [],
		isPartial: false,
	})
	// simulate the provider stopping a single in-flight embedding
	spyOn(models, "embedVector").mockImplementation(async () => {
		chatTurnController.abort()
		throw chatTurnController.signal.reason
	})
	const cancelledRetrieval = retrieveChatContext("topic-1", "earlier changes", "owner", true, {
		shouldReadTopicMemories: true,
		chatTurnSignal: chatTurnController.signal,
	})
	// require cancellation to survive the fallback for missing vectors
	await expect(cancelledRetrieval).rejects.toMatchObject({ name: "AbortError" })
	expect(loadSelectionSpy).not.toHaveBeenCalled()
	expect(retrievalQueries).toHaveLength(1)
})

test("embed an ordinary Topic chat question once for both Findings and Topic Memories", async () => {
	// return a Scan Topic and no other material
	const retrievalQueries = stubConnectionPool((retrievalQuery) =>
		retrievalQuery.text.startsWith('select "name"')
			? [["Topic", "Prompt", "daily", null, null, "first", "UTC", "private", [], 10, null]]
			: [],
	)
	const loadTopicMemorySelectionSpy = spyOn(topicMemorySelection, "loadTopicMemorySelection").mockResolvedValue({
		topicMemoryRows: [],
		isPartial: false,
	})
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	const questionVector = [0.1, 0.2, 0.3]
	// report only one physical embedding attempt
	const embedVectorSpy = spyOn(models, "embedVector").mockImplementation(async (_chatQuestion, embeddingOptions) => {
		expect(embeddingOptions?.maxRetries).toBe(0)
		embeddingOptions?.onUsage?.(13)
		return questionVector
	})
	const recordEmbeddingUsage = mock((_embeddingTokens: number) => {})
	const topicChatContext = await retrieveChatContext("topic-1", "what changed", "owner", true, {
		shouldReadTopicMemories: true,
		onQuestionEmbeddingUsage: recordEmbeddingUsage,
	})
	// compare the two consumers with the provider's usage
	expect(loadTopicMemorySelectionSpy.mock.calls[0]?.[0].embeddings).toEqual([questionVector])
	expect(retrievalQueries.find((retrievalQuery) => retrievalQuery.text.includes("as materialized"))?.values).toContain(
		JSON.stringify(questionVector),
	)
	expect(topicChatContext?.topicMemories?.usage.embeddingTokens).toBe(13)
	expect(recordEmbeddingUsage.mock.calls).toEqual([[13]])
	expect(embedVectorSpy).toHaveBeenCalledTimes(1)
})

// findings that answer the question equally well are ordered by when this topic found them
test("recency breaks a near-tie in similarity but never beats a clearly better match", () => {
	const findingRow = (distance: number, foundAt: string): { distance: number; foundAt: Date } => ({
		distance,
		foundAt: new Date(foundAt),
	})

	// two findings inside the tie band come back newest first, whichever order they arrived in
	const nearTies = [findingRow(0.21, "2026-01-01"), findingRow(0.2, "2026-06-01")]
	expect(toRelevanceThenRecencyOrder(nearTies).map((findingRow) => findingRow.foundAt.getFullYear())).toEqual([
		2026, 2026,
	])
	expect(toRelevanceThenRecencyOrder(nearTies)[0]?.foundAt.getMonth()).toBe(5)

	// a much closer match leads even when it is the older
	const clearWinner = [findingRow(0.9, "2026-06-01"), findingRow(0.2, "2026-01-01")]
	expect(toRelevanceThenRecencyOrder(clearWinner)[0]?.distance).toBe(0.2)
})

test("team context keeps the full prompts of the first topics and their first sources, and warns of the rest", async () => {
	// 250 topics with 2,000-character prompts, and 11 ready sources for each of the first 100, more than a turn reads
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	const warnSpy = spyOn(console, "warn").mockImplementation(() => {})
	const topicRows = Array.from({ length: 250 }, (_, i) => ({
		id: String(i),
		name: `Topic ${i}`,
		prompt: "p".repeat(2000) + i,
	}))
	const sourceRows = topicRows
		.slice(0, 100)
		.flatMap(({ id }) => Array.from({ length: 11 }, () => ({ topicId: id, sourceKind: "search", config: {} })))

	// read the context through a pool that holds those rows
	const { contextBatchSizes } = stubTeamContextDatabase({ topicRows, sourceRows })
	const teamChatContext = await retrieveTeamChatContext("team", "Coffee")

	// the first 100 topics with their whole prompts, the first 1,000 sources, and one warning for each read cut short
	expect(teamChatContext?.topics).toEqual(topicRows.slice(0, 100).map(({ name, prompt }) => ({ name, prompt })))
	expect(teamChatContext?.sources).toEqual(
		sourceRows
			.slice(0, 1000)
			.map(({ topicId }) => `Topic ${topicId}: web search — Carl searches the live web for this topic`),
	)
	expect(contextBatchSizes).toEqual([100, 1, ...Array(10).fill(100), 1])
	expect(warnSpy.mock.calls).toEqual([
		["a team chat context read only its first 100 topics"],
		["a team chat context read only its first 1000 sources"],
	])
})

test("team context reads a small team's every topic and source, owned topics first, without a warning", async () => {
	// three topics with one ready source each
	spyOn(models, "embedVector").mockResolvedValue([0.1, 0.2, 0.3])
	const warnSpy = spyOn(console, "warn").mockImplementation(() => {})
	const topicRows = ["a", "b", "c"].map((topicId) => ({
		id: topicId,
		name: `Topic ${topicId}`,
		prompt: `about ${topicId}`,
	}))
	const sourceRows = topicRows.map(({ id }) => ({ topicId: id, sourceKind: "search", config: {} }))

	// read the context through a pool that holds those rows
	const { declaredStatements } = stubTeamContextDatabase({ topicRows, sourceRows })
	const teamChatContext = await retrieveTeamChatContext("team", "Coffee")

	// every topic and source, the owned topics ordered first, and no warning
	expect(teamChatContext?.topics).toEqual(topicRows.map(({ name, prompt }) => ({ name, prompt })))
	expect(teamChatContext?.sources).toHaveLength(3)
	expect(declaredStatements[0]).toMatch(
		/order by case when "topics"\."team_id" = \$\d+ then 0 else 1 end, "topics"\."id" limit 101$/,
	)

	// the owned and the shared topics are one list of ids, with no OR between two IN lists
	expect(declaredStatements[0]).toContain('where "topics"."id" in ((select "id" from "topics" where "topics"."team_id"')
	expect(declaredStatements[0]).toContain(') union all (select "topic_id" from "team_topics" where')
	expect(declaredStatements[0]).not.toContain(" or ")
	expect(declaredStatements[1]).toEndWith('order by "sources"."id" limit 1001')
	expect(warnSpy).not.toHaveBeenCalled()
})

// the topic and source rows a stubbed team context query holds
type StubTeamContextDatabaseOptions = {
	topicRows: { id: string; name: string; prompt: string }[]
	sourceRows: { topicId: string; sourceKind: string; config: Record<string, unknown> }[]
}

// a pool that runs each ordered team context query once, stops at its limit, and advances its cursor across fetches
function stubTeamContextDatabase({ topicRows, sourceRows }: StubTeamContextDatabaseOptions): {
	contextBatchSizes: number[]
	declaredStatements: string[]
} {
	// the fetch sizes and declared statements the pool records, and the rows its open cursor holds
	const contextBatchSizes: number[] = []
	const declaredStatements: string[] = []
	let cursorRows: unknown[] = []

	// return the team's name for the team read
	stubConnectionPool(({ text }) => {
		if (text.includes('from "teams"')) {
			return [["Coffee"]]
		}

		// a cursor holds the rows its statement's limit leaves
		if (text.startsWith("declare team_context")) {
			expect(text).not.toContain(" offset ")
			declaredStatements.push(text)
			const statementRows = text.includes('from "sources"') ? sourceRows : topicRows
			cursorRows = statementRows.slice(0, Number(text.match(/ limit (\d+)$/)?.[1] ?? statementRows.length))
		}

		// each fetch takes the cursor's next page
		if (text.startsWith("fetch forward 100")) {
			const fetchedRows = cursorRows.splice(0, 100)
			contextBatchSizes.push(fetchedRows.length)
			return fetchedRows
		}

		// every other statement reads no rows
		return []
	})
	return { contextBatchSizes, declaredStatements }
}
