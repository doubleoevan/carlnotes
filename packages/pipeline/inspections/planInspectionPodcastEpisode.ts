// an Inspection's podcast episode plan: a chapter for each finding the comparison left open or reopened in chapter
// order up to the limits, or the architecture chapter alone if no finding is left to narrate, with what the cold open,
// the chapters' background, and the sign-off say. it reads no podcast cutoff and no podcast switch
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingCounts, InspectionFindingImpact } from "@carlnotes/contracts/inspectionFindings"
import {
	INSPECTION_KINDS,
	INSPECTION_TOP_FINDING_COUNT,
	type InspectionTrigger,
} from "@carlnotes/contracts/inspections"
import { type DbHandle, db } from "@carlnotes/db"
import { inspectionFindings, inspectionReportedFindings, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import type { SpeechTier } from "@carlnotes/models/budget"
import { podcastEpisodeSpeechModel } from "@carlnotes/server/podcastEpisodeSettings"
import { and, asc, count, desc, eq, inArray, ne, or, type SQL } from "drizzle-orm"
import { readInspectionStep } from "./inspectionCost"
import { type ChapterOrderInspectionFinding, toChapterOrderedInspectionFindings } from "./inspectionEmailContent"
import { loadPinnedInspection, type PinnedInspectionRow, toPinnedCheckpointStore } from "./inspectionStages"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { measureRepository } from "./measureRepository"
import type { RiskPlace } from "./readInspectionArchitecture"

// the limits of one inspection podcast episode: its planned chapter minutes, which leave out the theme cues, and its
// finding chapters, one for each of the Topic's top findings
const MAX_PLANNED_MINUTES = 150
const MAX_INSPECTION_FINDING_CHAPTERS = INSPECTION_TOP_FINDING_COUNT

// a finding chapter's minutes by its finding's impact, inside 2 to 5
const INSPECTION_FINDING_CHAPTER_MINUTES: Record<InspectionFindingImpact, number> = { high: 5, medium: 3, low: 2 }

// one planned chapter, with its minutes. a finding chapter names its Inspection Finding, and the architecture chapter
// is planned only if no finding is left to narrate, because a podcast episode records at least one chapter
export type PlannedInspectionChapter =
	| { chapterKind: "architecture"; minutes: number }
	| { chapterKind: "finding"; minutes: number; inspectionFindingId: string }

// the plan. the chapters in order, the comparison's counts for the cold open, null on the Topic's first inspection
// podcast episode, the modules left out that the cold open names, the risk places the chapters hold as background, the
// dismissed findings the sign-off mentions, and how many findings got no chapter
export type InspectionPodcastEpisodePlan = {
	chapters: PlannedInspectionChapter[]
	counts: InspectionFindingCounts | null
	leftOutModulePaths: string[]
	riskPlaces: RiskPlace[]
	dismissedMentionFindingIds: string[]
	leftOutFindingCount: number
}

// a planned inspection podcast episode: its row, its Topic, the owner it bills, its speech tier, and its plan
export type PlannedInspectionPodcastEpisode = {
	podcastEpisodeId: string
	topicId: string
	billedUserId: string
	speechTier: SpeechTier
	plan: InspectionPodcastEpisodePlan
}

// one Inspection Finding as the plan reads it
export type PlanInspectionFinding = ChapterOrderInspectionFinding & { inspectionFindingId: string }

// what the plan is built from: the kind, the Topic's findings, the counts, the modules left out, and the risk places
export type ToInspectionPodcastEpisodePlanOptions = {
	readMode?: "incremental" | "full"
	inspectionKind: InspectionKind
	inspectionFindings: PlanInspectionFinding[]
	dismissedMentionFindingIds: string[]
	// what the cold open names
	counts: InspectionFindingCounts | null
	leftOutModulePaths: string[]
	riskPlaces: RiskPlace[]
}

/**
 * Returns the plan of an inspection podcast episode: a finding chapter for each finding in chapter order until the next
 * would pass 150 planned minutes or 30 finding chapters, or the architecture chapter at the kind's longest if no
 * finding is left to narrate.
 */
export function toInspectionPodcastEpisodePlan({
	readMode,
	inspectionKind,
	inspectionFindings,
	dismissedMentionFindingIds,
	counts,
	leftOutModulePaths,
	riskPlaces,
}: ToInspectionPodcastEpisodePlanOptions): InspectionPodcastEpisodePlan {
	// add finding chapters in order. a Tech Stack or Security read, or an incremental one, with no new or reopened
	// finding is quiet and replays no earlier finding
	const quiet =
		(inspectionKind === "upgrades" || inspectionKind === "security" || readMode === "incremental") &&
		counts?.newCount === 0 &&
		counts.reopenedCount === 0
	const orderedInspectionFindings = quiet ? [] : toChapterOrderedInspectionFindings(inspectionFindings)
	const inspectionFindingChapters: PlannedInspectionChapter[] = []
	let plannedMinutes = 0
	for (const { inspectionFindingId, impact } of orderedInspectionFindings) {
		// a chapter that would pass either limit ends the list
		const minutes = INSPECTION_FINDING_CHAPTER_MINUTES[impact]
		if (
			plannedMinutes + minutes > MAX_PLANNED_MINUTES ||
			inspectionFindingChapters.length >= MAX_INSPECTION_FINDING_CHAPTERS
		) {
			break
		}

		// keep the chapter and count its minutes
		inspectionFindingChapters.push({ chapterKind: "finding", minutes, inspectionFindingId })
		plannedMinutes += minutes
	}

	// the finding chapters in listening order, or the architecture chapter alone, and what the cold open, the
	// background, and the sign-off say
	const architectureChapter = {
		chapterKind: "architecture" as const,
		minutes: quiet || inspectionKind !== "performance" ? 1 : INSPECTION_KINDS[inspectionKind].architectureMinutes.max,
	}
	const chapters = inspectionFindingChapters.length ? inspectionFindingChapters : [architectureChapter]
	const leftOutFindingCount = orderedInspectionFindings.length - inspectionFindingChapters.length
	return { chapters, counts, leftOutModulePaths, riskPlaces, dismissedMentionFindingIds, leftOutFindingCount }
}

/**
 * Plans an Inspection's podcast episode and writes its row as an inspection podcast episode that is never short,
 * whatever the Topic's podcast switch and the owner's podcast cutoffs hold. A retry returns the row it already wrote.
 */
export async function planInspectionPodcastEpisode(
	inspectionId: string,
	fromStoredReport = false,
): Promise<PlannedInspectionPodcastEpisode> {
	// the pinned Inspection, its trigger and counts, and the plan's inputs
	const pinned = await loadPinnedInspection(inspectionId)
	const [inspectionRow] = await db
		.select({ trigger: inspections.trigger, findingCounts: inspections.findingCounts })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	const [planInspectionFindings, isTopicFirst, checkpoint, leftOutModulePaths] = await Promise.all([
		loadPlanInspectionFindings(pinned, fromStoredReport),
		isTopicFirstInspectionPodcastEpisode(pinned.topicId, inspectionId),
		toPinnedCheckpointStore(pinned, 0)
			.read()
			.catch(() => null),
		fromStoredReport ? [] : loadLeftOutModulePaths(pinned).catch(() => []),
	])

	// the plan, with the counts only after the Topic's first inspection podcast episode
	const plan = toInspectionPodcastEpisodePlan({
		readMode: pinned.readMode,
		inspectionKind: pinned.inspectionKind,
		inspectionFindings: planInspectionFindings.chapterInspectionFindings,
		dismissedMentionFindingIds: planInspectionFindings.dismissedMentionFindingIds,
		counts: isTopicFirst ? null : (inspectionRow?.findingCounts ?? null),
		leftOutModulePaths,
		riskPlaces: pinned.inspectionKind === "upgrades" ? [] : (checkpoint?.architecture?.read.riskPlaces ?? []),
	})

	// the row, billed to the Topic's owner, on the Flex tier for a scheduled Inspection
	const podcastEpisodeId = await writeInspectionPodcastEpisodeRow(pinned)
	const speechTier = toInspectionSpeechTier(inspectionRow?.trigger ?? "manual")
	return { podcastEpisodeId, topicId: pinned.topicId, billedUserId: pinned.ownerId, speechTier, plan }
}

// the speech tier of an Inspection's podcast episode: Flex for a scheduled Inspection and standard for a creation or a
// manual one
function toInspectionSpeechTier(trigger: InspectionTrigger): SpeechTier {
	return trigger === "scheduled" ? "flex" : "standard"
}

type ReportChapterFinding = PlanInspectionFinding & {
	lastSeenInspectionId: string | null
	mechanism?: string
	fix?: string
}

/** Returns the findings saved at publication, including their original wording when available. */
export function readReportChapters(inspectionId: string): Promise<ReportChapterFinding[] | undefined> {
	return readInspectionStep(inspectionId, "report-chapter-findings")
}

/**
 * Reads findings in the same order for live and delayed recordings.
 */
export async function readInspectionChapterFindings(
	handle: DbHandle,
	topicId: string,
	scope?: SQL,
	publicationEvidence?: ReadonlyMap<string, { mechanism: string; fix: string }>,
): Promise<ReportChapterFinding[]> {
	// Decrypt finding text only when saving the report for later narration.
	const rows = await handle
		.select({
			inspectionFindingId: inspectionFindings.id,
			impact: inspectionFindings.impact,
			status: inspectionFindings.status,
			severityRank: inspectionFindings.severityRank,
			lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
			...(publicationEvidence
				? {
						fingerprint: inspectionFindings.fingerprint,
						mechanism: inspectionFindings.mechanism,
						fix: inspectionFindings.fix,
					}
				: {}),
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				scope,
				inArray(inspectionFindings.status, ["open", "reopened", "dismissed"]),
			),
		)
		.orderBy(desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id))
	// Use recovered wording when another Inspection has since changed the public finding.
	return rows.map(({ fingerprint, ...finding }) => {
		const recovered = fingerprint && publicationEvidence?.get(fingerprint)
		return recovered ? { ...finding, mechanism: recovered.mechanism, fix: recovered.fix } : finding
	})
}

