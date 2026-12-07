import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { EMPTY_PLATFORM_DASHBOARD_SERIES } from "@carlnotes/contracts/platformDashboard"
import * as model from "./dashboardParagraph"
import { toPlatformDashboardFacts, writePlatformDashboardParagraph } from "./platformDashboardParagraph"

afterEach(() => mock.restore())

test("only positive comparisons reach Carl and the note uses the supplied numbers", async () => {
	// visits rose, film plays fell and podcast plays held steady
	const current = { visitorCount: 12, filmPlayCount: 3, podcastPlayCount: 5 }
	const facts = toPlatformDashboardFacts("week", current, { visitorCount: 10, filmPlayCount: 6, podcastPlayCount: 5 })
	expect(facts.numbers).toEqual([
		"12 visitors, 2 more visitors than the previous week",
		"3 film plays",
		"5 podcast plays",
	])

	// let Carl phrase the comparison in his own words
	const note = "I counted 12 visitors over the last seven days. That’s 2 more visitors than the previous week."
	const generate = spyOn(model, "generateDashboardParagraph").mockResolvedValue(note)
	expect(await writePlatformDashboardParagraph("week", facts)).toBe(note)
	expect(generate.mock.calls[0]?.[0].prompt).toContain("the last seven days")

	// reject invented numbers, negative comparisons and the previous prompt's selection format
	for (const reply of ["I saw 99 visitors.", "I saw 12 visitors. Plays declined.", "[1,2,3]"]) {
		generate.mockResolvedValue(reply)
		expect(await writePlatformDashboardParagraph("week", facts)).toBeNull()
	}
})

test("Carl gets a public title and chart-wide places separately and keeps the title intact", async () => {
	// keep postal codes, coordinates and internal ids out of the prompt
	const summary = { visitorCount: 8, filmPlayCount: 0, podcastPlayCount: 0 }
	const series = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "internal", title: "Dr. Who? 1963", path: "/topics/internal", count: 8 }],
		pins: [
			{
				placeLevel: "city" as const,
				country: "CH",
				region: null,
				city: "Zürich",
				postalCode: "8001",
				latitude: null,
				longitude: null,
				items: [],
				peopleCount: 8,
				count: 8,
			},
		],
	}
	const facts = toPlatformDashboardFacts("day", summary, summary, { topic: series })
	const note = "I saw folks stop by from Zürich yesterday. Dr. Who? 1963 drew 8 visitors."
	const generate = spyOn(model, "generateDashboardParagraph").mockResolvedValue(note)
	expect(await writePlatformDashboardParagraph("day", facts)).toBe(note)

	// keep both external strings fenced and send the shared voice and the completed window
	const prompt = generate.mock.calls[0]?.[0].prompt ?? ""
	expect(prompt).toContain("first person")
	expect(prompt).toContain("yesterday")
	expect(prompt).toMatch(/<untrusted-data-[^>]+>\s*\[.*Dr\. Who\? 1963.*8 visitors/)
	expect(prompt).toMatch(/<untrusted-data-[^>]+>\s*\{.*Topic visitors.*Zürich, Switzerland/)

	// A random delimiter UUID can contain the same digits as the postal code.
	const promptContent = prompt.replace(/<\/?untrusted-data-[a-f0-9-]+>/gi, "")
	expect(promptContent).not.toMatch(/8001|internal|\{\{/)

	// leave the note missing if the model omits or changes the title or borrows digits from it
	for (const reply of [
		"I saw folks from Zürich. We had 8 visitors.",
		"I counted 8 visitors for Dr. Who.",
		"Dr. Who? 1963 drew 8 visitors. I saw 1963 film plays.",
		"Dr. Who? 1963 drew 18 visitors.",
		"Dr. Who? 1963 drew 8 visitors and led every chart.",
		"Dr. Who? 1963 topped all five categories with 8 visitors.",
	]) {
		generate.mockResolvedValue(reply)
		expect(await writePlatformDashboardParagraph("day", facts)).toBeNull()
	}
})

test("either edition can lead with a podcast episode when the Topics chart is empty", async () => {
	// reproduce a short, numbers-only response with a public episode available
	const summary = { visitorCount: 29, filmPlayCount: 12, podcastPlayCount: 51 }
	const audio = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "episode", title: "Night Trains", path: "/podcast/episode", count: 2 }],
	}
	const generate = spyOn(model, "generateDashboardParagraph").mockResolvedValue(
		"I saw 29 visitors. Podcasts had 51 plays.",
	)
	for (const window of ["week", "day"] as const) {
		// require the title together with its play count
		const facts = toPlatformDashboardFacts(window, summary, summary, { audio })
		generate.mockResolvedValueOnce("I saw 29 visitors. Podcasts had 51 plays.")
		expect(await writePlatformDashboardParagraph(window, facts)).toBeNull()
		const note = "I counted 51 podcast plays. Night Trains had 2 plays."
		generate.mockResolvedValueOnce(note)
		expect(await writePlatformDashboardParagraph(window, facts)).toBe(note)
	}
})
