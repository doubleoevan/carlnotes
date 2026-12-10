import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	type RepositoryTakeawayTag,
	TOPIC_MEMORY_PAGE_SIZE,
	type TopicMemoriesPage,
	type TopicMemoryFeedback,
	toTopicMemoryPageNumber,
} from "@carlnotes/contracts/topicMemories"
import { type DbHandle, db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import {
	repositoryTakeaways as facts,
	inspectionFindings,
	inspectionRepositories,
	inspections,
	repositoryTakeawayFeedback as votes,
} from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns, loadTopicRole } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { PerformanceSite } from "./packageReplacementReviews"
import { repositoryPool, takeawayIdentity, toRepositoryTakeaways } from "./repositoryTakeaways"

// Recompute all ownership boundaries from current rows, including after a transfer or a grant revocation.
async function loadJournalScope(handle: DbHandle, topicId: string): Promise<Scope | null> {
	const [row] = await handle
		.select({
			...gatedTopicColumns,
			inspectionKind: topics.inspectionKind,
			repositoryId: inspectionRepositories.githubRepositoryId,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
		})
		.from(topics)
		.innerJoin(
			inspectionRepositories,
			and(eq(topics.id, inspectionRepositories.topicId), eq(topics.ownerId, inspectionRepositories.ownerId)),
		)
		.where(eq(topics.id, topicId))
	if (!row?.inspectionKind || (row.repositoryVisibility !== "public" && row.visibility === "public")) {
		return null
	}
	return { ...row, inspectionKind: row.inspectionKind, pool: repositoryPool(row.ownerId, row.teamId, row.repositoryId) }
}
type Scope = Pick<typeof topics.$inferSelect, "id" | "ownerId" | "teamId" | "visibility"> & {
	inspectionKind: NonNullable<typeof topics.$inferSelect.inspectionKind>
	repositoryId: number
	repositoryVisibility: string
	pool: string
}
async function lockJournal(handle: DbHandle, pool: string): Promise<void> {
	await handle.execute(sql`select pg_advisory_xact_lock(hashtextextended(${pool}, 0))`)
}

// Only completed inspections may publish facts. Retain a tombstone when a correction rejects the claim.
export async function publishRepositoryTakeaways(
	handle: DbHandle,
	topicId: string,
	commitSha: string,
	map: InspectionRepositoryMap,
	inspectionPackageChanges?: InspectionPackageChange[] | null,
): Promise<void> {
	const scope = await loadJournalScope(handle, topicId)
	if (!scope) {
		return
	}
	await lockJournal(handle, scope.pool)
	// Both source inspections publish route facts. A Tech Stack read only replaces package evidence.
	const tags =
		scope.inspectionKind === "upgrades"
			? ([scope.inspectionKind] as const)
			: (["product", scope.inspectionKind] as const)
	const current = await handle
		.select()
		.from(facts)
		.where(and(eq(facts.pool, scope.pool), inArray(facts.tag, [...tags])))
	const claims = scope.inspectionKind === "upgrades" ? [] : toRepositoryTakeaways(map.files, scope.inspectionKind)
	appendPackageChangeFacts(claims, map, inspectionPackageChanges)
	const pendingTakeawaysByIdentity = new Map(claims.slice(0, 100).map((fact) => [takeawayIdentity(fact), fact]))
	const stale: string[] = []
	for (const prior of current) {
		if (prior.status === "outdated") {
			continue
		}
		if (prior.status === "rejected" || prior.sourceTopicId !== topicId) {
			pendingTakeawaysByIdentity.delete(prior.identity)
			continue
		}
		const match = pendingTakeawaysByIdentity.get(prior.identity)
		if (match && match.digest === prior.evidence.digest && prior.sourceVisibility === scope.visibility) {
			pendingTakeawaysByIdentity.delete(prior.identity)
		} else {
			stale.push(prior.id)
		}
	}
	if (stale.length) {
		await handle
			.update(facts)
			.set({ status: "outdated", outdatedAt: new Date(), outdatedSha: commitSha, version: sql`${facts.version}+1` })
			.where(inArray(facts.id, stale))
	}
	if (pendingTakeawaysByIdentity.size) {
		await handle.insert(facts).values(
			[...pendingTakeawaysByIdentity].map(([identity, { tag, ...evidence }]) => ({
				sourceTopicId: topicId,
				sourceVisibility: scope.visibility,
				learnedSha: commitSha,
				pool: scope.pool,
				tag,
				identity,
				evidence,
			})),
		)
	}
}

