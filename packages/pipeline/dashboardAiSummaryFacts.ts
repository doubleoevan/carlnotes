import { toCountryName } from "@carlnotes/contracts/countryNames"
import {
	type DashboardChartSelection,
	type DashboardPin,
	type DashboardSeries,
	toDashboardAiSummaryTitle,
	toDashboardFallback,
	toDashboardPlayFormat,
} from "@carlnotes/contracts/dashboards"
import { toCountLabel } from "@carlnotes/contracts/text"

export const NO_DASHBOARD_RANKING =
	"No ranked item. The category is quiet. A missing ranking gives no visitor, read or play count."

// Keep unsupported counts, locations and reader ownership out of both Dashboard notes.
export function hasUnsupportedDashboardClaim(prose: string): boolean {
	const guessesAboutReaders =
		/\b(?:your|our|you have|you['’]ve|as far (?:away |afield )?as|all the way from|farthest|furthest|I stopped by|I visited|with my friend)\b/i
	const guessesAboutRanks =
		/\b(?:only (?:title|topic|episode|film) with|the only one|the whole crowd|nothing (?:new )?(?:posted|published))\b/i
	// Check the prose after removing supplied titles that may themselves mention reads.
	return (
		guessesAboutReaders.test(prose) ||
		guessesAboutRanks.test(prose) ||
		/\b(?:(?:nobody|no one|(?:no|zero|[\d,]+) people) read|(?:no|zero|\d+) reads?|read [\d,]+ times)\b/i.test(prose)
	)
}

const MAX_AI_SUMMARY_PLACES = 3
const itemLabels = {
	topic: "Topic",
	finding: "Finding",
	topicPost: "Post",
	audio: "Podcast episode",
	video: "Film",
	both: "Episode",
}

/** The leading visible titles and their chart counts, in the order shown on the page. */
export function toDashboardRankedFacts(
	selection: DashboardChartSelection,
	series: DashboardSeries | null,
	limit = 2,
): string[] {
	// distinguish a missing ranking from a measured zero
	const items = toDashboardRankedItems(selection, series, limit)
	if (!items.length) {
		// keep the count if a long or blank title cannot appear in the note
		const leader = series?.bars.find(({ count }) => count > 0)
		return [leader ? toDashboardFallback(selection, leader) : NO_DASHBOARD_RANKING]
	}
	return items.map(({ label, title, count }) => `${label} “${title}” had ${count}.`)
}

/** Keeps each public title paired with the count and unit shown in its chart. */
export function toDashboardRankedItems(
	selection: DashboardChartSelection,
	series: DashboardSeries | null,
	limit: number,
) {
	// leave ids, links and empty or oversized titles out of Carl's inputs
	const metric = toDashboardPlayFormat(selection) ? "play" : "visitor"
	return (series?.bars ?? []).slice(0, limit).flatMap((bar) => {
		// keep only a title the note can show in full
		const title = toDashboardAiSummaryTitle(bar)
		return title ? [{ label: itemLabels[selection], title, count: toCountLabel(bar.count, metric) }] : []
	})
}

// Group a city's postal codes before ranking places by audience.
export function toDashboardPlaceNames(series: DashboardSeries | null): string[] {
	// each place's people, summed over its pins
	const peopleByPlaceName = new Map<string, number>()
	for (const pin of series?.pins ?? []) {
		const placeName = toPlaceName(pin)
		if (placeName && pin.peopleCount > 0 && placeName.length <= 120) {
			peopleByPlaceName.set(placeName, (peopleByPlaceName.get(placeName) ?? 0) + pin.peopleCount)
		}
	}

	// the places with the most people first, up to the AI summary's limit
	return [...peopleByPlaceName]
		.sort((first, second) => second[1] - first[1])
		.map(([placeName]) => placeName)
		.slice(0, MAX_AI_SUMMARY_PLACES)
}

// A city and region can have the same name, as in Berlin.
function toPlaceName({ city, region, country }: DashboardPin): string | null {
	const countryName = toCountryName(country)
	if (!countryName) {
		return null
	}
	const regionName = region === city ? null : region
	return [city, regionName, countryName].filter(Boolean).join(", ")
}
