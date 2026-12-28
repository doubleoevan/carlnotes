// Carl's note draws from the same completed public windows as the platform Dashboard.
import { DASHBOARD_AI_SUMMARY_MAX_CHARS, type DashboardSeries } from "@carlnotes/contracts/dashboards"
import {
	type PlatformDashboardSelection,
	type PlatformDashboardSummary,
	type PlatformDashboardWindow,
	platformDashboardSelections,
} from "@carlnotes/contracts/platformDashboard"
import { toCountLabel } from "@carlnotes/contracts/text"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { stripFrontmatter, writePrompt } from "@carlnotes/models/prompts/write"
import { generateDashboardAiSummaries } from "./dashboardAiSummary"
import {
	claimsDashboardReads,
	NO_DASHBOARD_RANKING,
	toDashboardPlaceNames,
	toDashboardRankedItems,
} from "./dashboardAiSummaryFacts"

type PlatformDashboardSeries = Partial<Record<PlatformDashboardSelection, DashboardSeries>>
type PlatformDashboardFacts = ReturnType<typeof toPlatformDashboardFacts>
export type PlatformDashboardPrompt = Awaited<ReturnType<typeof loadPlatformDashboardPrompt>>

/** Keeps public chart leaders and audience locations separate from the platform totals and gains. */
export function toPlatformDashboardFacts(
	window: PlatformDashboardWindow,
	current: PlatformDashboardSummary,
	previous: PlatformDashboardSummary,
	series: PlatformDashboardSeries = {},
) {
	// keep places with their own selection when two rankings share a title
	const charts = platformDashboardSelections.map((selection) => {
		const chart = series[selection] ?? null
		const rankedItems = toDashboardRankedItems(selection, chart, 1)
		const hasActivity = chart?.bars.some(({ count }) => count > 0) ?? false
		return {
			selection,
			rankedItems,
			hasActivity,
			places: toDashboardPlaceNames(chart).slice(0, 2),
			...(!hasActivity && { ranking: NO_DASHBOARD_RANKING }),
		}
	})

	// compare each total with the preceding window only when it rose
	const numbers: string[] = []
	const prior = window === "day" ? "the day before" : "the previous week"
	for (const [key, label] of [
		["visitorCount", "visitor"],
		["filmPlayCount", "film play"],
		["podcastPlayCount", "podcast play"],
	] as const) {
		// keep each gain with its own total and unit
		const gain = current[key] - previous[key]
		const comparison = gain > 0 ? `, ${toCountLabel(gain, `more ${label}`)} than ${prior}` : ""
		numbers.push(toCountLabel(current[key], label) + comparison)
	}
	return { numbers, charts }
}

/** Identifies the effective wording, including Carl's shared voice, before any random data fences are added. */
export async function loadPlatformDashboardPrompt() {
	// use the same identity for matching bundled and registry copies
	const [dashboardPrompt, carlWrittenVoiceBlock, summaryNamesBlock] = await Promise.all([
		fetchPromptTemplate("write-platform-dashboard-ai-summary"),
		loadPromptFragment("carl-written-voice"),
		loadPromptFragment("dashboard-summary-names"),
	])
	const promptTemplate = stripFrontmatter(dashboardPrompt.template).trim()
	const promptHash = new Bun.CryptoHasher("sha256")
		.update(JSON.stringify([promptTemplate, carlWrittenVoiceBlock, summaryNamesBlock]))
		.digest("hex")
	return {
		template: promptTemplate,
		registryPrompt: dashboardPrompt.registryPrompt,
		carlWrittenVoiceBlock,
		summaryNamesBlock,
		hash: promptHash,
	}
}

