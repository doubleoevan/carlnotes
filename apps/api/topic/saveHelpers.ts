// the helpers for saving a topic: the daily slot its frequency takes, its new source rows, and its first scan
import { isDailyFrequency } from "@carlnotes/contracts/enums"
import { FIRST_SCAN_PAUSED_REASON, FIRST_SCAN_SPENT_BUDGET_REASON } from "@carlnotes/contracts/scanFailure"
import { toSourceValue } from "@carlnotes/contracts/sources"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import type { DbHandle, DbTransaction } from "@carlnotes/db"
import { isFirstScanWaiting } from "@carlnotes/db/dailySpendCutoffs"
import { isMonthlyBudgetCutoffPassed } from "@carlnotes/db/monthlyBudgetCutoffs"
import type { scans } from "@carlnotes/db/schema/scans"
import { teams } from "@carlnotes/db/schema/teams"
import type { sources } from "@carlnotes/db/schema/topics"
import { isUserLiteLLMKeyBudgetExhausted } from "@carlnotes/models/litellm"
import { lookupPodcast } from "@carlnotes/pipeline/ingest/podcast"
import { toResolvedYoutubeSourceConfig, YoutubeUnavailableError } from "@carlnotes/pipeline/ingest/youtubeSourceIds"
import { failUnstartedScan, scanTopic } from "@carlnotes/pipeline/scan"
import { screenPendingSources, screenTopicSources } from "@carlnotes/pipeline/screen"
import { reportError } from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
import { isMonthlySpendExhausted, loadDailyFrequencyAuthorization } from "../authorization"
import { addTopicToTeam } from "../team/teams"

// a rejected attempt to add one more topic on a daily frequency, including the plan's limit so the message can show it
export type DailyFrequencyRejection = { status: "dailyFrequency"; limit: number }

// a Source in the payload of a save: a kept Source or a new Source. only code adds the package registries
export type PayloadTopicSource =
	| UpdateTopicPayload["sources"][number]
	| { sourceKind: "package_registries"; config: Record<string, unknown> }

// a Source that the save adds instead of an existing one
export type NewTopicSource = Extract<PayloadTopicSource, { sourceKind: string }>
export type Scan = typeof scans.$inferSelect

/**
 * Whether saving this frequency takes a new daily slot
 */
export function isTakingDailySlot(savedFrequency: string, currentFrequency?: string): boolean {
	return isDailyFrequency(savedFrequency) && !isDailyFrequency(currentFrequency ?? "")
}

/**
 * The rejection when a payload moves a topic onto a daily frequency past the plan's daily topic limit, or null if not
 */
export async function authorizeNewDailyTopic(
	userId: string,
	topicPayload: Pick<UpdateTopicPayload, "frequency">,
	currentFrequency?: string,
	handle?: DbHandle,
): Promise<DailyFrequencyRejection | null> {
	if (!isTakingDailySlot(topicPayload.frequency, currentFrequency)) {
		return null
	}
	const authorization = await loadDailyFrequencyAuthorization(userId, handle)
	return authorization.status === "quota" ? { status: "dailyFrequency", limit: authorization.limit } : null
}

/**
 * Attaches the drafted Team in the Topic creation transaction. A denied request keeps the new Topic.
 */
export async function attachDraftTeam(
	transaction: DbTransaction,
	userId: string,
	teamId: string,
	topicId: string,
): Promise<{ teamName: string; addTeamRejection: string | null }> {
	if ((await addTopicToTeam(userId, teamId, topicId, transaction)) === "forbidden") {
		return { teamName: "that team", addTeamRejection: "Only a team's leader can add a topic to it." }
	}
	const [team] = await transaction.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId))
	return { teamName: team?.name ?? "that team", addTeamRejection: null }
}

