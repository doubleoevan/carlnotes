import { randomInt, randomUUID } from "node:crypto"
import { renameSync, writeFileSync } from "node:fs"
import { z } from "zod"
import { privatePath } from "../evalPrivate"

export type Material = {
	kind: "scan-report" | "topic-post-summary" | "topic-chat" | "team-chat"
	answer: string
	source: string
}
export type Card = Material & { id: string; graderFoundSupport: boolean }

// read the old field in memory so existing cards and votes keep their IDs
export function readReviewCard(
	row: Material & { id: string; graderFoundSupport?: boolean; supported?: boolean },
): Card {
	const { supported, ...card } = row
	const graderFoundSupport = card.graderFoundSupport ?? supported
	if (typeof graderFoundSupport !== "boolean") {
		throw Error("Missing grader decision on a saved card")
	}
	return { ...card, graderFoundSupport }
}

export const label = z
	.object({
		id: z.string().uuid(),
		choice: z.enum(["yes", "no", "unsure"]),
		note: z.string().trim().max(280).optional(),
	})
	.strict()
	.transform(({ id, choice, note }) => ({ id, choice, note: choice === "yes" ? note : undefined }))
export type Label = z.input<typeof label>

export function savePrivate(file: string, value: unknown): void {
	// publish only a complete owner-only file
	const path = privatePath(file)
	const temp = privatePath(`${randomUUID()}.part`)
	writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 })
	renameSync(temp, path)
}

export function chooseCards(pool: Card[]): { chosen: Card[]; missing: Record<Material["kind"], number> } {
	// prefer genuine disagreement candidates without changing either answer or verdict
	const chosen: Card[] = []
	const unique = new Map(pool.map((card) => [card.answer.trim(), card]))
	const counts = { "scan-report": 10, "topic-post-summary": 10, "topic-chat": 5, "team-chat": 5 }
	// fill each quota without exceeding the target number of failures
	for (const card of [...unique.values()].sort((a, b) => Number(a.graderFoundSupport) - Number(b.graderFoundSupport))) {
		if (!counts[card.kind] || (!card.graderFoundSupport && chosen.length >= 10)) {
			continue
		}
		counts[card.kind]--
		chosen.push(card)
	}
	// fill a remaining slot even when its only candidates failed
	for (const card of unique.values()) {
		if (!counts[card.kind] || chosen.includes(card)) {
			continue
		}
		counts[card.kind]--
		chosen.push(card)
	}
	// shuffle only after quota selection
	for (let n = chosen.length; n > 1; n--) {
		const i = randomInt(n)
		const last = chosen[n - 1]
		const picked = chosen[i]
		if (!last || !picked) {
			throw Error("Missing review card")
		}
		// swap the chosen card into the open position
		chosen[n - 1] = picked
		chosen[i] = last
	}
	return { chosen, missing: counts }
}

export function compare(
	cards: Card[],
	labels: Label[],
): {
	wronglyFailed: number
	wronglyPassed: number
	unsure: number
	missing: number
	disagreements: { index: number; error: string; note?: string }[]
} {
	// a correction replaces its previous answer
	const latest = new Map(labels.map((row) => [row.id, row]))
	const disagreements: { index: number; error: string; note?: string }[] = []
	let wronglyPassed = 0,
		wronglyFailed = 0,
		unsure = 0,
		missing = 0
	// exclude unanswered cards before comparing labels
	for (const [i, card] of cards.entries()) {
		const row = latest.get(card.id)
		if (!row) {
			missing++
			continue
		}
		// leave uncertain answers out of both error counts
		if (row.choice === "unsure") {
			unsure++
			continue
		}
		if (row.choice === "yes" && card.graderFoundSupport) {
			wronglyPassed++
			disagreements.push({ index: i + 1, error: "Bad answer passed", note: row.note })
		}
		// count supported answers the grader rejected
		if (row.choice === "no" && !card.graderFoundSupport) {
			wronglyFailed++
			disagreements.push({ index: i + 1, error: "Good answer failed" })
		}
	}
	return { wronglyFailed, wronglyPassed, unsure, missing, disagreements }
}

export type ChatEvidence = {
	findings: {
		topicName?: string
		title: string | null
		url: string
		foundAt: string
		relevanceScore: number
		relevanceExplanation: string
		text: string
	}[]
	topicName?: string
	topicPrompt?: string
	teamName?: string
	topics?: { name: string; prompt: string }[]
	topicSettings?: {
		frequency: string
		scheduledDayOfWeek?: string
		scheduledTime: string
		scheduledTimeZone?: string
		maxTopicFindings: number
	}
	sources: string[]
	scanSummaries: string[]
}

// Show the dated evidence in the archived chat prompt, with the same score precision as the writer.
export function chatSource(question: string, context: ChatEvidence): string {
	const schedule = context.topicSettings
	const topics = context.topics?.map((t) => [t.name, t.prompt].join("\n")) ?? []
	const facts = context.findings.map((f) =>
		[
			f.topicName,
			f.title,
			f.url,
			`Found: ${new Date(f.foundAt).toISOString().slice(0, 10)}`,
			`Relevance: ${f.relevanceScore.toFixed(2)} — ${f.relevanceExplanation}`,
			f.text,
		]
			.filter(Boolean)
			.join("\n"),
	)
	// Keep recent Scan notes separate from the dates on individual Findings.
	return [
		question,
		context.teamName,
		context.topicName,
		context.topicPrompt,
		...topics,
		schedule
			? [
					`Schedule (${schedule.frequency})`,
					schedule.scheduledDayOfWeek,
					schedule.scheduledTime.slice(0, 5),
					schedule.scheduledTimeZone,
					`Limit ${schedule.maxTopicFindings}`,
				]
					.filter(Boolean)
					.join(" ")
			: "",
		...context.sources,
		...facts,
		context.scanSummaries.length ? `Recent Scan notes\n${context.scanSummaries.join("\n\n")}` : "",
	]
		.filter(Boolean)
		.join("\n\n")
}
