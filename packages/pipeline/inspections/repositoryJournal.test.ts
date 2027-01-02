// repository journal tests: Security Takeaways reach only Security reads, scripts and Codebase checklists, and a
// Security read publishes only security facts
import { afterEach, expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toSelectionRow,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import { repositoryTakeawayFeedback, repositoryTakeaways } from "@carlnotes/db/schema/inspectionFieldNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns } from "@carlnotes/db/topicPermissions"
import { publishRepositoryTakeaways } from "./repositoryJournal"
import { readRepositoryJournal, repositoryReadContext } from "./repositoryJournalReads"
import { repositoryPool, takeawayIdentity } from "./repositoryTakeaways"
import { readTestMap } from "./sourceReadTestFixtures"

afterEach(restoreConnectionPool)

// one owner's private Topic of each kind on the same repository, so all four share one pool
const OWNER_ID = "owner-1"
const REPOSITORY_ID = 7
const POOL = repositoryPool(OWNER_ID, null, REPOSITORY_ID)
const TOPIC_IDS = {
	performance: "topic-performance",
	quality: "topic-quality",
	upgrades: "topic-upgrades",
	security: "topic-security",
} as const
type Kind = keyof typeof TOPIC_IDS
type Tag = (typeof repositoryTakeaways.$inferSelect)["tag"]

// the repository at the read's commit, with a route file whose exported function checks the session and runs a query
const ROUTE_PATH = "src/routes/admin.ts"
const MAP = readTestMap(
	new Map([
		[ROUTE_PATH, 'export function requireSession(){\n return db.select()\n}\napp.get("/admin", requireSession)'],
	]),
)
const ROUTE_HASH = MAP.files[0]?.hash ?? ""

// the columns that the journal reads for a Topic's scope, in their select order
const SCOPE_SELECTION = {
	...gatedTopicColumns,
	inspectionKind: topics.inspectionKind,
	repositoryId: inspectionRepositories.githubRepositoryId,
	repositoryVisibility: inspectionRepositories.repositoryVisibility,
}

// the fact columns that a select of facts filters on, by their sql name
const FACT_FILTER_COLUMNS = [
	["pool", "pool"],
	["status", "status"],
	["source_visibility", "sourceVisibility"],
	["source_topic_id", "sourceTopicId"],
	["tag", "tag"],
] as const

// a stored fact, and a stored vote on one
type Fact = typeof repositoryTakeaways.$inferInsert & { id: string; tag: Tag; status: "active" | "rejected" }
type Vote = typeof repositoryTakeawayFeedback.$inferInsert

// a stored fact of one tag, learned by one kind's Topic and citing the route file
function toFact({
	tag,
	sourceKind,
	status = "active",
	identity = `identity-${tag}`,
	sourceVisibility = "private",
}: {
	tag: Tag
	sourceKind: Kind
	status?: "active" | "rejected"
	identity?: string
	sourceVisibility?: string
}): Fact {
	return {
		id: `fact-${tag}`,
		pool: POOL,
		sourceTopicId: TOPIC_IDS[sourceKind],
		sourceVisibility,
		tag,
		identity,
		evidence: { text: `a ${tag} fact.`, path: ROUTE_PATH, line: 1, symbol: "requireSession", digest: ROUTE_HASH },
		learnedSha: "abcdef1234",
		status,
		version: 1,
		createdAt: new Date("2026-12-01T00:00:00Z"),
		updatedAt: new Date("2026-12-01T00:00:00Z"),
	}
}

// a pool with a fact of every tag, each learned by the kind that publishes it
const MIXED_POOL = [
	toFact({ tag: "product", sourceKind: "performance" }),
	toFact({ tag: "performance", sourceKind: "performance" }),
	toFact({ tag: "quality", sourceKind: "quality" }),
	toFact({ tag: "upgrades", sourceKind: "upgrades" }),
	toFact({ tag: "security", sourceKind: "security" }),
]

// a member's down-vote on a fact, with a correction note that names a path
const CORRECTION_NOTE = "The session check moved to src/routes/internal.ts."
function toDownVote(takeawayId: string): Vote {
	return { takeawayId, userId: "member-1", version: 2, rating: "down", note: CORRECTION_NOTE }
}

// stubs the pool with the four Topics, the stored facts and the votes, and returns each query sent.
// a fact select returns the facts whose filtered columns match the sent values, as its and-ed equals and ins would
function stubJournal(journalFacts: Fact[], votes: Vote[] = []): SentQuery[] {
	return stubConnectionPool(({ text, values }) => {
		// a Topic's scope
		if (text.includes('from "topics" inner join "topic_repositories"')) {
			// Return one row for a Topic lookup or all sources for a repository lookup.
			const allSources = values[0] === REPOSITORY_ID && values[1] === OWNER_ID
			return Object.entries(TOPIC_IDS)
				.filter(([, id]) => allSources || id === values[0])
				.map(([inspectionKind, id]) =>
					toSelectionRow(SCOPE_SELECTION, {
						id,
						inspectionKind,
						ownerId: OWNER_ID,
						visibility: "private",
						teamId: null,
						repositoryId: REPOSITORY_ID,
						repositoryVisibility: "public",
					}),
				)
		}
		// the facts that the where clause matches
		if (text.startsWith("select") && text.includes('from "repository_takeaways"')) {
			const whereClause = text.slice(text.indexOf(" where "))
			const factFilters = FACT_FILTER_COLUMNS.filter(
				([column]) =>
					whereClause.includes(`"repository_takeaways"."${column}"`) &&
					!(column === "status" && values.includes("outdated")),
			)
			const selected = journalFacts
				.filter((journalFact) => factFilters.every(([, field]) => values.includes(journalFact[field])))
				.map((journalFact) => toTableRow(repositoryTakeaways, journalFact))
			return text.includes('"fact_count"') ? selected.map((row) => [...row, selected.length]) : selected
		}
		// the votes on the selected facts
		if (text.includes('from "repository_takeaway_feedback"')) {
			return votes
				.filter((journalFactVote) => values.includes(journalFactVote.takeawayId))
				.map((journalFactVote) => {
					const { takeawayId, userId, rating, note, version } = repositoryTakeawayFeedback
					return toSelectionRow(
						text.includes('"latest_votes"')
							? { takeawayId, userId, version, rating, note }
							: { takeawayId, userId, rating, note },
						journalFactVote,
					)
				})
		}
		return []
	})
}

// returns the tags and the decrypted claim text that a publish wrote
function toWrittenClaims(sentQueries: SentQuery[]): { tags: unknown[]; texts: unknown[] } {
	const insertedValues = sentQueries
		.filter(({ text }) => text.startsWith('insert into "repository_takeaways"'))
		.flatMap((sentQuery) => sentQuery.values.map(toPlainSentValue))
	return {
		tags: insertedValues.filter((insertedValue) => MIXED_POOL.some((fact) => fact.tag === insertedValue)).sort(),
		texts: insertedValues.flatMap((insertedValue) =>
			typeof insertedValue === "object" && insertedValue && "text" in insertedValue ? [insertedValue.text] : [],
		),
	}
}

// returns the tags of a read's or a script's evidence lines, sorted
async function readTags(topicKind: Kind, purpose: "read" | "script"): Promise<string[]> {
	const readContext = await repositoryReadContext(TOPIC_IDS[topicKind], OWNER_ID, MAP, purpose)
	return readContext.lines.map((contextLine) => JSON.parse(contextLine).tag).sort()
}

// returns the tag labels that lead each item of a Topic's Codebase checklist, sorted
async function checklistLabels(topicKind: Kind, tag?: Tag): Promise<string[] | undefined> {
	const journalPage = await readRepositoryJournal(TOPIC_IDS[topicKind], OWNER_ID, 1, tag)
	return journalPage?.items.map((journalItem) => journalItem.text.split(" · ")[0] ?? "").sort()
}

test("a Security Topic reads all five tags and the other kinds read no security fact", async () => {
	stubJournal(MIXED_POOL)
	// a Security read and script use every tag
	for (const readPurpose of ["read", "script"] as const) {
		expect(await readTags("security", readPurpose)).toEqual([
			"performance",
			"product",
			"quality",
			"security",
			"upgrades",
		])
	}
	// Performance, Quality and Tech Stack reads and scripts use the four shared tags
	for (const topicKind of ["performance", "quality", "upgrades"] as const) {
		for (const readPurpose of ["read", "script"] as const) {
			expect(await readTags(topicKind, readPurpose)).toEqual(["performance", "product", "quality", "upgrades"])
		}
	}
})

test("a Security read writes only security facts on a repository that Performance also inspects", async () => {
	// the pool holds the Performance Topic's route and query facts
	const sentQueries = stubJournal(MIXED_POOL.slice(0, 2))
	await publishRepositoryTakeaways(db, TOPIC_IDS.security, "abc1234", MAP)
	expect(toWrittenClaims(sentQueries)).toEqual({
		tags: ["security"],
		texts: [`${ROUTE_PATH} exports requireSession, named for an authentication check.`],
	})
	expect(sentQueries.some(({ text }) => text.startsWith('update "repository_takeaways"'))).toBe(false)

	// the same map gives a Performance read a route fact and a query fact
	const performanceQueries = stubJournal([])
	await publishRepositoryTakeaways(db, TOPIC_IDS.performance, "abc1234", MAP)
	expect(toWrittenClaims(performanceQueries).tags).toEqual(["performance", "product"])
})

test("a correction on a security fact stays with Security", async () => {
	// a member down-voted the security fact with a note that names a path
	const rejectedSecurityFact = toFact({ tag: "security", sourceKind: "security", status: "rejected" })
	stubJournal([...MIXED_POOL.slice(0, 4), rejectedSecurityFact], [toDownVote(rejectedSecurityFact.id)])

	// a sibling Performance read reads neither the note nor the rejected path
	const performanceRead = await repositoryReadContext(TOPIC_IDS.performance, OWNER_ID, MAP, "read")
	expect(performanceRead.lines.join("\n")).not.toContain("internal.ts")
	expect([...performanceRead.rejectedPaths]).toEqual([])

	// a Security read reads both
	const securityRead = await repositoryReadContext(TOPIC_IDS.security, OWNER_ID, MAP, "read")
	expect(securityRead.lines).toContain(JSON.stringify({ correction: CORRECTION_NOTE }))
	expect([...securityRead.rejectedPaths]).toEqual([ROUTE_PATH])
})

test("a Security Topic's vote on a shared fact reaches every kind's reads", async () => {
	// a member of the Security Topic down-voted the Performance Topic's product fact with a note. a vote records no Topic
	const rejectedProductFact = toFact({ tag: "product", sourceKind: "performance", status: "rejected" })
	stubJournal([rejectedProductFact, ...MIXED_POOL.slice(1)], [toDownVote(rejectedProductFact.id)])

	// sibling Performance and Quality reads read the note and the rejected path, as the Security read does
	for (const topicKind of ["performance", "quality", "security"] as const) {
		const readContext = await repositoryReadContext(TOPIC_IDS[topicKind], OWNER_ID, MAP, "read")
		expect(readContext.lines).toContain(JSON.stringify({ correction: CORRECTION_NOTE }))
		expect([...readContext.rejectedPaths]).toEqual([ROUTE_PATH])
	}
})

test("a security fact never keeps another Topic's matching claim out", async () => {
	// the security fact holds the identity of the Performance read's query claim
	const queryClaimIdentity = takeawayIdentity({
		tag: "performance",
		text: `${ROUTE_PATH} contains a database query in requireSession.`,
		path: ROUTE_PATH,
		line: 2,
		symbol: "requireSession",
		digest: ROUTE_HASH,
	})
	const sentQueries = stubJournal([toFact({ tag: "security", sourceKind: "security", identity: queryClaimIdentity })])
	await publishRepositoryTakeaways(db, TOPIC_IDS.performance, "abc1234", MAP)
	expect(toWrittenClaims(sentQueries).tags).toEqual(["performance", "product"])

	// a matching fact that the Performance Topic may read still keeps the claim out
	const readableQueries = stubJournal([
		toFact({ tag: "performance", sourceKind: "quality", identity: queryClaimIdentity }),
	])
	await publishRepositoryTakeaways(db, TOPIC_IDS.performance, "abc1234", MAP)
	expect(toWrittenClaims(readableQueries).tags).toEqual(["product"])

	// a matching fact learned under another visibility does not
	const hiddenQueries = stubJournal([
		toFact({ tag: "performance", sourceKind: "quality", identity: queryClaimIdentity, sourceVisibility: "invite" }),
	])
	await publishRepositoryTakeaways(db, TOPIC_IDS.performance, "abc1234", MAP)
	expect(toWrittenClaims(hiddenQueries).tags).toEqual(["performance", "product"])
})

test("the Codebase checklist of another kind shows no security fact", async () => {
	stubJournal(MIXED_POOL)
	expect(await checklistLabels("performance", "security")).toEqual([])
	expect(await checklistLabels("performance")).toEqual(["Performance", "Product", "Quality", "Tech Stack"])
})

test("the Codebase checklist of a Security Topic shows security facts beside the other tags", async () => {
	stubJournal(MIXED_POOL)
	expect(await checklistLabels("security")).toEqual(["Performance", "Product", "Quality", "Security", "Tech Stack"])
	const securityPage = await readRepositoryJournal(TOPIC_IDS.security, OWNER_ID, 1, "security")
	expect(securityPage?.items.map((journalItem) => journalItem.text)).toEqual([
		`Security · a security fact. (${ROUTE_PATH}:1 at abcdef1)`,
	])
})

test("a security fact names the file and the credential loader and never the credential", async () => {
	// the file loads a live-looking key from a literal
	const credentialValue = ["sk", "live", "51Hc0ffee0000credentialvalue"].join("_")
	const repositoryMap = readTestMap(
		new Map([["src/env.ts", `export function loadSecrets() {\n return { stripe: "${credentialValue}" }\n}`]]),
	)
	const sentQueries = stubJournal([])
	await publishRepositoryTakeaways(db, TOPIC_IDS.security, "abc1234", repositoryMap)
	expect(toWrittenClaims(sentQueries).texts).toEqual(["src/env.ts exports loadSecrets, named for a credential loader."])
	expect(JSON.stringify(sentQueries.map(({ values }) => values.map(toPlainSentValue)))).not.toContain(credentialValue)
})
