// Carl's nightly AI summary uses counts, trends, ranked titles and audience places visible at this access level.

import {
	DASHBOARD_AI_SUMMARY_MAX_CHARS,
	DASHBOARD_PAGE_NAMES,
	type DashboardAiSummaries,
	type DashboardChartSelection,
	type DashboardKind,
	type DashboardSeries,
	type DashboardSubject,
	type DashboardSummary,
	type DashboardSummaryCountKey,
	toDashboardSummaryCounts,
	toDefaultDashboardSelection,
} from "@carlnotes/contracts/dashboards"
import { toOneLineText } from "@carlnotes/contracts/text"
import { DAY_MS } from "@carlnotes/contracts/time"
import { countRateLimitHit } from "@carlnotes/db/redisRateLimits"
import { CHEAP_COST_PER_MILLION_TOKENS, tokenCost } from "@carlnotes/models/budget"
import { runModelCall } from "@carlnotes/models/modelCallRetry"
import { cheapModel } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, Output } from "ai"
import { z } from "zod"
import { claimsDashboardReads, toDashboardPlaceNames, toDashboardRankedFacts } from "./dashboardAiSummaryFacts"

// reserve output for up to five AI summaries
const MAX_AI_SUMMARY_OUTPUT_TOKENS = 4096

// reserve input for all three subject selections in one call
const MAX_AI_SUMMARY_INPUT_TOKENS = 4096
const MAX_AI_SUMMARY_DOLLARS = tokenCost(
	MAX_AI_SUMMARY_INPUT_TOKENS + MAX_AI_SUMMARY_OUTPUT_TOKENS,
	CHEAP_COST_PER_MILLION_TOKENS,
)

// the most the AI summaries may cost in one UTC day on the platform's key, and the calls that allows
const PLATFORM_AI_SUMMARY_DAILY_DOLLARS = 2
const PLATFORM_AI_SUMMARY_DAILY_LIMIT = Math.floor(PLATFORM_AI_SUMMARY_DAILY_DOLLARS / MAX_AI_SUMMARY_DOLLARS)

// the daily model attempt limit per Dashboard, shared by both access levels and their retries
const DASHBOARD_AI_SUMMARY_DAILY_LIMIT = 6

// the timeout for one attempt to generate a set of AI summaries
const AI_SUMMARY_TIMEOUT_MS = 30_000

// how many days each comparison period counts
const PERIOD_DAYS = 30

// what each page's audience came to
const AUDIENCE_SUBJECTS: Record<DashboardKind, string> = {
	topicDashboard: "their topics, findings, and posts",
	podcastDashboard: "their podcasts and films",
	teamDashboard: "the team's topics, findings, and posts",
}

// the label each summary count's line gives the model
const SUMMARY_COUNT_LABELS: Record<DashboardSummaryCountKey, string> = {
	topicCount: "Topics",
	findingCount: "Findings",
	topicPostCount: "Published posts",
	viewerCount: "Visitors in the last year (people, no read count)",
	podcastCount: "Podcasts",
	podcastEpisodeCount: "Published podcast episodes",
	podcastPlayCount: "Podcast plays in the last year",
	filmPlayCount: "Film plays in the last year",
	memberCount: "Team members",
}

// the facts for one selection at one access level
type DashboardAiSummaryLines = {
	selection: DashboardChartSelection
	numberLines: string[]
	rankedFacts: string[]
	placeLines: string[]
}

export type DashboardAiSummaryInput = {
	summary: DashboardSummary
	charts: DashboardAiSummaryLines[]
}

// the allowance result for one model attempt
type DashboardAiSummaryAllowance = "taken" | "dashboardLimitReached" | "platformLimitReached"

/**
 * Builds the AI summary prompt from the counts, ranked titles and places visible at this access level.
 */
