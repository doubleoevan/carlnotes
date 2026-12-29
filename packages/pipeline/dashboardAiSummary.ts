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
import {
	type DashboardAiSummaryAllowance,
	reserveDashboardAiSummary,
	type SettleDashboardCost,
} from "@carlnotes/db/dashboardAiSummaryBudget"
import { tokenCost } from "@carlnotes/models/budget"
import { IncompleteModelOutputError, runModelCall } from "@carlnotes/models/modelCallRetry"
import { haikuModel } from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate, promptTelemetry } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output } from "ai"
import { z } from "zod"
import { hasUnsupportedDashboardClaim, toDashboardPlaceNames, toDashboardRankedFacts } from "./dashboardAiSummaryFacts"

// reserve output for up to five AI summaries
const MAX_AI_SUMMARY_OUTPUT_TOKENS = 8192

// bound input by UTF-8 bytes and leave room for the response schema and message framing
const MAX_AI_SUMMARY_INPUT_TOKENS = 8192
const AI_SUMMARY_FRAMING_TOKENS = 1024

// Reserve the Dashboard writer's highest input rate, including a cache write, until the receipt arrives.
function dashboardWriterCost(usage: { inputTokens?: number; outputTokens?: number }): number {
	return (
		tokenCost(usage.inputTokens ?? MAX_AI_SUMMARY_INPUT_TOKENS, 0.125) +
		tokenCost(usage.outputTokens ?? MAX_AI_SUMMARY_OUTPUT_TOKENS, 0.5)
	)
}

// hold the maximum until the model reports its actual cost
const AI_SUMMARY_BUDGET = {
	maxDollars: dashboardWriterCost({
		inputTokens: MAX_AI_SUMMARY_INPUT_TOKENS,
		outputTokens: MAX_AI_SUMMARY_OUTPUT_TOKENS,
	}),
	dailyDollars: 2,
	subjectAttempts: 6,
}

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
 * Reserves each attempt against the shared UTC budget and the subject limit across both access levels.
 */
export function takeDashboardAiSummaryAllowance(subject: DashboardSubject): Promise<DashboardAiSummaryAllowance> {
	return reserveDashboardAiSummary({ ...AI_SUMMARY_BUDGET, subject })
}

/**
 * Reserves each public request against the shared UTC budget.
 */
export async function takePlatformAiSummaryAllowance(): Promise<SettleDashboardCost | null> {
	const platformAllowance = await reserveDashboardAiSummary(AI_SUMMARY_BUDGET)
	return typeof platformAllowance === "function" ? platformAllowance : null
}

/**
 * Writes the AI summaries for one access level, with one retry for missing results.
 */
export async function writeDashboardAiSummaries(
	input: DashboardAiSummaryInput,
	takeAttemptAllowance?: () => Promise<SettleDashboardCost | null>,
): Promise<DashboardAiSummaries> {
	// use the selections visible at this access level
	const prompt = await buildDashboardAiSummaryPrompt(input)
	return generateDashboardAiSummaries(
		prompt,
		input.charts.map(({ selection }) => selection),
		(aiSummaries) => toSubjectDashboardAiSummaries(input, aiSummaries),
		takeAttemptAllowance,
	)
}

function toSubjectDashboardAiSummaries(
	input: DashboardAiSummaryInput,
	aiSummaries: DashboardAiSummaries,
): DashboardAiSummaries {
	// ignore the supplied titles when checking for claims about reads
	const acceptedAiSummaries: DashboardAiSummaries = {}
	for (const { selection, rankedFacts } of input.charts) {
		// retain other selections when one AI summary fails
		const note = aiSummaries[selection]
		// Keep a complete quiet observation without guesses about why nobody came.
		const noVisitors = "viewerCount" in input.summary && input.summary.viewerCount === 0
		const quiet = noVisitors && note?.match(/^[^.!?]*\b(?:nobody|no one|no visitors)\b[^.!?]*[.!?]/i)?.[0]
		const aiSummary = quiet || note
		if (!aiSummary) {
			continue
		}
		const prose = withoutRankedTitles(aiSummary, rankedFacts)
		// Check the voice on ranked charts independently of the supplied title.
		if (rankedFacts.some((fact) => fact.includes("“")) && !/\bI\b/.test(prose)) {
			continue
		}
		// A chart value is a count, never an ordinal rank.
		if (!hasUnsupportedDashboardClaim(prose) && !/\b(?:\d+(?:st|nd|rd|th)|this year)\b/i.test(prose)) {
			acceptedAiSummaries[selection] = aiSummary
		}
	}
	return acceptedAiSummaries
}

// remove only titles that appear in both the chart and the AI summary
function withoutRankedTitles(aiSummary: string, rankedFacts: string[]): string {
	return rankedFacts.reduce((text, rankedFact) => {
		const rankedTitle = rankedFact.match(/“(.+)” had /)?.[1]
		return rankedTitle ? text.replaceAll(rankedTitle, "") : text
	}, aiSummary)
}

