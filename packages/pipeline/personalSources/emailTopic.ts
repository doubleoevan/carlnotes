// manual topic hints boost the shared content matcher without forcing an unrelated destination
import type { PersonalSourceEntryPayload } from "@carlnotes/contracts/personalSources"
import type { PersonalSourcesEmailTopicChoice } from "@carlnotes/contracts/personalSourcesEmail"
import { TOPIC_NAME_CHARS } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { topics as topicTable } from "@carlnotes/db/schema/topics"
import { toPersonalSourcesTopicFilter } from "@carlnotes/db/topicPermissions"
import { and, count, gt, min, sql } from "drizzle-orm"
import { matchPersonalSourcesTopics, toTopicNameSimilarity } from "./matchTopics"
import { MIN_FILED_TOPIC_RELEVANCE } from "./topicRelevance"

/**
 * Reads optional name hints only from the subject and first body line.
 */
export function readEmailTopicHints(subject: string, body: string): string[] {
	const subjectLine = subject.trim().replace(/^(?:(?:fwd?|re):\s*)+/i, "")
	const firstBodyLine = body.trimStart().split(/\r?\n/, 1)[0] ?? ""
	// keep the text after a topic prefix on the subject line or the first body line
	const hints = [subjectLine, firstBodyLine]
		.filter((line) => /^topic\s*:/i.test(line))
		.map((line) =>
			line
				.replace(/^topic\s*:/i, "")
				.trim()
				.slice(0, TOPIC_NAME_CHARS),
		)
	return [...new Set(hints.filter(Boolean))]
}

/**
 * Resolves subject-directed destinations or suggests Topics for approval.
 */
export async function resolvePersonalSourcesEmailTopics(
	userId: string,
	subject: string,
	payload: PersonalSourceEntryPayload,
): Promise<{ topicIds: string[]; suggestions: PersonalSourcesEmailTopicChoice[] }> {
	// keep hints separate from message content so a name alone cannot force acceptance
	const subjectLine = subject.trim().replace(/^(?:(?:fwd?|re):\s*)+/i, "")
	const bodyLines = payload.text.trimStart().split(/\r?\n/)
	const summary = /^topic\s*:/i.test(bodyLines[0] ?? "") ? bodyLines.slice(1).join("\n") : payload.text
	const matches = await matchPersonalSourcesTopics({
		userId,
		limit: null,
		topicNameHints: readEmailTopicHints(subject, payload.text),
		payload: { title: /^topic\s*:/i.test(subjectLine) ? "Email" : payload.title, summary, links: payload.links },
	})
	if (matches.status === "unavailable") {
		throw new Error("Email Topic matching is temporarily unavailable")
	}

	// require a subject hint before accepting matches without a reply
	const hasSubjectTopic = readEmailTopicHints(subject, "").length > 0
	return {
		topicIds: hasSubjectTopic
			? matches.topics.filter((topic) => topic.relevance >= MIN_FILED_TOPIC_RELEVANCE).map((topic) => topic.id)
			: [],
		suggestions: matches.topics.slice(0, 5).map(({ id, name, url }) => ({ id, name, url })),
	}
}

/**
 * Reads real message references in nearest-parent order.
 */
export function readEmailReferenceIds(headers: Record<string, string>): string[] {
	const names = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))
	const parent = (names.get("in-reply-to") ?? "").match(/<[^<>\s]+>/g) ?? []
	const references = (names.get("references") ?? "").match(/<[^<>\s]+>/g) ?? []
	return [...new Set([...parent, ...references.reverse()])].filter((id) => id.length <= 998).slice(0, 30)
}

/**
 * Resolves an explicit numbered reply without a model call.
 */
export function readEmailTopicSelection(
	text: string,
	topics: PersonalSourcesEmailTopicChoice[],
): { topicIds: string[]; names: string[] } | null {
	const reply = text.trim().replace(/[.!]+$/, "")
	if (/^(yes|all)$/i.test(reply)) {
		return { topicIds: topics.map(({ id }) => id), names: [] }
	}
	// split the reply into one part per number or name
	const parts = reply.replace(/(\d)\s+(?:and|plus)\s+(?=\d)/gi, "$1,").split(/[,;\n]+/)
	const topicIds: string[] = []
	const names: string[] = []
	for (const part of parts) {
		// read the name from each part. an empty part makes the reply invalid
		const name = part
			.trim()
			.replace(/^(and|also|plus)\s+/i, "")
			.replace(/^topic\s*:\s*/i, "")
		if (!name) {
			return null
		}
		// a number must match a listed Topic
		if (/^\d+$/.test(name)) {
			const topic = topics[Number(name) - 1]
			if (!topic) {
				return null
			}
			topicIds.push(topic.id)
		} else {
			// any other text is a written Topic name
			names.push(name)
		}
	}
	return { topicIds: [...new Set(topicIds)], names: [...new Set(names)] }
}