export async function buildDashboardAiSummaryPrompt({
	summary,
	charts,
}: DashboardAiSummaryInput): Promise<BuiltPrompt> {
	// the template and the facts it is written from
	const [{ template, registryPrompt }, carlWrittenVoiceBlock, summaryNamesBlock] = await Promise.all([
		fetchPromptTemplate("write-dashboard-ai-summary"),
		loadPromptFragment("carl-written-voice"),
		loadPromptFragment("dashboard-summary-names"),
	])
	const prompt = writePrompt(
		template,
		{ chartsBlock: JSON.stringify(charts) },
		{
			pageName: DASHBOARD_PAGE_NAMES[summary.dashboardKind],
			audienceSubject: AUDIENCE_SUBJECTS[summary.dashboardKind],
			maxChars: String(DASHBOARD_AI_SUMMARY_MAX_CHARS),
			selections: charts.map(({ selection }) => selection).join(", "),
			carlWrittenVoiceBlock,
			summaryNamesBlock,
		},
	)

	// the prompt with its name, for the trace
	return { prompt, name: "write-dashboard-ai-summary", registryPrompt }
}

/**
 * Returns counts, ranked titles and aggregate audience places for the AI summary.
 */
export function toDashboardAiSummaryLines({
	summary,
	series,
	selection = toDefaultDashboardSelection(summary.dashboardKind),
}: {
	summary: DashboardSummary
	series: DashboardSeries | null
	selection?: DashboardChartSelection
}): DashboardAiSummaryLines {
	// keep each selection's places with its ranking
	const placeNames = toDashboardPlaceNames(series)
	return {
		selection,
		numberLines: toNumberLines(summary, series),
		rankedFacts: toDashboardRankedFacts(selection, series),
		placeLines: placeNames.length > 0 ? placeNames.map((placeName) => `- ${placeName}`) : ["- none known"],
	}
}

/**
 * Charges one model attempt to the Dashboard's daily allowance, then to the platform's. A Dashboard past its own
 * allowance never spends the platform's.
 */
export async function takeDashboardAiSummaryAllowance(
	day: string,
	{ dashboardKind, subjectId }: DashboardSubject,
): Promise<DashboardAiSummaryAllowance> {
	// the Dashboard's own allowance
	const isWithinDashboardLimit = await countRateLimitHit({
		key: `dashboard-paragraphs:${day}:${dashboardKind}:${subjectId}`,
		rateLimitWindowMs: DAY_MS,
		limit: DASHBOARD_AI_SUMMARY_DAILY_LIMIT,
	})
	if (!isWithinDashboardLimit) {
		return "dashboardLimitReached"
	}

	// the platform's allowance on its key
	const isWithinPlatformLimit = await countRateLimitHit({
		key: `dashboard-paragraphs:${day}`,
		rateLimitWindowMs: DAY_MS,
		limit: PLATFORM_AI_SUMMARY_DAILY_LIMIT,
	})
	return isWithinPlatformLimit ? "taken" : "platformLimitReached"
}

/** Writes all AI summaries for one access level in a single request. */
export async function writeDashboardAiSummaries(
	input: DashboardAiSummaryInput,
	takeRetryAllowance?: () => Promise<boolean>,
): Promise<DashboardAiSummaries> {
	// use the selections visible at this access level
	const prompt = await buildDashboardAiSummaryPrompt(input)
	const notes = await generateDashboardAiSummaries(
		prompt,
		input.charts.map(({ selection }) => selection),
		takeRetryAllowance,
	)
	// ignore the supplied titles when checking for claims about reads
	const accepted: DashboardAiSummaries = {}
	for (const { selection, rankedFacts } of input.charts) {
		// retain other selections when one note fails
		const note = notes[selection]
		if (note && !claimsDashboardReads(withoutRankedTitles(note, rankedFacts))) {
			accepted[selection] = note
		}
	}
	return accepted
}

// remove only titles that appear in both the chart and the note
function withoutRankedTitles(note: string, rankedFacts: string[]): string {
	return rankedFacts.reduce((text, fact) => {
		const title = fact.match(/“(.+)” had /)?.[1]
		return title ? text.replaceAll(title, "") : text
	}, note)
}