// a new topic Source row
export function toNewSourceRow(
	topicId: string,
	source: NewTopicSource,
	podcastNames: Map<string, string>,
): typeof sources.$inferInsert {
	// a podcast Source keeps the show's name beside its id, so it reads by name instead of by number
	const podcastId = source.config.podcastId
	const podcastName = typeof podcastId === "string" ? podcastNames.get(podcastId) : undefined
	return {
		topicId,
		kind: source.sourceKind,
		config: podcastName ? { ...source.config, name: podcastName } : source.config,
		status: source.sourceKind === "url" ? "pending" : "ready",
	}
}

// a save stopped by a YouTube Source whose value names no YouTube channel or playlist, or whose lookup YouTube did not
// respond to
export type YoutubeSourceRejection = { status: "youtubeSourceUnresolved"; value: string; isYoutubeUnavailable: boolean }

/**
 * Returns what a person reads if a YouTube Source's value names no YouTube channel or playlist, or if YouTube did not
 * respond to the lookup.
 */
export function toYoutubeSourceRejectionMessage({ value, isYoutubeUnavailable }: YoutubeSourceRejection): string {
	return isYoutubeUnavailable
		? `YouTube didn't respond to the lookup for ${value}. Try again in a minute.`
		: `YouTube has no channel or playlist at ${value}. Use the YouTube channel's @handle, its url, or a playlist url.`
}

/**
 * Returns the payload's Sources with each new YouTube value resolved to the YouTube channel or playlist id the ingester
 * reads, and the show names of the new podcast Sources, or the rejection for the first YouTube value that names
 * neither. Both are read before the writing.
 */
export async function toResolvedPayloadSources(
	payloadSources: PayloadTopicSource[],
): Promise<
	| { status: "resolved"; payloadSources: PayloadTopicSource[]; podcastNames: Map<string, string> }
	| YoutubeSourceRejection
> {
	// a kept Source is saved as it came, and a new one that names nothing it can read is a rejection
	const [resolvedPayloadSources, podcastNames] = await Promise.all([
		Promise.all(
			payloadSources.map((payloadSource) =>
				"id" in payloadSource ? payloadSource : toResolvedTopicSource(payloadSource),
			),
		),
		toPodcastNames(payloadSources),
	])
	const youtubeSourceRejection = resolvedPayloadSources.find(
		(payloadSource): payloadSource is YoutubeSourceRejection => "status" in payloadSource,
	)
	if (youtubeSourceRejection) {
		return youtubeSourceRejection
	}
	return {
		status: "resolved",
		payloadSources: resolvedPayloadSources.flatMap((payloadSource) =>
			"status" in payloadSource ? [] : [payloadSource],
		),
		podcastNames,
	}
}

/**
 * Returns a new Source with a YouTube value resolved to the YouTube channel or playlist id the ingester reads, or the
 * rejection for a YouTube value that names neither. A Source of another kind is returned as it came.
 */
export async function toResolvedTopicSource(
	newTopicSource: NewTopicSource,
): Promise<NewTopicSource | YoutubeSourceRejection> {
	if (newTopicSource.sourceKind !== "youtube") {
		return newTopicSource
	}

	// a lookup YouTube did not respond to is told apart from a value that names nothing
	const value = toSourceValue("youtube", newTopicSource.config)
	try {
		const config = await toResolvedYoutubeSourceConfig(newTopicSource.config)
		return config
			? { ...newTopicSource, config }
			: { status: "youtubeSourceUnresolved", value, isYoutubeUnavailable: false }
	} catch (error) {
		// any other error is a fault, not a rejection
		if (!(error instanceof YoutubeUnavailableError)) {
			throw error
		}
		return { status: "youtubeSourceUnresolved", value, isYoutubeUnavailable: true }
	}
}

/**
 * Returns the names of the podcasts that this payload adds as Sources, by podcast id. Call it before the save.
 */