/**
 * Resolves numbers and written names against current editable Topics.
 */
export async function resolveEmailTopicSelection({
	userId,
	text,
	topics,
}: {
	userId: string
	text: string
	topics: PersonalSourcesEmailTopicChoice[]
}): Promise<string[] | null> {
	// read the selection. a reply with only numbers needs no Topic lookup
	const selection = readEmailTopicSelection(text, topics)
	if (!selection) {
		return null
	}
	if (!selection.names.length) {
		return selection.topicIds
	}
	// Resolve unambiguous ASCII names in one read, retaining the reply's order.
	const names = selection.names.map((name) => name.toLowerCase())
	const matches = await loadExactTopicIds(userId, names)
	const unresolved = [...new Set(names.filter((name) => !matches.has(name)))]
	if (unresolved.length) {
		await matchRemainingTopicNames(userId, unresolved, matches)
	}
	// Reject the entire selection if any name was ambiguous or unknown.
	for (const name of names) {
		const id = matches.get(name)
		if (!id) {
			return null
		}
		selection.topicIds.push(id)
	}
	// Deduplicate names that resolve to a numbered suggestion.
	return [...new Set(selection.topicIds)]
}

// Count case variants before accepting any ID.
async function loadExactTopicIds(userId: string, names: string[]): Promise<Map<string, string | null>> {
	const ascii = names.filter((name) => /^[\x20-\x7e]+$/.test(name))
	if (!ascii.length) {
		return new Map()
	}
	// Exclude dotted capital I because JavaScript keeps its dot when lowercasing.
	const lowerName = sql<string>`lower(${topicTable.name})`
	const rows = await db
		.select({ name: lowerName, id: min(topicTable.id), total: count() })
		.from(topicTable)
		.where(
			and(
				toPersonalSourcesTopicFilter(userId),
				sql`${lowerName}=any(${sql.param(ascii)}::text[])`,
				sql`${topicTable.name} not like '%İ%'`,
			),
		)
		.groupBy(lowerName)
	return new Map(rows.map(({ name, id, total }) => [name, total === 1 ? id : null]))
}

type TopicNameMatch = {
	hint: string
	exact?: string | null
	bestId: string | null
	bestScore: number
	secondScore: number
}

async function matchRemainingTopicNames(
	userId: string,
	names: string[],
	matches: Map<string, string | null>,
): Promise<void> {
	const candidates: TopicNameMatch[] = names.map((hint) => ({ hint, bestId: null, bestScore: 0, secondScore: 0 }))
	let afterId: string | undefined
	// Share the same bounded pages across all names, including non-ASCII exact matches.
	const pageSize = 500
	while (true) {
		const page = await db
			.select({ id: topicTable.id, name: topicTable.name })
			.from(topicTable)
			.where(and(toPersonalSourcesTopicFilter(userId), afterId ? gt(topicTable.id, afterId) : undefined))
			.orderBy(topicTable.id)
			.limit(pageSize)
		// Compare every Topic without keeping previous pages.
		for (const topic of page) {
			for (const candidate of candidates) {
				considerTopicName(candidate, topic)
			}
		}
		// Continue strictly after the last ID.
		if (page.length < pageSize) {
			break
		}
		afterId = page.at(-1)?.id
	}
	// Require the original confidence and margin when there was no exact match.
	for (const candidate of candidates) {
		matches.set(candidate.hint, chooseTopicId(candidate))
	}
}

// Prefer an exact match even when another name has the same similarity.
function chooseTopicId({ exact, bestScore, secondScore, bestId }: TopicNameMatch): string | null {
	if (exact !== undefined) {
		return exact
	}
	const clear = bestScore >= 0.7 && bestScore - secondScore >= 0.15
	return clear ? bestId : null
}

function considerTopicName(match: TopicNameMatch, topic: { id: string; name: string }): void {
	// A second exact match makes the name ambiguous, regardless of similarity.
	if (topic.name.toLowerCase() === match.hint) {
		match.exact = match.exact === undefined ? topic.id : null
		return
	}
	if (match.exact !== undefined) {
		return
	}
	// Retain ties as the runner-up to reject equally good guesses.
	const score = toTopicNameSimilarity({ name: topic.name, hint: match.hint })
	if (score > match.bestScore) {
		match.secondScore = match.bestScore
		match.bestScore = score
		match.bestId = topic.id
	} else {
		// Keep the strongest alternative even on a tie.
		match.secondScore = Math.max(match.secondScore, score)
	}
}
