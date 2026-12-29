// an inspection podcast episode's publish: each chapter's GitHub url at the pinned commit and the visuals its topic
// video draws, read once from the snapshot and the architecture read, then the publish every Podcast Episode takes
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toGitHubPermalink, toShownLines } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { InspectionChapterKind } from "@carlnotes/contracts/payloads"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, eq, inArray } from "drizzle-orm"
import { readRecordedInspectionRevision } from "../podcast/inspectionRevision"
import type { InspectionChapterSources } from "../podcast/podcastEpisodeChapterRows"
import { toRecordedPodcastEpisodeScript } from "../podcast/podcastEpisodeRecording"
import { type PublishPodcastEpisodeOptions, publishPodcastEpisode } from "../podcast/publishPodcastEpisode"
import { loadSavedPodcastEpisodeScript } from "../podcast/writePodcastEpisodeScript"
import { toInspectionSourceLines } from "../topicVideo/inspectionSourceLines"
import {
	type InspectionFindingHighlight,
	type InspectionFindingStill,
	type InspectionVisuals,
	toInspectionGraph,
	toInspectionVisuals,
} from "../topicVideo/inspectionVisuals"
import { readInspectionCommitPages } from "./inspectionCommitPages"
import { releaseReportEmail } from "./inspectionPublication"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import { loadPinnedInspection, type PinnedInspectionRow, toPinnedCheckpointStore } from "./inspectionStages"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { hidePackageFileCredentials } from "./redactInspectionModelFiles"
import { redactInspectionSecretValues } from "./secretValues"
import { restoreFindingServerNames, toSpokenEvidence } from "./serverPlaceholders"

// a publish of an inspection podcast episode: the Scan publish's options without the Findings, with the Inspection and
// each narrated finding's highlight that the save returned
export type PublishInspectionPodcastEpisodeOptions = Omit<
	PublishPodcastEpisodeOptions,
	"plannedFindings" | "inspectionChapterSources" | "inspectionVisuals"
> & {
	inspectionId: string
	findingHighlights: Record<string, InspectionFindingHighlight>
}

// a published chapter of an inspection podcast episode, with its kind
type InspectionChapter = { chapterKind: InspectionChapterKind; title: string; inspectionFindingId?: string }

// a narrated Inspection Finding's type, file, lines, and fix sketch
type FindingLinesRow = {
	inspectionFindingId: string
	findingType: InspectionFindingType
	filePath: string
	// the finding's range, its focus line, and its sketch
	startLine: number
	endLine: number
	focusSourceLine: number
	fixSketch: string | null
}

/**
 * Publishes an inspection podcast episode with each chapter's GitHub url at the pinned commit and the visuals its topic
 * video draws. A finding chapter's url is its code still's shown lines, and the architecture chapter has none.
 */
export async function publishInspectionPodcastEpisode({
	inspectionId,
	findingHighlights,
	...publishOptions
}: PublishInspectionPodcastEpisodeOptions): ReturnType<typeof publishPodcastEpisode> {
	// the pinned Inspection, and the recorded chapters in their published order
	const pinned = await loadPinnedInspection(inspectionId)
	const inspectionChapters = await loadRecordedInspectionChapters(inspectionId, publishOptions)

	// the architecture read, each narrated finding's lines, and the snapshot that holds their files
	const inspectionFindingIds = inspectionChapters.flatMap(({ chapterKind, inspectionFindingId }) =>
		chapterKind === "finding" && inspectionFindingId ? [inspectionFindingId] : [],
	)
	const [checkpoint, currentFindings] = await Promise.all([
		toPinnedCheckpointStore(pinned, 0)
			.read()
			.catch(() => null),
		loadFindingLinesRows(pinned, inspectionFindingIds),
	])
	// A later inspection can move the same finding. Use the original pass for its pinned lines and sketch.
	const pinnedFindings = new Map(
		checkpoint?.pass.findings.map((inspectionFinding) => [inspectionFinding.fingerprint, inspectionFinding]),
	)
	const findingLinesRows = currentFindings.flatMap((row): FindingLinesRow[] => {
		if (pinned.inspectionKind !== "upgrades" || row.lastSeenInspectionId === inspectionId) {
			return [row]
		}

		// the original pass's finding, under the row's id and type
		const original = pinnedFindings.get(row.fingerprint)
		return original
			? [
					{
						...restoreFindingServerNames(original),
						inspectionFindingId: row.inspectionFindingId,
						findingType: row.findingType,
						focusSourceLine: original.focusLine,
					},
				]
			: []
	})
	// Omit missing stills without dropping the episode.
	const snapshotFiles =
		findingLinesRows.length > 0
			? pinned.progressRevision != null
				? ((await readInspectionCommitPages(pinned).catch(() => null))?.snapshotFiles ?? new Map<string, string>())
				: await readPinnedSnapshot(pinned).catch(() => new Map<string, string>())
			: new Map<string, string>()

	// build each chapter's url and the visuals. the graph says "your private package server" as the script does, and the
	// findings' stills show each server's real name
	const inspectionChapterSources = toInspectionChapterSources(pinned, findingLinesRows)
	const inspectionVisuals: InspectionVisuals = toInspectionVisuals({
		graph: toInspectionGraph(toSpokenEvidence(checkpoint?.architecture?.read ?? EMPTY_ARCHITECTURE)),
		chapters: inspectionChapters,
		hostForScope: pinned.inspectionKind === "upgrades",
		findingHighlights,
		findingStills: toFindingStills(findingLinesRows, hidePackageFileCredentials(snapshotFiles), pinned.inspectionKind),
	})
	const episode = await publishPodcastEpisode({
		...publishOptions,
		plannedFindings: [],
		inspectionChapterSources,
		inspectionVisuals,
	})
	// release the link before image and film work. The parent and sweep retry any unsent receipts.
	if (pinned.progressRevision != null) {
		await releaseReportEmail(inspectionId).catch(() => undefined)
	}
	return episode
}