/**
 * Restricts stored narration to findings that belonged to the published report.
 */
export async function inspectionChapterScope(
	inspectionId: string,
	topicId: string,
	inspectionKind: InspectionKind,
	fromStoredReport: boolean,
): Promise<SQL | undefined> {
	const lastSeen = eq(inspectionFindings.lastSeenInspectionId, inspectionId)
	if (!fromStoredReport) {
		return inspectionKind === "upgrades" ? lastSeen : undefined
	}
	// Treat an explicitly empty list as a report with no finding chapters.
	const publishedFindings = await readReportChapters(inspectionId)
	if (publishedFindings) {
		return inArray(
			inspectionFindings.id,
			publishedFindings.map((finding) => finding.inspectionFindingId),
		)
	}
	// Match older reports by their original receipts when the public row has moved on.
	const reportedFingerprints = db
		.select({ fingerprint: inspectionReportedFindings.fingerprint })
		.from(inspectionReportedFindings)
		.where(
			and(eq(inspectionReportedFindings.topicId, topicId), eq(inspectionReportedFindings.inspectionId, inspectionId)),
		)
	return or(
		lastSeen,
		eq(inspectionFindings.firstInspectionId, inspectionId),
		inArray(inspectionFindings.fingerprint, reportedFingerprints),
	)
}

