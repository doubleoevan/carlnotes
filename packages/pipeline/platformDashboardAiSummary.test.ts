import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { EMPTY_PLATFORM_DASHBOARD_SERIES } from "@carlnotes/contracts/platformDashboard"
import * as model from "./dashboardAiSummary"
import { toPlatformDashboardFacts, writePlatformDashboardAiSummaries } from "./platformDashboardAiSummary"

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
	const generate = spyOn(model, "generateDashboardAiSummaries").mockResolvedValue({ topic: note })
	expect(await writePlatformDashboardAiSummaries("week", facts)).toEqual({ topic: note })
	expect(generate.mock.calls[0]?.[0].prompt).toContain("the last seven days")

	// reject invented numbers, negative comparisons and the previous prompt's selection format
	for (const reply of ["I saw 99 visitors.", "I saw 12 visitors. Plays declined.", "[1,2,3]"]) {
		generate.mockResolvedValue({ topic: reply })
		expect(await writePlatformDashboardAiSummaries("week", facts)).toBeNull()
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
	const generate = spyOn(model, "generateDashboardAiSummaries").mockResolvedValue({ topic: note })
	expect(await writePlatformDashboardAiSummaries("day", facts)).toEqual({ topic: note })

	// keep both external strings fenced and send the shared voice and the completed window
	const prompt = generate.mock.calls[0]?.[0].prompt ?? ""
	expect(prompt).toContain("first person")
	expect(prompt).toContain("yesterday")
	expect(prompt).toMatch(/<untrusted-data-[^>]+>\s*\[.*Dr\. Who\? 1963.*8 visitors/)
	expect(prompt).toMatch(/<untrusted-data-[^>]+>\s*\[.*"topic".*Zürich, Switzerland/)
	expect(prompt.replace(/<\/?untrusted-data-[a-f0-9-]+>/gi, "")).not.toMatch(/8001|internal|\{\{/)

	// leave the note missing if the model omits or changes the title or borrows digits from it
	for (const reply of [
		"I saw folks from Zürich. We had 8 visitors.",
		"I counted 8 visitors for Dr. Who.",
		"Dr. Who? 1963 drew 8 visitors. I saw 1963 film plays.",
		"Dr. Who? 1963 drew 18 visitors.",
		"Dr. Who? 1963 drew 8 visitors and led every chart.",
		"Dr. Who? 1963 topped all five categories with 8 visitors.",
	]) {
		generate.mockResolvedValue({ topic: reply })
		expect(await writePlatformDashboardAiSummaries("day", facts)).toBeNull()
	}
})

test("the Podcast episodes AI summary uses its own title and play count even when Topics is empty", async () => {
	// reproduce a short, numbers-only response with a public episode available
	const summary = { visitorCount: 29, filmPlayCount: 12, podcastPlayCount: 51 }
	const audio = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "episode", title: "Night Trains", path: "/podcast/episode", count: 2 }],
	}
	const generate = spyOn(model, "generateDashboardAiSummaries")
	for (const window of ["week", "day"] as const) {
		// require the title together with its play count
		const facts = toPlatformDashboardFacts(window, summary, summary, { audio })
		generate.mockResolvedValueOnce({ audio: "I saw 29 visitors. Podcasts had 51 plays." })
		expect(await writePlatformDashboardAiSummaries(window, facts)).toBeNull()
		const note = "I counted 51 podcast plays. Night Trains had 2 plays."
		generate.mockResolvedValueOnce({ audio: note })
		expect(await writePlatformDashboardAiSummaries(window, facts)).toEqual({ audio: note })
	}
})

test("an invalid Films AI summary leaves the Podcast episodes and Findings AI summaries intact", async () => {
	// give each selection a distinct title and count
	const summary = { visitorCount: 50, filmPlayCount: 13, podcastPlayCount: 20 }
	const chart = (title: string, count: number) => ({
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: title, title, path: "/item", count }],
	})
	const facts = toPlatformDashboardFacts("week", summary, summary, {
		finding: chart("Bakeries", 4),
		video: chart("Baguettes", 6),
		audio: chart("Croissants", 8),
	})
	const finding = "This week, Bakeries drew 4 visitors."
	const audio = "I counted 8 plays of Croissants this week."
	const generate = spyOn(model, "generateDashboardAiSummaries").mockResolvedValue({
		finding,
		video: "Croissants had 8 plays.",
		audio,
	})
	expect(await writePlatformDashboardAiSummaries("week", facts)).toEqual({ finding, audio })
	expect(generate).toHaveBeenCalledTimes(1)
	expect(generate.mock.calls[0]?.[1]).toEqual(["topic", "finding", "topicPost", "video", "audio"])
})