// each finding chapter's GitHub url: its code still's shown lines at the pinned commit by its id
function toInspectionChapterSources(
	{ repository, commitSha }: Pick<PinnedInspectionRow, "repository" | "commitSha">,
	findingLinesRows: Omit<FindingLinesRow, "fixSketch">[],
): InspectionChapterSources {
	const { githubOwner, githubName } = repository
	const findingUrls = Object.fromEntries(
		findingLinesRows.map(({ inspectionFindingId, filePath, startLine, endLine, focusSourceLine }) => {
			const shownLines = toShownLines({ startLine, endLine, focusLine: focusSourceLine })
			return [inspectionFindingId, toGitHubPermalink({ githubOwner, githubName, commitSha, filePath, ...shownLines })]
		}),
	)
	return { findingUrls }
}

// the saved script's recorded chapters in their published order. a chapter with no kind is not an inspection chapter
async function loadRecordedInspectionChapters(
	inspectionId: string,
	{
		podcastEpisodeId,
		recordedChapterPositions,
		encodedPodcastEpisode,
	}: Pick<PublishPodcastEpisodeOptions, "podcastEpisodeId" | "recordedChapterPositions" | "encodedPodcastEpisode">,
): Promise<InspectionChapter[]> {
	const savedScript =
		(await readRecordedInspectionRevision(inspectionId, podcastEpisodeId, encodedPodcastEpisode.audioKey)) ??
		(await loadSavedPodcastEpisodeScript(podcastEpisodeId))?.script
	if (!savedScript) {
		return []
	}
	// Use only the positions that produced audio.
	const recordedScript = toRecordedPodcastEpisodeScript(savedScript, recordedChapterPositions)
	return recordedScript.segments.flatMap(({ chapters }) =>
		chapters.flatMap(({ chapterKind, title, inspectionFindingId }) =>
			chapterKind ? [{ chapterKind, title, inspectionFindingId }] : [],
		),
	)
}

// the narrated Inspection Findings' types, files, lines, and fix sketches
async function loadFindingLinesRows(
	{ topicId }: PinnedInspectionRow,
	inspectionFindingIds: string[],
): Promise<(FindingLinesRow & { fingerprint: string; lastSeenInspectionId: string | null })[]> {
	if (inspectionFindingIds.length === 0) {
		return []
	}
	const findingLinesRows = await db
		.select({
			inspectionFindingId: inspectionFindings.id,
			fingerprint: inspectionFindings.fingerprint,
			lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
			filePath: inspectionFindings.filePath,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			focusSourceLine: inspectionFindings.focusLine,
			fixSketch: inspectionFindings.fixSketch,
			findingType: inspectionFindings.findingType,
			privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.id, inspectionFindingIds)))
	return findingLinesRows.map(restoreFindingServerNames)
}

// the pinned commit's stored snapshot of inspectable files
async function readPinnedSnapshot({
	topicId,
	repository,
	commitSha,
	modulePaths,
	inspectionKind,
}: PinnedInspectionRow): Promise<Map<string, string>> {
	return readInspectionSnapshot({
		inspectionKind,
		reader: await inspectionRepositoryReader(topicId),
		topicId,
		repository,
		commitSha,
		modulePaths,
	})
}

// each narrated finding's still by its id: its code lines from the snapshot, none if the snapshot lacks the file, and
// its fix sketch. a Security or Performance still stores and shows each secret value redacted
function toFindingStills(
	findingLinesRows: FindingLinesRow[],
	snapshotFiles: Map<string, string>,
	inspectionKind: InspectionKind,
): Record<string, InspectionFindingStill> {
	return Object.fromEntries(
		findingLinesRows.map(({ inspectionFindingId, findingType, filePath, fixSketch, ...lineRange }) => {
			// the code lines, and the sketch
			const fileText = snapshotFiles.get(filePath)
			const sourceLines =
				fileText === undefined
					? null
					: toInspectionSourceLines({ filePath, fileText, ...lineRange, inspectionKind, findingType })
			const shownFixSketch = fixSketch && redactInspectionSecretValues(inspectionKind, fixSketch)
			return [inspectionFindingId, { filePath, codeLines: sourceLines, fixSketch: shownFixSketch }]
		}),
	)
}
