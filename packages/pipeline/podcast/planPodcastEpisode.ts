// whether a Scan records a Podcast Episode. the checks that stop a recording before it spends,
// and the Findings that the Podcast Episode narrates
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { FULL_PODCAST_EPISODE_FINDINGS, SHORT_PODCAST_EPISODE_FINDINGS } from "@carlnotes/contracts/podcastEpisodes"
import { db } from "@carlnotes/db"
import { isUserPastDailySpendCutoff, loadSpendControlSettings } from "@carlnotes/db/dailySpendCutoffs"
import { isMonthlyBudgetCutoffPassed } from "@carlnotes/db/monthlyBudgetCutoffs"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import { lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { hasFullPodcastEpisodes } from "@carlnotes/db/quotas"
import { runWithRequestMemo } from "@carlnotes/db/requestMemo"
import { podcastEpisodeChapters, podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { podcastEpisodeSpeechModel } from "@carlnotes/server/podcastEpisodeSettings"
import { and, desc, eq, inArray, isNotNull, max } from "drizzle-orm"
import { toCanonicalUrl } from "../ingest/normalize"
import { loadUrlSourcePageUrls } from "../review/filter"
import { loadBookmarkedFindingRows } from "../review/scoreExamplePages"
import { loadBackgroundTopicMemories } from "../topicMemoryPrompt"
import { type SelectedPodcastEpisodeFinding, toSelectedPodcastEpisodeFindings } from "./podcastEpisodeFindings"

// the Podcast Episode that a Scan records. its row's id, and the Findings that it narrates in order
export type PodcastEpisodePlan = { podcastEpisodeId: string; plannedFindings: SelectedPodcastEpisodeFinding[] }

// the Scan that a Podcast Episode is planned for, its Topic, and the user that the Podcast Episode's calls bill
export type PlanPodcastEpisodeOptions = { scanId: string; topicId: string; billedUserId: string }

/**
 * Decides whether a Scan records a Podcast Episode and creates the Podcast Episode's row if it does.
 * Returns the plan, or null if the Scan records no Podcast Episode. The plan's reads share one memo, so its two cutoff
 * checks read the billed user's access row and month's spend once.
 */
export function planPodcastEpisode(
	planPodcastEpisodeOptions: PlanPodcastEpisodeOptions,
): Promise<PodcastEpisodePlan | null> {
	return runWithRequestMemo(() => planPodcastEpisodeInMemo(planPodcastEpisodeOptions))
}

// the plan's checks, its Findings, and its row, run inside the plan's memo
async function planPodcastEpisodeInMemo({
	scanId,
	topicId,
	billedUserId,
}: PlanPodcastEpisodeOptions): Promise<PodcastEpisodePlan | null> {
	// record no Podcast Episode if no speech model is configured
	const speechModel = podcastEpisodeSpeechModel()
	if (!speechModel) {
		return null
	}

	// skip a Scan that did not succeed and a Topic whose podcast is off
	const [[scan], [topic]] = await Promise.all([
		db.select({ status: scans.status }).from(scans).where(eq(scans.id, scanId)),
		db.select().from(topics).where(eq(topics.id, topicId)),
	])
	if (scan?.status !== "succeeded" || !topic?.isPodcastEnabled) {
		return skipPodcastEpisode({ scanId, skipReason: "the scan did not succeed, or the topic's podcast is off" })
	}
	if (await hasUnconvertedPersonalSources(topicId)) {
		return skipPodcastEpisode({ scanId, skipReason: "personal sources privacy conversion is pending" })
	}

	// the row that an earlier attempt created, if any, with the script it saved
	const [existingPodcastEpisode] = await db
		.select({
			id: podcastEpisodes.id,
			status: podcastEpisodes.status,
			isShort: podcastEpisodes.isShort,
			script: podcastEpisodes.script,
		})
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.scanId, scanId))

	// a recording that already saved its script, as one that the reaper started again may have, narrates that script's
	// Findings, because its stored chapters were recorded from that script
	if (existingPodcastEpisode?.status === "recording" && existingPodcastEpisode.script) {
		const selectedFindings = await loadPodcastEpisodeScriptFindings(existingPodcastEpisode.script)
		return { podcastEpisodeId: existingPodcastEpisode.id, plannedFindings: selectedFindings }
	}

	// whether this Podcast Episode is short, which narrates fewer Findings
	const isShortPodcastEpisode = await isShortPodcastEpisodePlanned({
		existingPodcastEpisode,
		ownerId: topic.ownerId,
		billedUserId,
	})
	const maxFindings = isShortPodcastEpisode ? SHORT_PODCAST_EPISODE_FINDINGS : FULL_PODCAST_EPISODE_FINDINGS

	// skip a Scan that leaves nothing new to narrate
	const selectedFindings = await loadSelectedPodcastEpisodeFindings({ scanId, topic, maxFindings })
	if (selectedFindings.length === 0) {
		return skipPodcastEpisode({ scanId, skipReason: "nothing new is left to narrate" })
	}

	// reuse the row that an earlier attempt created if it is still recording. that row already passed the checks.
	// a published, failed, or removed row plans nothing
	if (existingPodcastEpisode) {
		const { id: podcastEpisodeId, status } = existingPodcastEpisode
		return status === "recording" ? { podcastEpisodeId, plannedFindings: selectedFindings } : null
	}

	// record no new Podcast Episode while new podcast episodes are paused, whoever the Podcast Episode bills
	if ((await loadSpendControlSettings()).isPodcastEpisodeRecordingPaused) {
		return skipPodcastEpisode({ scanId, skipReason: "new podcast episodes are paused" })
	}

	// skip a new Podcast Episode that a check stops before it spends
	const skipReason = await loadPodcastEpisodeSpendSkipReason({ topicId, isShortPodcastEpisode, billedUserId })
	if (skipReason) {
		return skipPodcastEpisode({ scanId, skipReason })
	}

	// create the row as recording, with the speech model that records the Podcast Episode and whether it is short
	const createdPodcastEpisode = await db.transaction(async (transaction) => {
		// serialize the first confirmation with creating a recording
		const currentTopic = await lockPersonalSourcesTopic(transaction, topicId)
		if (!currentTopic?.isPodcastEnabled || (await hasUnconvertedPersonalSources(topicId, transaction))) {
			return null
		}

		// the recording's row
		const [podcastEpisode] = await transaction
			.insert(podcastEpisodes)
			.values({ topicId, ownerId: billedUserId, scanId, model: speechModel, isShort: isShortPodcastEpisode })
			.returning({ id: podcastEpisodes.id })
		return podcastEpisode
	})

	// a Topic whose podcast is off, or whose personal sources are still converting, records nothing. a recording's Topic
	// loses its scan status copy, which names its newest podcast episode's status
	if (createdPodcastEpisode === null) {
		return skipPodcastEpisode({ scanId, skipReason: "personal sources privacy conversion is pending" })
	}
	await clearStatusReads("scan", topicId)

	// return the plan, or throw an error if the insert returned no row
	if (!createdPodcastEpisode) {
		throw new Error(`the episode row for scan ${scanId} was not created`)
	}
	return { podcastEpisodeId: createdPodcastEpisode.id, plannedFindings: selectedFindings }
}