export async function toPodcastNames(payloadSources: PayloadTopicSource[]): Promise<Map<string, string>> {
	// the ids this payload adds without a name of their own
	const podcastIds = payloadSources.flatMap((source) =>
		"id" in source ||
		source.sourceKind !== "podcast" ||
		typeof source.config.podcastId !== "string" ||
		typeof source.config.name === "string"
			? []
			: [source.config.podcastId],
	)
	if (podcastIds.length === 0) {
		return new Map()
	}

	// look every show up at once. iTunes being unreachable costs a name, but not the save
	const podcasts = await Promise.all(podcastIds.map((podcastId) => lookupPodcast(podcastId).catch(() => null)))
	return new Map(podcasts.flatMap((podcast) => (podcast ? [[podcast.podcastId, podcast.name] as const] : [])))
}

// start the url Source screen for the Topic's newly saved url Sources asynchronously, without delaying the save
export function startPendingSourceScreens(topicId: string): void {
	screenPendingSources(topicId).catch((error) => {
		console.error(`could not start source screens for topic ${topicId}`, error)
		reportError(error, "source-screen", { topicId })
	})
}

/**
 * Screens the new Topic's url Sources, then starts the Topic's first Scan.
 * If the owner's budget is spent, or the owner's spend is past the manual scans cutoff, the first Scan is marked failed
 * instead of started. A first Scan that waits for the first scan dispatch limit stays open for the sweep to start.
 */
export async function startFirstScan(topicId: string, firstScan: Scan | undefined, ownerId: string): Promise<void> {
	// read the owner's budgets before the wait for the Source screens
	const firstScanFailureReason = firstScan ? await loadFirstScanFailureReason({ topicId, ownerId }) : null

	// mark the first Scan failed if the owner's budget is spent or their spend is past the manual scans cutoff, and start
	// the Source screens without the wait
	if (firstScan && firstScanFailureReason) {
		await failUnstartedScan(firstScan.id, firstScanFailureReason)
		await screenPendingSources(topicId)
		return
	}

	// leave a waiting first Scan running and undispatched for the sweep, and start the Source screens without the wait
	if (firstScan && (await isFirstScanWaiting(ownerId))) {
		await screenPendingSources(topicId)
		return
	}

	// screen the Topic's url Sources and wait for the screens, then start the first Scan.
	// the Scan row was opened at creation, so a rejected or failed start leaves the row in place
	await screenTopicSources(topicId)
	if (firstScan) {
		await scanTopic(firstScan, topicId, ownerId, "creation", true)
	}
}

// the new Topic and its owner
type LoadFirstScanFailureReasonOptions = { topicId: string; ownerId: string }

// the reason a first Scan fails instead of starting, or null to start it. a spent key budget or monthly budget fails it
// as spent, and spend past the manual scans cutoff fails it as paused
async function loadFirstScanFailureReason({
	topicId,
	ownerId,
}: LoadFirstScanFailureReasonOptions): Promise<string | null> {
	// report a read that throws an error, and count that check as not reached
	const toUnreachedOnError =
		(budgetCheckName: string) =>
		(error: unknown): boolean => {
			console.error(`could not read the ${budgetCheckName} for the first scan of topic ${topicId}`, error)
			reportError(error, "first-scan", { topicId, ownerId })
			return false
		}

	// read the key budget, the monthly budget, and the manual scans cutoff at once
	const [isKeyBudgetExhausted, isMonthlyBudgetExhausted, isManualScanPaused] = await Promise.all([
		isUserLiteLLMKeyBudgetExhausted(ownerId).catch(toUnreachedOnError("key budget")),
		isMonthlySpendExhausted(ownerId).catch(toUnreachedOnError("monthly spend")),
		isMonthlyBudgetCutoffPassed(ownerId, "manualScans").catch(toUnreachedOnError("manual scans cutoff")),
	])

	// a spent budget comes first, then a passed cutoff
	if (isKeyBudgetExhausted || isMonthlyBudgetExhausted) {
		return FIRST_SCAN_SPENT_BUDGET_REASON
	}
	return isManualScanPaused ? FIRST_SCAN_PAUSED_REASON : null
}
