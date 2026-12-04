// Carl's note draws from the same completed public windows as the platform Dashboard.
import { DASHBOARD_PARAGRAPH_MAX_CHARS, type DashboardSeries } from "@carlnotes/contracts/dashboards"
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
import { generateDashboardParagraph } from "./dashboardParagraph"
import { toDashboardPlaceNames, toDashboardRankedItems } from "./dashboardParagraphFacts"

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
	// include one leader from each chart, without any per-title location data
	const rankedItems = platformDashboardSelections.flatMap((selection) =>
		toDashboardRankedItems(selection, series[selection] ?? null, 1),
	)
	const audience = toPlatformDashboardAudience(series)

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
	return { numbers, rankedItems, audience }
}

// use up to two places from the first chart with a known audience
function toPlatformDashboardAudience(series: PlatformDashboardSeries) {
	const audiences = {
		topic: "Topic visitors",
		finding: "Finding visitors",
		topicPost: "Post visitors",
		audio: "Podcast listeners",
		video: "Film viewers",
	}
	for (const selection of platformDashboardSelections) {
		// count places across the whole chart
		const places = toDashboardPlaceNames(series[selection] ?? null).slice(0, 2)
		if (places.length) {
			return { label: audiences[selection], places }
		}
	}
	return null
}

/** Identifies the effective wording, including Carl's shared voice, before any random data fences are added. */
export async function loadPlatformDashboardPrompt() {
	// use the same identity for matching bundled and registry copies
	const [source, carlWrittenVoiceBlock] = await Promise.all([
		fetchPromptTemplate("write-platform-dashboard-paragraph"),
		loadPromptFragment("carl-written-voice"),
	])
	const template = stripFrontmatter(source.template).trim()
	const hash = new Bun.CryptoHasher("sha256").update(JSON.stringify([template, carlWrittenVoiceBlock])).digest("hex")
	return { template, registryPrompt: source.registryPrompt, carlWrittenVoiceBlock, hash }
}

/** Writes Carl's note from the public facts for this edition. */
export async function writePlatformDashboardParagraph(
	window: PlatformDashboardWindow,
	facts: PlatformDashboardFacts,
	source?: PlatformDashboardPrompt,
): Promise<string | null> {
	// fence everything that contains a title or location
	const { template, registryPrompt, carlWrittenVoiceBlock } = source ?? (await loadPlatformDashboardPrompt())
	const prompt = writePrompt(
		template,
		{ rankedItemsBlock: JSON.stringify(facts.rankedItems), audienceBlock: JSON.stringify(facts.audience) },
		{
			window: window === "week" ? "the last seven days" : "yesterday",
			maxChars: String(DASHBOARD_PARAGRAPH_MAX_CHARS),
			numbersBlock: facts.numbers.join("\n"),
			carlWrittenVoiceBlock,
		},
	)

	// leave a rejected note eligible for the next rebuild
	const paragraph = await generateDashboardParagraph({
		name: "write-platform-dashboard-paragraph",
		prompt,
		registryPrompt,
	})
	return isPlatformDashboardParagraphValid(paragraph, facts) ? paragraph : null
}

// require a chart leader when available and check the numbers outside the titles
function isPlatformDashboardParagraphValid(paragraph: string, { rankedItems, numbers }: PlatformDashboardFacts) {
	// reject missing titles, wrong counts and replies cut off by the model limit
	if (!/[.!?]$/.test(paragraph) || paragraph.length > DASHBOARD_PARAGRAPH_MAX_CHARS) {
		return false
	}
	const namedItems = rankedItems.filter(({ title }) => paragraph.includes(title))
	if (rankedItems.length && !namedItems.some(({ count }) => paragraph.includes(count))) {
		return false
	}

	// a number inside a title is never a visitor or play count
	const prose = namedItems.reduce((text, { title }) => text.replaceAll(title, ""), paragraph)

	// each title comes from one chart with its own unit
	if (/\b(?:every|all|both|multiple) (?:\w+ )?(?:charts?|rankings?|lists?|categor(?:y|ies))\b/i.test(prose)) {
		return false
	}

	// allow only the supplied counts and positive comparisons
	const counts = new Set([...numbers, ...namedItems.map(({ count }) => count)].join(" ").match(/\d+(?:,\d{3})*/g))
	const claims = prose.match(/\d+(?:,\d{3})*/g) ?? []
	return (
		!/\b(fewer|less|declined|dropped by \d|decreased|down by)\b|https?:\/\//i.test(prose) &&
		claims.every((claim) => counts.has(claim))
	)
}
