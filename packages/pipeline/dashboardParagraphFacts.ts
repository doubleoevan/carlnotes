import { toCountryName } from "@carlnotes/contracts/countryNames"
import {
	type DashboardChartSelection,
	type DashboardPin,
	type DashboardSeries,
	toDashboardPlayFormat,
} from "@carlnotes/contracts/dashboards"
import { toCountLabel, toOneLineText } from "@carlnotes/contracts/text"

const MAX_PARAGRAPH_PLACES = 3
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
	const metric = toDashboardPlayFormat(selection) ? "play" : "visitor"
	return (series?.bars ?? []).slice(0, limit).flatMap(({ title, count }) => {
		const name = toOneLineText(title)
		return name && name.length <= 120 && count > 0
			? [`${itemLabels[selection]} “${name}” had ${toCountLabel(count, metric)}.`]
			: []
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

	// the places with the most people first, up to the paragraph's limit
	return [...peopleByPlaceName]
		.sort((first, second) => second[1] - first[1])
		.map(([placeName]) => placeName)
		.slice(0, MAX_PARAGRAPH_PLACES)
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
