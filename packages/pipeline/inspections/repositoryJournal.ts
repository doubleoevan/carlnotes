// the writes of an inspection Topic's repository journal: the facts an inspection read publishes, and a reader's vote
// on a fact, each under the pool's lock
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { RepositoryTakeawayTag, TopicMemoryFeedback } from "@carlnotes/contracts/topicMemories"
import { type DbHandle, db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { journalPathSignature } from "@carlnotes/db/journalPaths"
import {
	repositoryTakeaways as facts,
	repositoryTakeawayFeedback as votes,
} from "@carlnotes/db/schema/inspectionFieldNotes"
import { loadTopicRole } from "@carlnotes/db/topicPermissions"
import { and, eq, inArray, ne, sql } from "drizzle-orm"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import {
	eligibleFacts,
	type JournalScope,
	loadJournalScope,
	lockJournal,
	readableSources,
} from "./repositoryJournalScope"
import { takeawayIdentity, toRepositoryTakeaways } from "./repositoryTakeaways"

// the tags each kind publishes. Performance and Quality also publish route facts, and Security publishes only its own.
const publishedTags = {
	performance: ["product", "performance"],
	quality: ["product", "quality"],
	upgrades: ["upgrades"],
	security: ["security"],
} as const satisfies Record<JournalScope["inspectionKind"], readonly RepositoryTakeawayTag[]>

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
	// read the facts of the tags that this kind publishes
	const publishedKindTags = publishedTags[scope.inspectionKind]
	const current = await handle
		.select()
		.from(facts)
		.where(and(eq(facts.pool, scope.pool), inArray(facts.tag, [...publishedKindTags]), ne(facts.status, "outdated")))
	// derive this read's claims. A Tech Stack read only replaces package evidence.
	const claims = scope.inspectionKind === "upgrades" ? [] : toRepositoryTakeaways(map.files, scope.inspectionKind)
	appendPackageChangeFacts(claims, map, inspectionPackageChanges)
	const pendingTakeawaysByIdentity = new Map(claims.slice(0, 100).map((fact) => [takeawayIdentity(fact), fact]))
	// compare each earlier fact with the claims, reading as the owner
	const readableSourceIds = new Set(await readableSources(handle, scope, scope.ownerId))
	const staleJournalFactIds = toStaleFactIds({
		priorFacts: current,
		pendingTakeawaysByIdentity,
		scope,
		readableSourceIds,
	})
	// outdate the changed facts
	if (staleJournalFactIds.length) {
		await handle
			.update(facts)
			.set({ status: "outdated", outdatedAt: new Date(), outdatedSha: commitSha, version: sql`${facts.version}+1` })
			.where(inArray(facts.id, staleJournalFactIds))
	}
	// write the new claims
	if (pendingTakeawaysByIdentity.size) {
		await handle.insert(facts).values(
			[...pendingTakeawaysByIdentity].map(([identity, { tag, ...evidence }]) => ({
				sourceTopicId: topicId,
				sourceVisibility: scope.visibility,
				learnedSha: commitSha,
				pool: scope.pool,
				tag,
				identity,
				pathSignature: journalPathSignature(scope.pool, evidence.path),
				evidence,
			})),
		)
	}
}

// Drop each pending claim that an earlier fact already holds, and return the ids of this Topic's changed facts.
function toStaleFactIds({
	priorFacts,
	pendingTakeawaysByIdentity,
	scope: journalScope,
	readableSourceIds,
}: {
	priorFacts: (typeof facts.$inferSelect)[]
	pendingTakeawaysByIdentity: Map<string, { digest: string }>
	scope: JournalScope
	readableSourceIds: Set<string>
}): string[] {
	// Compare the current facts with the pending claims.
	const staleJournalFactIds: string[] = []
	for (const priorJournalFact of priorFacts) {
		// another Topic's fact keeps a duplicate claim out only if this Topic may read it
		if (priorJournalFact.sourceTopicId !== journalScope.id) {
			const isReadableFact =
				readableSourceIds.has(priorJournalFact.sourceTopicId) &&
				priorJournalFact.sourceVisibility === journalScope.visibility

			// drop the claim that a readable fact already holds
			if (isReadableFact) {
				pendingTakeawaysByIdentity.delete(priorJournalFact.identity)
			}
			continue
		}
		// a rejected fact of this Topic keeps its claim out
		if (priorJournalFact.status === "rejected") {
			pendingTakeawaysByIdentity.delete(priorJournalFact.identity)
			continue
		}
		// whether the pending claim matches the fact, unchanged and in this visibility
		const matchingPendingTakeaway = pendingTakeawaysByIdentity.get(priorJournalFact.identity)
		const isUnchangedFact =
			!!matchingPendingTakeaway &&
			matchingPendingTakeaway.digest === priorJournalFact.evidence.digest &&
			priorJournalFact.sourceVisibility === journalScope.visibility

		// keep an unchanged fact and outdate a changed one
		if (isUnchangedFact) {
			pendingTakeawaysByIdentity.delete(priorJournalFact.identity)
		} else {
			staleJournalFactIds.push(priorJournalFact.id)
		}
	}
	// return the changed facts of this Topic
	return staleJournalFactIds
}

export async function rateRepositoryTakeaway(
	topicId: string,
	userId: string,
	takeawayId: string,
	feedback: TopicMemoryFeedback,
): Promise<boolean> {
	return db.transaction(async (tx) => {
		// lock the pool of the Topic's scope
		const scope = await loadJournalScope(tx, topicId)
		if (!scope) {
			return false
		}
		await lockJournal(tx, scope.pool)
		// recheck the scope under the lock
		const current = await loadJournalScope(tx, topicId)
		// refuse a changed pool, or a rater without a role on the Topic or a view of it
		if (
			!current ||
			current.pool !== scope.pool ||
			!(await loadTopicRole({ userId, topic: current, handle: tx })) ||
			!(await isAllowed(userId, "topic:view", current))
		) {
			return false
		}
		// rate only a fact that the rater may read
		const [fact] = await eligibleFacts(tx, current, userId, { takeawayId, limit: 1 })
		if (!fact) {
			return false
		}
		// save the vote
		const version = fact.version + 1
		await tx.insert(votes).values({ takeawayId, userId, version, rating: feedback.rating, note: feedback.note || null })
		// set the fact's status from the vote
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
			// skip a call site in a file outside the map or with a path a claim cannot cite
			const digest = hashes.get(site.filePath)
			if (!digest || !/^[-\w./@+]+$/.test(site.filePath)) {
				continue
			}
			// cite the call as a Tech Stack fact
			const text = `${site.filePath} calls ${site.api} from ${row.packageName}.`
			if (text.length <= 400) {
				claims.push({ tag: "upgrades", text, path: site.filePath, line: site.line, symbol: site.symbolName, digest })
			}
		}
	}
}