// the row that an earlier attempt created, the Topic's owner, and the user the Podcast Episode bills
type IsShortPodcastEpisodePlannedOptions = {
	existingPodcastEpisode: { isShort: boolean } | undefined
	ownerId: string
	billedUserId: string
}

/**
 * Whether a Podcast Episode is short. A row that an earlier attempt created keeps the length it was planned at, a Topic
 * whose owner lacks full Podcast Episodes gets a short one, and so does one whose billed user's spend is past the full
 * Podcast Episodes cutoff.
 */
export async function isShortPodcastEpisodePlanned({
	existingPodcastEpisode,
	ownerId,
	billedUserId,
}: IsShortPodcastEpisodePlannedOptions): Promise<boolean> {
	// a retry keeps the row's length, and a first attempt reads the owner's plan and the billed user's spend
	if (existingPodcastEpisode) {
		return existingPodcastEpisode.isShort
	}
	return (
		!(await hasFullPodcastEpisodes(ownerId)) || (await isMonthlyBudgetCutoffPassed(billedUserId, "fullPodcastEpisodes"))
	)
}

// the Topic that records the Podcast Episode, whether the Podcast Episode is short, and the user it bills
type LoadPodcastEpisodeSpendSkipReasonOptions = {
	topicId: string
	isShortPodcastEpisode: boolean
	billedUserId: string
}

/**
 * Returns why a new Podcast Episode stops before it spends, or null if it may record. A Topic records one short Podcast
 * Episode at a time, the billed user's budget pays for the Podcast Episode until their spend passes the podcast
 * episodes cutoff, and a free billed user's repeat Podcast Episode stops past the podcast episodes daily spend cutoff.
 */
export async function loadPodcastEpisodeSpendSkipReason({
	topicId,
	isShortPodcastEpisode,
	billedUserId,
}: LoadPodcastEpisodeSpendSkipReasonOptions): Promise<string | null> {
	// a new short Podcast Episode stops while the Topic's short one is still recording
	if (isShortPodcastEpisode && (await hasRecordingShortPodcastEpisode(topicId))) {
		return "the topic's short podcast episode is still recording"
	}

	// the billed user's spend past the podcast episodes cutoff stops the Podcast Episode
	if (await isMonthlyBudgetCutoffPassed(billedUserId, "podcastEpisodes")) {
		return "the billed user's monthly spend is past the podcast episodes cutoff"
	}

	// past the daily spend cutoff, a free billed user's Topic that already published a Podcast Episode records no other
	if (
		(await isUserPastDailySpendCutoff(billedUserId, "podcastEpisodes")) &&
		(await hasPublishedPodcastEpisode(topicId))
	) {
		return "the day's free-plan spend is past the podcast episodes cutoff"
	}
	return null
}