/** Requests one AI summary per selection and rejects empty, repeated or oversized AI summaries. */
export async function generateDashboardAiSummaries(
	aiSummaryPrompt: BuiltPrompt,
	selections: DashboardChartSelection[],
	takeRetryAllowance?: () => Promise<boolean>,
): Promise<DashboardAiSummaries> {
	// key the response by selection so field order cannot change an AI summary's meaning
	const aiSummaryFields = Object.fromEntries(selections.map((selection) => [selection, z.string()]))
	const { output } = await runModelCall({
		label: "dashboardAiSummary",
		isPrivate: true,
		attempts: 2,
		waitDeadlineAt: Date.now() + AI_SUMMARY_TIMEOUT_MS + 5_000,
		runAttempt: async (attempt) => {
			// check the daily allowance again before a paid retry
			if (attempt > 1 && takeRetryAllowance && !(await takeRetryAllowance())) {
				throw new Error("Dashboard AI summary retry allowance exhausted")
			}
			return generateText({
				maxRetries: 0,
				output: Output.object({ schema: z.object(aiSummaryFields) }),
				model: cheapModel(),
				prompt: aiSummaryPrompt.prompt,
				maxOutputTokens: MAX_AI_SUMMARY_OUTPUT_TOKENS,
				// keep reasoning from consuming the entire allowance before the first note
				providerOptions: { openai: { reasoningEffort: "none" } },
				abortSignal: AbortSignal.timeout(AI_SUMMARY_TIMEOUT_MS),
				...promptTelemetry(aiSummaryPrompt),
			})
		},
	})

	// preserve valid AI summaries when a different field fails validation
	const aiSummaries: DashboardAiSummaries = {}
	for (const selection of selections) {
		// check each summary for length and duplication
		const aiSummary = toOneLineText(output[selection] ?? "")
		if (
			aiSummary &&
			aiSummary.length <= DASHBOARD_AI_SUMMARY_MAX_CHARS &&
			!Object.values(aiSummaries).includes(aiSummary)
		) {
			// retain the accepted selection
			aiSummaries[selection] = aiSummary
		}
	}
	// reject an empty set of summaries
	if (!Object.keys(aiSummaries).length) {
		throw new Error("Empty dashboard AI summaries")
	}
	return aiSummaries
}

// the summary strip's counts, then the last 30 days against the 30 before
function toNumberLines(summary: DashboardSummary, series: DashboardSeries | null): string[] {
	// the summary strip's lines, the count word, and the views or plays of each period, each person counted once per
	// item and day
	const summaryLines = toDashboardSummaryCounts(summary).map(
		({ countKey, count }) => `- ${SUMMARY_COUNT_LABELS[countKey]}: ${count}`,
	)
	const countWord = summary.dashboardKind === "podcastDashboard" ? "Plays" : "Visits"
	const dayCounts = sumTrendDays(series)
	const lastPeriodCount = sumCounts(dayCounts.slice(-PERIOD_DAYS))
	const priorPeriodCount = sumCounts(dayCounts.slice(-2 * PERIOD_DAYS, -PERIOD_DAYS))

	// the counts, then the two periods
	return [
		...summaryLines,
		`- ${countWord} in the last ${PERIOD_DAYS} days: ${lastPeriodCount}`,
		`- ${countWord} in the ${PERIOD_DAYS} days before that: ${priorPeriodCount}`,
	]
}

// the 90-day trend's count per day, summed across its lines, oldest first. it is the longest range with a point per
// day, and it covers both periods
function sumTrendDays(series: DashboardSeries | null): number[] {
	const quarterTrend = series?.trends["90"]
	if (!quarterTrend) {
		return []
	}
	return quarterTrend.days.map((_, i) => quarterTrend.lines.reduce((sum, { counts }) => sum + (counts[i] ?? 0), 0))
}

// counts summed
function sumCounts(counts: number[]): number {
	return counts.reduce((sum, count) => sum + count, 0)
}