// Recheck every source before decrypting. A restricted source never contributes to a wider destination.
async function readableSources(handle: DbHandle, destination: Scope, userId: string | null): Promise<string[]> {
	const rows = await handle
		.select({ id: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(
			and(
				eq(inspectionRepositories.githubRepositoryId, destination.repositoryId),
				eq(inspectionRepositories.ownerId, destination.ownerId),
			),
		)
	const sources: string[] = []
	for (const row of rows) {
		const source = await loadJournalScope(handle, row.id)
		if (!source || source.pool !== destination.pool || source.visibility !== destination.visibility) {
			continue
		}
		if (await isAllowed(userId, "topic:view", source)) {
			sources.push(source.id)
		}
	}
	return sources
}

/** Match only open Performance evidence at this commit in the same authorized repository pool. */
export async function performanceSites(
	topicId: string,
	ownerId: string,
	commitSha: string,
): Promise<PerformanceSite[]> {
	// Resolve current ownership, team and visibility before selecting any encrypted location.
	const scope = await loadJournalScope(db, topicId)
	if (
		!scope ||
		scope.ownerId !== ownerId ||
		scope.inspectionKind !== "upgrades" ||
		!(await isAllowed(ownerId, "topic:view", scope))
	) {
		return []
	}
	const sources = await readableSources(db, scope, ownerId)
	if (!sources.length) {
		return []
	}
	// Match the latest successful Performance Inspection to this commit.
	const [latestPerformanceInspection] = await db
		.select({ id: inspections.id, commit: inspections.commitSha, topicId: inspections.topicId })
		.from(inspections)
		.where(
			and(
				inArray(inspections.topicId, sources),
				eq(inspections.ownerId, ownerId),
				eq(inspections.inspectionKind, "performance"),
				eq(inspections.status, "succeeded"),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	if (!latestPerformanceInspection?.topicId || latestPerformanceInspection.commit !== commitSha) {
		return []
	}
	return db
		.select({ filePath: inspectionFindings.filePath, line: inspectionFindings.focusLine })
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, latestPerformanceInspection.topicId),
				eq(inspectionFindings.lastSeenInspectionId, latestPerformanceInspection.id),
				eq(inspectionFindings.lastSeenCommitSha, commitSha),
				eq(inspectionFindings.isNotInspected, false),
				inArray(inspectionFindings.status, ["open", "reopened"]),
			),
		)
}

async function eligibleFacts(
	handle: DbHandle,
	scope: Scope,
	userId: string | null,
	statuses: ("active" | "rejected")[] = ["active"],
): Promise<(typeof facts.$inferSelect)[]> {
	const sources = await readableSources(handle, scope, userId)
	if (!sources.length) {
		return []
	}
	return handle
		.select()
		.from(facts)
		.where(
			and(
				eq(facts.pool, scope.pool),
				inArray(facts.status, statuses),
				eq(facts.sourceVisibility, scope.visibility),
				inArray(facts.sourceTopicId, sources),
				// Security claims are never inputs to these reads or scripts.
				inArray(facts.tag, ["performance", "product", "upgrades", "quality"]),
			),
		)
		.orderBy(desc(facts.createdAt), desc(facts.id))
}

// Resolve audience and current evidence before ranking. Never reuse rendered Journal text across reads.
export async function repositoryReadContext(
	topicId: string,
	ownerId: string,
	map: InspectionRepositoryMap,
	purpose: "read" | "script",
): Promise<{ lines: string[]; rejectedPaths: Set<string>; rankScope?: string }> {
	const empty = { lines: [], rejectedPaths: new Set<string>() }
	const scope = await loadJournalScope(db, topicId)
	if (!scope || scope.ownerId !== ownerId || !(await isAllowed(ownerId, "topic:view", scope))) {
		return empty
	}
	const files = new Map(map.files.map((file) => [file.path, file.hash]))
	const statuses = purpose === "read" ? (["active", "rejected"] as const) : (["active"] as const)
	const available = (await eligibleFacts(db, scope, ownerId, [...statuses])).filter((f) => files.has(f.evidence.path))
	if (!available.length) {
		return { ...empty, rankScope: JSON.stringify([scope.pool, scope.visibility]) }
	}
	const feedback = await db
		.select()
		.from(votes)
		.where(
			inArray(
				votes.takeawayId,
				available.map((f) => f.id),
			),
		)
		.orderBy(desc(votes.version))
	const positive = new Set<string>()
	const seen = new Set<string>()
	const corrections: string[] = []
	const rejected = new Set(available.filter((f) => f.status === "rejected").map((f) => f.id))
	for (const vote of feedback) {
		const actor = `${vote.takeawayId}:${vote.userId}`
		if (seen.has(actor)) {
			continue
		}
		seen.add(actor)
		if (vote.rating === "up") {
			positive.add(vote.takeawayId)
		}
		if (vote.rating === "down" && vote.note && rejected.has(vote.takeawayId) && purpose === "read") {
			corrections.push(JSON.stringify({ correction: vote.note.slice(0, 800) }))
		}
	}
	const active = available.filter((f) => f.status === "active" && files.get(f.evidence.path) === f.evidence.digest)
	active.sort((a, b) => Number(positive.has(b.id)) - Number(positive.has(a.id)))
	const evidence = active
		.slice(0, 30)
		.map(({ tag, evidence: { text, path, line } }) => JSON.stringify({ tag, text, path, line }))
	return {
		// Even a correction outside the prompt window invalidates prior scores.
		rankScope: JSON.stringify([
			scope.pool,
			scope.visibility,
			available.map(({ id, version, sourceTopicId }) => [id, version, sourceTopicId]),
		]),
		lines: [...corrections.slice(0, 10), ...evidence],
		rejectedPaths: new Set(available.filter((f) => rejected.has(f.id)).map((f) => f.evidence.path)),
	}
}

export async function repositoryBackground(
	topicId: string,
	ownerId: string,
	map: InspectionRepositoryMap,
	purpose: "read" | "script",
): Promise<string[]> {
	return (await repositoryReadContext(topicId, ownerId, map, purpose)).lines
}

export async function scriptJournalBackground(
	inspectionId: string,
	topicId: string,
	ownerId: string,
): Promise<string[]> {
	const [row] = await db
		.select({ evidence: inspections.readEvidence, inspectionPackageChanges: inspections.inspectionPackageChanges })
		.from(inspections)
		.where(and(eq(inspections.id, inspectionId), eq(inspections.ownerId, ownerId), eq(inspections.topicId, topicId)))
	const map = (row?.evidence as { map?: InspectionRepositoryMap } | null)?.map
	if (!row || !map) {
		return []
	}
	// Read only material the current ownership pool still permits.
	const context = await repositoryReadContext(topicId, ownerId, map, "script")
	if (!row.inspectionPackageChanges || !context.rankScope) {
		return context.lines
	}
	const scope = JSON.stringify({
		packagesWithEvidence: new Set(row.inspectionPackageChanges.rows.map((entry) => entry.packageName)).size,
		partialCoverage: row.inspectionPackageChanges.incomplete,
	})
	return [scope, ...context.lines]
}

const journalTagLabels = {
	product: "Product",
	performance: "Performance",
	quality: "Quality",
	upgrades: "Tech Stack",
	security: "Security",
} as const
export async function readRepositoryJournal(
	topicId: string,
	userId: string | null,
	page: number,
	tag?: RepositoryTakeawayTag | RepositoryTakeawayTag[],
): Promise<TopicMemoriesPage | null> {
	const scope = await loadJournalScope(db, topicId)
	if (!scope || !(await isAllowed(userId, "topic:view", scope))) {
		return null
	}
	const available = await eligibleFacts(db, scope, userId)
	const tags = typeof tag === "string" ? [tag] : tag
	const visible = available.filter((fact) => !tags || tags.includes(fact.tag))
	const feedback = visible.length
		? await db
				.select()
				.from(votes)
				.where(
					inArray(
						votes.takeawayId,
						visible.map((f) => f.id),
					),
				)
				.orderBy(votes.version)
		: []
	const latest = new Map(feedback.map((vote) => [`${vote.takeawayId}:${vote.userId}`, vote]))
	const preferred = new Set([...latest.values()].filter((v) => v.rating === "up").map((v) => v.takeawayId))
	visible.sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)))
	const pageCount = Math.ceil(visible.length / TOPIC_MEMORY_PAGE_SIZE)
	const start = (toTopicMemoryPageNumber(page, pageCount) - 1) * TOPIC_MEMORY_PAGE_SIZE
	const canRate = !!userId && !!(await loadTopicRole({ userId, topic: scope, handle: db }))
	const items = visible.slice(start, start + TOPIC_MEMORY_PAGE_SIZE).map((fact) => {
		const own = latest.get(`${fact.id}:${userId}`)
		return {
			id: fact.id,
			kind: "fact" as const,
			text: `${journalTagLabels[fact.tag]} · ${fact.evidence.text} (${fact.evidence.path}:${fact.evidence.line} at ${fact.learnedSha.slice(0, 7)})`,
			firstScanAt: fact.createdAt.toISOString(),
			episodeNumber: null,
			rating: own?.rating ?? null,
			note: own?.note ?? null,
		}
	})
	return { items, pageCount, canRate }
}