// whether the Topic has a Podcast Episode that published, removed or not. only publishing sets the publish time, and
// removing keeps it
async function hasPublishedPodcastEpisode(topicId: string): Promise<boolean> {
	const [publishedPodcastEpisode] = await db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(and(eq(podcastEpisodes.topicId, topicId), isNotNull(podcastEpisodes.publishedAt)))
		.limit(1)
	return publishedPodcastEpisode !== undefined
}

// whether the Topic has a short Podcast Episode that is still recording
async function hasRecordingShortPodcastEpisode(topicId: string): Promise<boolean> {
	const [recordingShortPodcastEpisode] = await db
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(
			and(
				eq(podcastEpisodes.topicId, topicId),
				eq(podcastEpisodes.status, "recording"),
				eq(podcastEpisodes.isShort, true),
			),
		)
		.limit(1)
	return recordingShortPodcastEpisode !== undefined
}

// the Findings that a saved script narrates, in the script's order. a Finding that a later Scan filtered out is left
// out, and its chapter publishes with no chapter row
async function loadPodcastEpisodeScriptFindings(
	podcastEpisodeScript: PodcastEpisodeScript,
): Promise<SelectedPodcastEpisodeFinding[]> {
	const scriptFindingIds = podcastEpisodeScript.segments.flatMap((segment) =>
		segment.chapters.flatMap((chapter) => chapter.findingId ?? []),
	)
	const findingRows = await db
		.select({ findingId: findings.id, resourceId: findings.resourceId, sourceUrl: resources.url })
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.where(inArray(findings.id, scriptFindingIds))
	return scriptFindingIds.flatMap((scriptFindingId) =>
		findingRows.filter((findingRow) => findingRow.findingId === scriptFindingId),
	)
}

// log why a Scan records no Podcast Episode, and return null as its plan
function skipPodcastEpisode({ scanId, skipReason }: { scanId: string; skipReason: string }): null {
	console.log(`scan ${scanId} records no episode: ${skipReason}`)
	return null
}

// load the Topic's Findings in narration order, with the narrated ones last, up to the Podcast Episode's limit
async function loadSelectedPodcastEpisodeFindings({
	scanId,
	topic,
	maxFindings,
}: {
	scanId: string
	topic: typeof topics.$inferSelect
	maxFindings: number
}): Promise<SelectedPodcastEpisodeFinding[]> {
	// load the Resources that the Topic's Podcast Episodes narrated, the Findings that someone with access bookmarked,
	// and the pages of the Topic's url Sources. a failed Podcast Episode and one that its owner removed have no
	// chapters, and a replaced short Podcast Episode keeps its chapters
	const [narratedChapterRows, bookmarkedFindingRows, urlSourcePageUrls, topicMemories] = await Promise.all([
		db
			.select({
				resourceId: podcastEpisodeChapters.resourceId,
				lastNarratedAt: max(podcastEpisodes.publishedAt),
			})
			.from(podcastEpisodeChapters)
			.innerJoin(podcastEpisodes, eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodes.id))
			.where(
				and(
					eq(podcastEpisodes.topicId, topic.id),
					inArray(
						podcastEpisodeChapters.resourceId,
						db.select({ resourceId: findings.resourceId }).from(findings).where(eq(findings.topicId, topic.id)),
					),
				),
			)
			.groupBy(podcastEpisodeChapters.resourceId),
		loadBookmarkedFindingRows(topic.id, topic),
		loadUrlSourcePageUrls(topic.id),
		loadBackgroundTopicMemories({ topicId: topic.id, isPublicOnly: true }),
	])

	// load the Topic's Findings, best first, each marked if it is bookmarked
	const bookmarkedFindingIds = bookmarkedFindingRows.map(({ findingId }) => findingId)
	const findingRows = await db
		.select({
			findingId: findings.id,
			resourceId: findings.resourceId,
			sourceUrl: resources.url,
			foundScanId: findings.foundScanId,
			relevanceScore: findings.relevanceScore,
			rating: findings.rating,
			isBookmarked: inArray(findings.id, bookmarkedFindingIds).mapWith(Boolean),
		})
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.where(eq(findings.topicId, topic.id))
		.orderBy(desc(findings.relevanceScore))

	// mark each Finding whose page is one of the Topic's url Sources, compared by canonical url
	const urlSourcePageUrlSet = new Set(urlSourcePageUrls)
	const topicFindingRows = findingRows.map((findingRow) => ({
		...findingRow,
		isUrlSourcePage: urlSourcePageUrlSet.has(toCanonicalUrl(findingRow.sourceUrl)),
	}))

	// order the Findings, with the narrated ones last
	const lastNarratedAtByResourceId = new Map(
		narratedChapterRows.flatMap(({ resourceId, lastNarratedAt }) =>
			resourceId ? [[resourceId, lastNarratedAt?.getTime() ?? 0] as const] : [],
		),
	)
	const continuityFindingIds = new Set(topicMemories.flatMap(({ findingIds }) => findingIds))
	return toSelectedPodcastEpisodeFindings({
		topicFindingRows,
		lastNarratedAtByResourceId,
		scanId,
		maxFindings,
		continuityFindingIds,
	})
}