// the Topic's open and reopened findings with their chapter order fields, and the dismissed ones whose changed lines
// this Inspection saw, which the sign-off mentions
async function loadPlanInspectionFindings(
	{ inspectionId, topicId, inspectionKind }: PinnedInspectionRow,
	fromStoredReport: boolean,
): Promise<{
	chapterInspectionFindings: PlanInspectionFinding[]
	dismissedMentionFindingIds: string[]
}> {
	// Restore the status at publication even if a subsequent read fixed the issue.
	const publishedFindings = fromStoredReport ? await readReportChapters(inspectionId) : undefined
	const inspectionFindingRows =
		publishedFindings ??
		(await readInspectionChapterFindings(
			db,
			topicId,
			await inspectionChapterScope(inspectionId, topicId, inspectionKind, fromStoredReport),
		))

	// the chapter findings, which the chapter order filters, and the dismissed ones that name this Inspection
	const chapterInspectionFindings = inspectionFindingRows.map(
		({ inspectionFindingId, impact, status, severityRank }) => ({
			inspectionFindingId,
			impact,
			status,
			severityRank,
		}),
	)
	const dismissedMentionFindingIds = inspectionFindingRows
		.filter(
			(inspectionFindingRow) =>
				inspectionFindingRow.status === "dismissed" && inspectionFindingRow.lastSeenInspectionId === inspectionId,
		)
		.map((inspectionFindingRow) => inspectionFindingRow.inspectionFindingId)
	return { chapterInspectionFindings, dismissedMentionFindingIds }
}