export async function rateRepositoryTakeaway(
	topicId: string,
	userId: string,
	takeawayId: string,
	feedback: TopicMemoryFeedback,
): Promise<boolean> {
	return db.transaction(async (tx) => {
		const scope = await loadJournalScope(tx, topicId)
		if (!scope) {
			return false
		}
		await lockJournal(tx, scope.pool)
		const current = await loadJournalScope(tx, topicId)
		if (
			!current ||
			current.pool !== scope.pool ||
			!(await loadTopicRole({ userId, topic: current, handle: tx })) ||
			!(await isAllowed(userId, "topic:view", current))
		) {
			return false
		}
		const fact = (await eligibleFacts(tx, current, userId)).find((row) => row.id === takeawayId)
		if (!fact) {
			return false
		}
		const version = fact.version + 1
		await tx.insert(votes).values({ takeawayId, userId, version, rating: feedback.rating, note: feedback.note || null })
		await tx
			.update(facts)
			.set({ version, status: feedback.rating === "down" ? "rejected" : "active" })
			.where(eq(facts.id, takeawayId))
		return true
	})
}

function appendPackageChangeFacts(
	claims: ReturnType<typeof toRepositoryTakeaways>,
	map: InspectionRepositoryMap,
	inspectionPackageChanges?: InspectionPackageChange[] | null,
): void {
	const hashes = new Map(map.files.map((file) => [file.path, file.hash]))
	for (const row of inspectionPackageChanges ?? []) {
		for (const site of row.packageCallSites) {
			const digest = hashes.get(site.filePath)
			if (!digest || !/^[-\w./@+]+$/.test(site.filePath)) {
				continue
			}
			const text = `${site.filePath} calls ${site.api} from ${row.packageName}.`
			if (text.length <= 400) {
				claims.push({ tag: "upgrades", text, path: site.filePath, line: site.line, symbol: site.symbolName, digest })
			}
		}
	}
}