// bill a response with measured usage even when its structured output fails
async function settleDashboardUsage(
	settleRequestCost: SettleDashboardCost | undefined,
	modelResponse: { headers?: Record<string, string> } | undefined,
	tokenUsage: { inputTokens?: number; outputTokens?: number } | undefined,
): Promise<void> {
	if (!settleRequestCost) {
		return
	}
	// keep the full hold unless the receipt or both token counts are available
	const billedDollars = Number(modelResponse?.headers?.["x-litellm-response-cost"])
	if (Number.isFinite(billedDollars) && billedDollars > 0) {
		await settleRequestCost(billedDollars)
	} else if (tokenUsage?.inputTokens !== undefined && tokenUsage.outputTokens !== undefined) {
		await settleRequestCost(dashboardWriterCost(tokenUsage))
	}
}

/**
 * Keeps each usable AI summary across a batch and its retry.
 */
export async function generateDashboardAiSummaries(
	aiSummaryPrompt: BuiltPrompt,
	selections: DashboardChartSelection[],
	validateSummaries: (aiSummaries: DashboardAiSummaries) => DashboardAiSummaries,
	takeAttemptAllowance?: () => Promise<SettleDashboardCost | null>,
): Promise<DashboardAiSummaries> {
	// leave an oversized batch to the page fallback before spending any tokens
	if (Buffer.byteLength(aiSummaryPrompt.prompt) + AI_SUMMARY_FRAMING_TOKENS > MAX_AI_SUMMARY_INPUT_TOKENS) {
		throw new Error("Dashboard AI summary input exceeds its allowance")
	}
	// key the response by selection so field order cannot change an AI summary's meaning
	const aiSummaryFields = Object.fromEntries(selections.map((selection) => [selection, z.string()]))
	const retainedAiSummaries: DashboardAiSummaries = {}
	return runModelCall({
		label: "dashboardAiSummary",
		isPrivate: true,
		attempts: 2,
		waitDeadlineAt: Date.now() + AI_SUMMARY_TIMEOUT_MS + 5_000,
		runAttempt: async (attempt) => {
			// reserve each request only after checking the prompt size
			const settleRequestCost = await takeAttemptAllowance?.()
			if (settleRequestCost === null) {
				return retainedAiSummaries
			}
			const generatedSummaries = await generateText({
				maxRetries: 0,
				output: Output.object({ schema: z.object(aiSummaryFields) }),
				model: haikuModel(),
				prompt: aiSummaryPrompt.prompt,
				maxOutputTokens: MAX_AI_SUMMARY_OUTPUT_TOKENS,
				abortSignal: AbortSignal.timeout(AI_SUMMARY_TIMEOUT_MS),
				...promptTelemetry(aiSummaryPrompt),
			})
				.catch(async (error: unknown) => {
					// account for a schema failure even when the SDK rejects before returning a result
					if (NoObjectGeneratedError.isInstance(error)) {
						await settleDashboardUsage(settleRequestCost, error.response, error.usage)
					}
					throw error
				})
				.then(async (modelResult) => {
					// charge the reply before accessing a field that can fail validation
					await settleDashboardUsage(settleRequestCost, modelResult.response, modelResult.usage)
					return modelResult.output
				})
				.catch((error: unknown) => {
					// retry an empty response under a new reservation
					if (NoOutputGeneratedError.isInstance(error)) {
						throw new IncompleteModelOutputError("Empty dashboard AI summaries")
					}
					throw error
				})
			// keep each valid selection while another may need a retry
			const aiSummaries = validateSummaries(toCheckedDashboardSummaries(generatedSummaries, selections))
			for (const selection of selections) {
				const aiSummary = aiSummaries[selection]
				if (aiSummary && !retainedAiSummaries[selection] && !Object.values(retainedAiSummaries).includes(aiSummary)) {
					retainedAiSummaries[selection] = aiSummary
				}
			}
			// give a partial batch one chance to fill in missing fields
			if (
				!Object.keys(retainedAiSummaries).length ||
				(attempt === 1 && selections.some((selection) => !retainedAiSummaries[selection]))
			) {
				throw new IncompleteModelOutputError("Missing dashboard AI summary")
			}
			return retainedAiSummaries
		},
	}).catch((error: unknown) => {
		if (Object.keys(retainedAiSummaries).length) {
			return retainedAiSummaries
		}
		throw error
	})
}

// validate each paid response before deciding whether to retry
function toCheckedDashboardSummaries(
	generatedSummaries: Record<string, string>,
	selections: DashboardChartSelection[],
): DashboardAiSummaries {
	// preserve valid AI summaries when a different field fails validation
	const aiSummaries: DashboardAiSummaries = {}
	for (const selection of selections) {
		// check each summary for length and duplication
		const aiSummary = toOneLineText(generatedSummaries[selection] ?? "")
		if (
			aiSummary &&
			aiSummary.length <= DASHBOARD_AI_SUMMARY_MAX_CHARS &&
			!Object.values(aiSummaries).includes(aiSummary)
		) {
			// keep this selection
			aiSummaries[selection] = aiSummary
		}
	}
	return aiSummaries
}

// the summary strip's counts, then the last 30 days against the 30 before
function toNumberLines(summary: DashboardSummary, series: DashboardSeries | null): string[] {
	// the summary strip's lines, the count word, and the views or plays of each period, each person counted once per
	// item and day
	const summaryLines = toDashboardSummaryCounts(summary)
		.filter(({ countKey }) => !("viewerCount" in summary && summary.viewerCount === 0) || countKey === "viewerCount")
		.map(({ countKey, count }) => `- ${SUMMARY_COUNT_LABELS[countKey]}: ${count}`)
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