// whether the Topic has never published an inspection podcast episode, counting one since removed
async function isTopicFirstInspectionPodcastEpisode(topicId: string, inspectionId: string): Promise<boolean> {
	const [publishedRow] = await db
		.select({ publishedCount: count() })
		.from(podcastEpisodes)
		.where(
			and(
				eq(podcastEpisodes.topicId, topicId),
				eq(podcastEpisodes.kind, "inspection"),
				ne(podcastEpisodes.inspectionId, inspectionId),
				inArray(podcastEpisodes.status, ["published", "removed"]),
			),
		)
	return (publishedRow?.publishedCount ?? 0) === 0
}

// the repository modules the module paths leave out, none if the Inspection read the whole repository
async function loadLeftOutModulePaths({
	topicId,
	repository,
	commitSha,
	modulePaths,
}: PinnedInspectionRow): Promise<string[]> {
	// a whole repository leaves out no module
	if (!modulePaths) {
		return []
	}

	// the pinned commit's modules, from its tree listing and its manifests
	const reader = await inspectionRepositoryReader(topicId)
	const { modules } = await measureRepository({ reader, repository, commitSha, modulePaths })
	const repositoryModulePaths = modules.map((repositoryModule) => repositoryModule.path)
	return repositoryModulePaths.filter((repositoryModulePath) => !modulePaths.includes(repositoryModulePath))
}

// write the inspection podcast episode's row, or return the one an earlier attempt wrote
async function writeInspectionPodcastEpisodeRow({
	inspectionId,
	topicId,
	ownerId,
}: PinnedInspectionRow): Promise<string> {
	// the speech model, which an Inspection's start checked
	const model = podcastEpisodeSpeechModel()
	if (!model) {
		throw new Error(`inspection ${inspectionId} has no speech model to record its podcast episode`)
	}

	// insert the row
	const [insertedRow] = await db
		.insert(podcastEpisodes)
		.values({ topicId, ownerId, kind: "inspection", inspectionId, model, isShort: false })
		.onConflictDoNothing({ target: podcastEpisodes.inspectionId })
		.returning({ id: podcastEpisodes.id })
	if (insertedRow) {
		return insertedRow.id
	}

	// the row an earlier attempt wrote
	const [existingRow] = await db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.inspectionId, inspectionId))

	// throw an error if neither the insert nor the read found the row
	if (!existingRow) {
		throw new Error(`inspection ${inspectionId} has no podcast episode row`)
	}
	return existingRow.id
}
