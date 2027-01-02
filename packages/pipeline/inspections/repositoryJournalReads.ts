// the reads of an inspection Topic's repository journal: the facts and corrections an inspection read and a script
// include, the Performance sites a Tech Stack read matches, and the Codebase checklist page with each reader's own vote
import {
	type RepositoryTakeawayTag,
	TOPIC_MEMORY_PAGE_SIZE,
	type TopicMemoriesPage,
	toTopicMemoryPageNumber,
} from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { inspectionFindings, inspections, repositoryTakeawayFeedback as votes } from "@carlnotes/db/schema/inspections"
import { loadTopicRole } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, inArray } from "drizzle-orm"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { PerformanceSite } from "./packageReplacementReviews"
import { eligibleFacts, loadJournalScope, readableSources } from "./repositoryJournalScope"

// the label that leads each fact in the Codebase checklist
const journalTagLabels = {
	product: "Product",
	performance: "Performance",
	quality: "Quality",
	upgrades: "Tech Stack",
	security: "Security",
} as const

/** Match only open Performance evidence at this commit in the same authorized repository pool. */
export async function performanceSites(
	topicId: string,
	ownerId: string,
	commitSha: string,
): Promise<PerformanceSite[]> {
	// Resolve current ownership, team and visibility before selecting any encrypted location.
	const journalScope = await loadJournalScope(db, topicId)
	// read only for the owner of a Tech Stack Topic that the owner may view
	if (
		!journalScope ||
		journalScope.ownerId !== ownerId ||
		journalScope.inspectionKind !== "upgrades" ||
		!(await isAllowed(ownerId, "topic:view", journalScope))
	) {
		return []
	}
	// read only the sources that the owner may read
	const sourceTopicIds = await readableSources(db, journalScope, ownerId)
	if (!sourceTopicIds.length) {
		return []
	}
	// Match the latest successful Performance Inspection to this commit, no matter who paid for the Inspection.
	const [latestPerformanceInspection] = await db
		.select({ id: inspections.id, commit: inspections.commitSha, topicId: inspections.topicId })
		.from(inspections)
		.where(
			and(
				inArray(inspections.topicId, sourceTopicIds),
				eq(inspections.inspectionKind, "performance"),
				eq(inspections.status, "succeeded"),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	// return that Inspection's open findings at this commit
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

// Resolve audience and current evidence before ranking. Never reuse rendered Journal text across reads.
export async function repositoryReadContext(
	topicId: string,
	ownerId: string,
	repositoryMap: InspectionRepositoryMap,
	readPurpose: "read" | "script",
): Promise<{ lines: string[]; rejectedPaths: Set<string>; rankScope?: string }> {
	// read nothing for anyone but the owner of a Topic they may view
	const emptyReadContext = { lines: [], rejectedPaths: new Set<string>() }
	const journalScope = await loadJournalScope(db, topicId)
	if (!journalScope || journalScope.ownerId !== ownerId || !(await isAllowed(ownerId, "topic:view", journalScope))) {
		return emptyReadContext
	}
	// keep the facts that cite a file in this read. A read also includes rejected facts.
	const fileHashesByPath = new Map(
		repositoryMap.files.map((repositoryMapFile) => [repositoryMapFile.path, repositoryMapFile.hash]),
	)
	const journalFactStatuses = readPurpose === "read" ? (["active", "rejected"] as const) : (["active"] as const)
	const readableJournalFacts = (await eligibleFacts(db, journalScope, ownerId, [...journalFactStatuses])).filter(
		(journalFact) => fileHashesByPath.has(journalFact.evidence.path),
	)
	if (!readableJournalFacts.length) {
		return { ...emptyReadContext, rankScope: JSON.stringify([journalScope.pool, journalScope.visibility]) }
	}
	// read each rater's latest vote on those facts
	const journalFactVotes = await db
		.select()
		.from(votes)
		.where(
			inArray(
				votes.takeawayId,
				readableJournalFacts.map((journalFact) => journalFact.id),
			),
		)
		.orderBy(desc(votes.version))
	// collect the up-voted facts and a read's corrections on rejected facts
	const upVotedJournalFactIds = new Set<string>()
	const seenRaterKeys = new Set<string>()
	const correctionLines: string[] = []
	const rejectedJournalFactIds = new Set(
		readableJournalFacts.filter((journalFact) => journalFact.status === "rejected").map((f) => f.id),
	)
	for (const journalFactVote of journalFactVotes) {
		// count only each rater's latest vote
		const raterKey = `${journalFactVote.takeawayId}:${journalFactVote.userId}`
		if (seenRaterKeys.has(raterKey)) {
			continue
		}
		seenRaterKeys.add(raterKey)
		// note an up-vote
		if (journalFactVote.rating === "up") {
			upVotedJournalFactIds.add(journalFactVote.takeawayId)
		}

		// keep a read's correction from a down-vote's note on a rejected fact
		const isReadCorrection =
			journalFactVote.rating === "down" &&
			rejectedJournalFactIds.has(journalFactVote.takeawayId) &&
			readPurpose === "read"
		if (isReadCorrection && journalFactVote.note) {
			correctionLines.push(JSON.stringify({ correction: journalFactVote.note.slice(0, 800) }))
		}
	}
	// list the active facts whose file is unchanged, up-voted first
	const activeJournalFacts = readableJournalFacts.filter(
		(journalFact) =>
			journalFact.status === "active" &&
			fileHashesByPath.get(journalFact.evidence.path) === journalFact.evidence.digest,
	)
	activeJournalFacts.sort(
		(firstJournalFact, secondJournalFact) =>
			Number(upVotedJournalFactIds.has(secondJournalFact.id)) - Number(upVotedJournalFactIds.has(firstJournalFact.id)),
	)
	const evidenceLines = activeJournalFacts
		.slice(0, 30)
		.map(({ tag, evidence: { text, path, line } }) => JSON.stringify({ tag, text, path, line }))
	return {
		// Even a correction outside the prompt window invalidates prior scores.
		rankScope: JSON.stringify([
			journalScope.pool,
			journalScope.visibility,
			readableJournalFacts.map(({ id, version, sourceTopicId }) => [id, version, sourceTopicId]),
		]),
		lines: [...correctionLines.slice(0, 10), ...evidenceLines],
		rejectedPaths: new Set(
			readableJournalFacts
				.filter((journalFact) => rejectedJournalFactIds.has(journalFact.id))
				.map((f) => f.evidence.path),
		),
	}
}

export async function repositoryBackground(
	topicId: string,
	ownerId: string,
	repositoryMap: InspectionRepositoryMap,
	readPurpose: "read" | "script",
): Promise<string[]> {
	return (await repositoryReadContext(topicId, ownerId, repositoryMap, readPurpose)).lines
}

export async function scriptJournalBackground(
	inspectionId: string,
	topicId: string,
	billedUserId: string,
): Promise<string[]> {
	// load the Inspection's repository map and package changes
	const [inspectionRow] = await db
		.select({ evidence: inspections.readEvidence, inspectionPackageChanges: inspections.inspectionPackageChanges })
		.from(inspections)
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.billedUserId, billedUserId),
				eq(inspections.topicId, topicId),
			),
		)
	const repositoryMap = (inspectionRow?.evidence as { map?: InspectionRepositoryMap } | null)?.map
	if (!inspectionRow || !repositoryMap) {
		return []
	}
	// Read only material the current ownership pool still permits.
	const readContext = await repositoryReadContext(topicId, billedUserId, repositoryMap, "script")
	if (!inspectionRow.inspectionPackageChanges || !readContext.rankScope) {
		return readContext.lines
	}
	// lead with the package evidence coverage
	const coverageLine = JSON.stringify({
		packagesWithEvidence: new Set(
			inspectionRow.inspectionPackageChanges.rows.map((packageChange) => packageChange.packageName),
		).size,
		partialCoverage: inspectionRow.inspectionPackageChanges.incomplete,
	})
	return [coverageLine, ...readContext.lines]
}

