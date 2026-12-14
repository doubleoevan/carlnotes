// the context a team chat room turn reads: the team's topics' findings, sources, and scan summaries
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { isReadySharedSource } from "@carlnotes/db/contentFilters"
import { toOwnedOrSharedTopicFilter } from "@carlnotes/db/memberTeamTopics"
import { scans } from "@carlnotes/db/schema/scans"
import { teams } from "@carlnotes/db/schema/teams"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { and, desc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import { MAX_SCAN_SUMMARIES, type RetrievedFinding, retrieveFindings, toTopicSourceLine } from "./retrieve"
import { embedRetrievalQuery, readDocsBlock } from "./retrieveDocs"

// everything one team chat room turn puts in front of the model, drawn from the topics the team holds up to a limit
export type TeamChatContext = {
	teamName: string
	// each held topic's name and prompt, for the prompt's topics block
	topics: { name: string; prompt: string }[]
	findings: RetrievedFinding[]
	// the held topics' sources, each line naming its topic
	sources: string[]
	scanSummaries: string[]
	docsBlock: string
}

/**
 * Assembles a team chat room turn's context from the team's topics up to a limit, or null for a missing team.
 */
export async function retrieveTeamChatContext(
	teamId: string,
	question: string,
	litellmApiKey?: string,
): Promise<TeamChatContext | null> {
	// a missing team has nothing to chat about
	const [team] = await db.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId))
	if (!team) {
		return null
	}

	// Project only the fields the model needs. Keep complete prompts and the owned group first.
	const ownedTopic = eq(topics.teamId, teamId)
	type TeamChatTopicRow = { id: string; name: string; prompt: string }
	const teamTopicRows = await readTeamChatContextRows<TeamChatTopicRow, TeamChatTopicRow>({
		query: sql`select ${topics.id}, ${topics.name}, ${topics.prompt} from ${topics}
			where ${toOwnedOrSharedTopicFilter([teamId])}
			order by case when ${ownedTopic} then 0 else 1 end, ${topics.id}`,
		rowLimit: TEAM_CHAT_TOPIC_LIMIT,
		rowKind: "topics",
		format: (row) => row,
	})
	const topicIds = teamTopicRows.map((topicRow) => topicRow.id)
	const topicNameByTopicId = new Map(teamTopicRows.map((topicRow) => [topicRow.id, topicRow.name]))

	// embed the question once, then rank every held topic's findings against it together
	const questionVector = await embedRetrievalQuery(question, litellmApiKey)
	const [retrievedFindings, teamSources, scanSummaries, docsBlock] = await Promise.all([
		topicIds.length > 0
			? retrieveFindings(topicIds, questionVector, { topicNameById: topicNameByTopicId })
			: Promise.resolve([]),
		topicIds.length > 0 ? readTeamSources(topicIds, topicNameByTopicId) : Promise.resolve([]),
		topicIds.length > 0 ? readTeamScanSummaries(topicIds) : Promise.resolve([]),
		readDocsBlock(questionVector),
	])
	return {
		teamName: team.name,
		topics: teamTopicRows.map(({ name, prompt }) => ({ name, prompt })),
		findings: retrievedFindings,
		sources: teamSources,
		scanSummaries,
		docsBlock,
	}
}

const TEAM_CHAT_BATCH_SIZE = 100

// the most topics one team chat turn reads, more than any one account may hold
const TEAM_CHAT_TOPIC_LIMIT = 100

// the most sources one team chat turn reads, as many as its topics may hold
const TEAM_CHAT_SOURCE_LIMIT = TEAM_CHAT_TOPIC_LIMIT * MAX_TOPIC_SOURCES

// an ordered team chat context query, the most rows it keeps, and the plural noun its warning names
type ReadTeamChatContextRowsOptions<Row, Result> = {
	query: SQL
	rowLimit: number
	rowKind: "topics" | "sources"
	format: (row: Row) => Result
}

// A transaction owns one forward-only cursor. Finish reading before waiting on the model.
async function readTeamChatContextRows<Row extends Record<string, unknown>, Result>({
	query,
	rowLimit,
	rowKind,
	format,
}: ReadTeamChatContextRowsOptions<Row, Result>): Promise<Result[]> {
	const teamChatContextRows = await db.transaction(
		async (transaction) => {
			// submit the filter, the ordering, and one row past the limit once. Release each page after formatting it
			await transaction.execute(
				sql`declare team_context no scroll cursor for ${query} limit ${sql.raw(String(rowLimit + 1))}`,
			)
			const formattedRows: Result[] = []
			while (true) {
				const { rows } = await transaction.execute<Row>(
					sql`fetch forward ${sql.raw(String(TEAM_CHAT_BATCH_SIZE))} from team_context`,
				)
				formattedRows.push(...rows.map((row) => format(row as Row)))
				if (rows.length < TEAM_CHAT_BATCH_SIZE) {
					return formattedRows
				}
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)

	// warn once if the read stopped at its limit. The turn goes on with the rows it kept
	if (teamChatContextRows.length > rowLimit) {
		console.warn(`a team chat context read only its first ${rowLimit} ${rowKind}`)
	}
	return teamChatContextRows.slice(0, rowLimit)
}

// the held topics' ready shared sources, each line naming its topic
async function readTeamSources(topicIds: string[], topicNameById: Map<string, string>): Promise<string[]> {
	type TeamChatTopicSourceRow = { topicId: string; sourceKind: string; config: Record<string, unknown> }
	return readTeamChatContextRows<TeamChatTopicSourceRow, string>({
		query: sql`select ${sources.topicId} as "topicId", ${sources.kind} as "sourceKind", ${sources.config}
			from ${sources} where ${and(inArray(sources.topicId, topicIds), isReadySharedSource)} order by ${sources.id}`,
		rowLimit: TEAM_CHAT_SOURCE_LIMIT,
		rowKind: "sources",
		format: (row) => `${topicNameById.get(row.topicId) ?? "a topic"}: ${toTopicSourceLine(row.sourceKind, row.config)}`,
	})
}

// the held topics' most recent scan summaries together, newest first
async function readTeamScanSummaries(topicIds: string[]): Promise<string[]> {
	const summaryRows = await db
		.select({ scanSummary: scans.scanSummary })
		.from(scans)
		.where(and(inArray(scans.topicId, topicIds), isNotNull(scans.scanSummary)))
		.orderBy(desc(scans.startedAt))
		.limit(MAX_SCAN_SUMMARIES)

	// drop the empty summaries so a blank summary adds no noise
	return summaryRows.map((summaryRow) => summaryRow.scanSummary ?? "").filter((summary) => summary.length > 0)
}