/** Writes one AI summary for each public selection in the window. */
export async function writePlatformDashboardAiSummaries(
	window: PlatformDashboardWindow,
	facts: PlatformDashboardFacts,
	dashboardPrompt?: PlatformDashboardPrompt,
): Promise<Partial<Record<PlatformDashboardSelection, string>> | null> {
	// fence everything that contains a title or location
	const { template, registryPrompt, carlWrittenVoiceBlock, summaryNamesBlock } =
		dashboardPrompt ?? (await loadPlatformDashboardPrompt())
	const prompt = writePrompt(
		template,
		{ chartsBlock: JSON.stringify(facts.charts) },
		{
			window: window === "week" ? "the last seven days" : "yesterday",
			maxChars: String(DASHBOARD_AI_SUMMARY_MAX_CHARS),
			selections: facts.charts.map(({ selection }) => selection).join(", "),
			numbersBlock: facts.numbers.join("\n"),
			carlWrittenVoiceBlock,
			summaryNamesBlock,
		},
	)

	// request all five AI summaries together
	const generatedAiSummaries = await generateDashboardAiSummaries(
		{
			name: "write-platform-dashboard-ai-summary",
			prompt,
			registryPrompt,
		},
		facts.charts.map(({ selection }) => selection),
	)
	const acceptedAiSummaries: Partial<Record<PlatformDashboardSelection, string>> = {}
	// allow the site-wide visitor total only for Topics
	const totalBySelection = {
		topic: facts.numbers[0],
		audio: facts.numbers[2],
		video: facts.numbers[1],
		finding: "",
		topicPost: "",
	}
	for (const { selection, rankedItems, hasActivity } of facts.charts) {
		// leave an active chart with no usable title to the count-only page fallback
		if (hasActivity && !rankedItems.length) {
			continue
		}
		// keep the one quiet sentence requested for a missing ranking, without later guesses
		const note = generatedAiSummaries[selection]
		const quiet = !hasActivity && note?.match(/^[^.!?]*\bquiet\b[^.!?]*[.!?]/i)?.[0]
		const aiSummary = quiet || note
		if (aiSummary && isPlatformDashboardAiSummaryValid(aiSummary, rankedItems, totalBySelection[selection] ?? "")) {
			// keep summaries that pass validation
			acceptedAiSummaries[selection] = aiSummary
		}
	}
	return Object.keys(acceptedAiSummaries).length ? acceptedAiSummaries : null
}

// check the leading title and the numbers outside it
function isPlatformDashboardAiSummaryValid(
	aiSummary: string,
	rankedItems: ReturnType<typeof toDashboardRankedItems>,
	total: string,
): boolean {
	// reject missing titles, wrong counts and replies cut off by the model limit
	if (!/[.!?]$/.test(aiSummary) || aiSummary.length > DASHBOARD_AI_SUMMARY_MAX_CHARS) {
		return false
	}
	const namedItems = rankedItems.filter(({ title }) => aiSummary.includes(title))
	if (rankedItems.length && !namedItems.some(({ count }) => aiSummary.includes(count))) {
		return false
	}

	// a number inside a title is never a visitor or play count
	const prose = namedItems.reduce((text, { title }) => text.replaceAll(title, ""), aiSummary)

	// each title comes from one chart with its own unit
	if (/\b(?:every|all|both|multiple) (?:\w+ )?(?:charts?|rankings?|lists?|categor(?:y|ies))\b/i.test(prose)) {
		return false
	}

	// keep an unranked category from implying no activity
	if (!rankedItems.length && /\b(?:reads?|(?:no|zero|0) (?:visitors?|plays?))\b/i.test(prose)) {
		return false
	}
	// reject offers and unsupported claims about reads outside the supplied titles
	if (claimsDashboardReads(prose) || /\b(?:plans?|prices?|pricing|upgrades?)\b/i.test(prose)) {
		return false
	}

	// allow only the supplied counts and positive comparisons
	const counts = new Set([total, ...namedItems.map(({ count }) => count)].join(" ").match(/\d+(?:,\d{3})*/g))
	const claims = prose.match(/\d+(?:,\d{3})*/g) ?? []
	return (
		!/\b(fewer|less|declined|dropped by \d|decreased|down by)\b|https?:\/\//i.test(prose) &&
		claims.every((claim) => counts.has(claim))
	)
}