/**
 * Returns a page of the facts that the user may read, filtered by tag. Only a Security Topic shows security facts.
 */
export async function readRepositoryJournal(
	topicId: string,
	userId: string | null,
	pageNumber: number,
	journalFactTag?: RepositoryTakeawayTag | RepositoryTakeawayTag[],
): Promise<TopicMemoriesPage | null> {
	const journalScope = await loadJournalScope(db, topicId)
	if (!journalScope || !(await isAllowed(userId, "topic:view", journalScope))) {
		return null
	}
	// keep the readable facts with a chosen tag
	const readableJournalFacts = await eligibleFacts(db, journalScope, userId)
	const chosenTags = typeof journalFactTag === "string" ? [journalFactTag] : journalFactTag
	const visibleJournalFacts = readableJournalFacts.filter(
		(journalFact) => !chosenTags || chosenTags.includes(journalFact.tag),
	)
	// read the votes on those facts, oldest first
	const journalFactVotes = visibleJournalFacts.length
		? await db
				.select()
				.from(votes)
				.where(
					inArray(
						votes.takeawayId,
						visibleJournalFacts.map((journalFact) => journalFact.id),
					),
				)
				.orderBy(votes.version)
		: []
	// put the facts with a latest up-vote first
	const latestVotesByRater = new Map(
		journalFactVotes.map((journalFactVote) => [
			`${journalFactVote.takeawayId}:${journalFactVote.userId}`,
			journalFactVote,
		]),
	)
	const upVotedJournalFactIds = new Set(
		[...latestVotesByRater.values()]
			.filter((journalFactVote) => journalFactVote.rating === "up")
			.map((v) => v.takeawayId),
	)
	visibleJournalFacts.sort(
		(firstJournalFact, secondJournalFact) =>
			Number(upVotedJournalFactIds.has(secondJournalFact.id)) - Number(upVotedJournalFactIds.has(firstJournalFact.id)),
	)
	// show the page with the viewer's own vote on each fact
	const pageCount = Math.ceil(visibleJournalFacts.length / TOPIC_MEMORY_PAGE_SIZE)
	const pageStartIndex = (toTopicMemoryPageNumber(pageNumber, pageCount) - 1) * TOPIC_MEMORY_PAGE_SIZE
	const canRate = !!userId && !!(await loadTopicRole({ userId, topic: journalScope, handle: db }))
	const journalItems = visibleJournalFacts
		.slice(pageStartIndex, pageStartIndex + TOPIC_MEMORY_PAGE_SIZE)
		.map((journalFact) => {
			const userVote = latestVotesByRater.get(`${journalFact.id}:${userId}`)
			return {
				id: journalFact.id,
				kind: "fact" as const,
				text: `${journalTagLabels[journalFact.tag]} · ${journalFact.evidence.text} (${journalFact.evidence.path}:${journalFact.evidence.line} at ${journalFact.learnedSha.slice(0, 7)})`,
				firstScanAt: journalFact.createdAt.toISOString(),
				episodeNumber: null,
				rating: userVote?.rating ?? null,
				note: userVote?.note ?? null,
			}
		})
	return { items: journalItems, pageCount, canRate }
}
