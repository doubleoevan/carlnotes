// The platform Dashboard note draws from published counts, gains, ranked titles and audience places.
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
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateDashboardParagraph } from "./dashboardParagraph"
import { toDashboardPlaceNames, toDashboardRankedFacts } from "./dashboardParagraphFacts"

/** Builds the sentences Carl can use from the two completed windows. */
export function toPlatformDashboardFacts(
	window: PlatformDashboardWindow,
	current: PlatformDashboardSummary,
	previous: PlatformDashboardSummary,
	series?: Partial<Record<PlatformDashboardSelection, DashboardSeries>>,
) {
	const when = window === "day" ? "Yesterday" : "Over the last seven days"
	const prior = window === "day" ? "the day before" : "the previous week"
	const facts = [
		`${when}, ${toCountLabel(current.visitorCount, "visitor")} stopped by.`,
		`Films had ${toCountLabel(current.filmPlayCount, "play")} and podcasts had ${toCountLabel(current.podcastPlayCount, "play")}.`,
	]
	// Only increases are eligible for a comparison.
	for (const [key, label] of [
		["visitorCount", "visitor"],
		["filmPlayCount", "film play"],
		["podcastPlayCount", "podcast play"],
	] as const) {
		const gain = current[key] - previous[key]
		if (gain > 0) {
			facts.push(`There ${gain === 1 ? "was" : "were"} ${gain} more ${label}${gain === 1 ? "" : "s"} than ${prior}.`)
		}
	}
	return [...facts, ...toChartFacts(series)]
}

// The ranked items and audience places in the published chart selections.
function toChartFacts(series?: Partial<Record<PlatformDashboardSelection, DashboardSeries>>): string[] {
	const facts: string[] = []
	// Each title belongs to one chart. Geography describes that selection as a whole.
	for (const selection of platformDashboardSelections) {
		const selectedSeries = series?.[selection]
		if (selectedSeries) {
			facts.push(...toDashboardRankedFacts(selection, selectedSeries, 1))
		}
	}
	const placeAudiences = {
		topic: "Topic visitors",
		finding: "Finding visitors",
		topicPost: "Post visitors",
		audio: "Podcast listeners",
		video: "Film viewers",
	}
	for (const selection of platformDashboardSelections) {
		const places = toDashboardPlaceNames(series?.[selection] ?? null).slice(0, 2)
		if (places.length) {
			facts.push(`${placeAudiences[selection]} came from ${places.join(" and ")}.`)
			break
		}
	}
	return facts
}

/** Returns the selected statements when the model supplies two to four distinct, valid indices. */
export async function writePlatformDashboardParagraph(window: PlatformDashboardWindow, facts: string[]) {
	const [{ template, registryPrompt }, carlWrittenVoiceBlock] = await Promise.all([
		fetchPromptTemplate("write-platform-dashboard-paragraph"),
		loadPromptFragment("carl-written-voice"),
	])
	const prompt = writePrompt(
		template,
		{ candidateFacts: JSON.stringify(facts.map((fact, index) => [index + 1, fact])) },
		{ window: window === "week" ? "the last seven days" : "yesterday", carlWrittenVoiceBlock },
	)
	const result = await generateDashboardParagraph({
		name: "write-platform-dashboard-paragraph",
		prompt,
		registryPrompt,
	})
	// Resolve selections against the original strings so punctuation in a title survives intact.
	let choices: unknown
	try {
		choices = JSON.parse(result)
	} catch {
		return null
	}
	if (
		!Array.isArray(choices) ||
		choices.length < 2 ||
		choices.length > 4 ||
		new Set(choices).size !== choices.length ||
		choices.some((id) => !Number.isInteger(id) || id < 1 || id > facts.length)
	) {
		return null
	}
	const paragraph = choices.map((id) => facts[id - 1]).join(" ")
	return paragraph.length <= DASHBOARD_PARAGRAPH_MAX_CHARS ? paragraph : null
}
