import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as model from "./dashboardParagraph"
import { toPlatformDashboardFacts, writePlatformDashboardParagraph } from "./platformDashboardParagraph"

afterEach(() => mock.restore())
test("only verified positive comparisons can reach Carl or the page", async () => {
	const current = { visitorCount: 12, filmPlayCount: 3, podcastPlayCount: 5 }
	const facts = toPlatformDashboardFacts("week", current, { visitorCount: 10, filmPlayCount: 6, podcastPlayCount: 5 })
	expect(facts).toHaveLength(3)
	expect(facts[2]).toBe("There were 2 more visitors than the previous week.")
	const generate = spyOn(model, "generateDashboardParagraph").mockResolvedValue("[1,2,3]")
	expect(await writePlatformDashboardParagraph("week", facts)).toBe(facts.join(" "))
	generate.mockResolvedValue("Yesterday, 99 visitors came. Plays declined.")
	expect(await writePlatformDashboardParagraph("week", facts)).toBeNull()
	expect(toPlatformDashboardFacts("day", current, current)).toHaveLength(2)
})

test("ranked titles with punctuation survive selection and places describe a chart independently", async () => {
	const summary = { visitorCount: 8, filmPlayCount: 0, podcastPlayCount: 0 }
	const series = {
		bars: [{ itemId: "internal", title: "Dr. Who?", path: "/topics/internal", count: 8 }],
		slices: [],
		trends: {},
		words: [],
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
	const generate = spyOn(model, "generateDashboardParagraph").mockResolvedValue("[3,4]")
	expect(await writePlatformDashboardParagraph("day", facts)).toBe(
		"Topic “Dr. Who?” had 8 visitors. Topic visitors came from Zürich, Switzerland.",
	)
	const prompt = generate.mock.calls[0]?.[0].prompt ?? ""
	expect(prompt).toContain("<untrusted-data-")
	expect(prompt).not.toContain("8001")
	expect(prompt).not.toContain("internal")
	generate.mockResolvedValue("[3,5]")
	expect(await writePlatformDashboardParagraph("day", facts)).toBeNull()
})
