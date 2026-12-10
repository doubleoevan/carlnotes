import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { COFFEE_MUG_CUP_PATH, COFFEE_MUG_HANDLE_PATH } from "@carlnotes/nightshift/coffeeMug"
import { colors } from "@carlnotes/nightshift/colors"
import { documentsRoute } from "../documents"

afterEach(restoreConnectionPool)

// stub visibility and inspection kind independently of the report rows
function stubInspectionReadmeBadgeRead(
	inspectionKind: string | null,
	scores: number[],
	hasSuccessfulInspection = true,
): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return [["public", inspectionKind, hasSuccessfulInspection]]
		}
		return scores.map((score) => [
			{ score, severityCounts: { critical: 0, high: 0, medium: 0, low: 0 } },
			100,
			"2026-12-01 12:00:00+00",
		])
	})
}

for (const [inspectionKind, readmeBadgeLabel, scores, scoreText, color] of [
	["performance", "performance", [99.8, 85], "99.80%", "#67ac09"],
	["quality", "quality", [89.99, 25], "89.99%", "#95991a"],
	["upgrades", "tech stack", [79.99], "79.99%", "#d8b800"],
	["performance", "performance", [80], "80%", "#95991a"],
	["quality", "quality", [90, 100], "90%", "#67ac09"],
	["upgrades", "tech stack", [0, 0], "0%", "#dd4343"],
	["quality", "quality", [100], "100%", "#4b0"],
] as const) {
	test(`the public ${inspectionKind} badge shows the report's ${scoreText} and color`, async () => {
		// request the public SVG through the document route
		const queries = stubInspectionReadmeBadgeRead(inspectionKind, [...scores])
		const response = await documentsRoute.request("/badge/topic-1.svg")
		const svg = await response.text()
		expect(response.status).toBe(200)
		expect(response.headers.get("Content-Type")).toContain("image/svg+xml")
		expect(response.headers.get("Cache-Control")).toBe("max-age=300")

		// check the login mug on the gray half at every score
		expect(svg).toContain(`>${readmeBadgeLabel}</text>`)
		expect(svg).toContain(`>${scoreText}</text>`)
		expect(svg).toContain('fill="#404040"')
		expect(svg).toContain(`stroke="${colors.heroAccent.light}"`)
		expect(svg).toContain(COFFEE_MUG_CUP_PATH)
		expect(svg).toContain(COFFEE_MUG_HANDLE_PATH)
		expect(svg).toContain(`fill="${color}"`)

		// check the visitor access and inspection status filters
		expect(queries[0]?.values).toContain("succeeded")
		expect(queries[0]?.values).toContain("topic-1")
		expect(queries[0]?.text).toContain('"revoked_at"')
	})
}

test("before the first success a provisional report still shows gray pending", async () => {
	// simulate a stored grade before the first inspection finishes
	const queries = stubInspectionReadmeBadgeRead("performance", [88], false)
	const response = await documentsRoute.request("/badge/topic.svg")
	const svg = await response.text()

	expect(response.headers.get("Cache-Control")).toBe("max-age=300")
	expect(svg).toContain(">pending</text>")
	expect(svg).toContain('fill="#939393"')
	expect(queries).toHaveLength(1)
})

for (const [name, rows] of [
	["missing", []],
	["security", [["public", "security", true]]],
	["ordinary", [["public", null, true]]],
	["private", [["private", "performance", true]]],
	["invite", [["invite", "quality", true]]],
] as const) {
	test(`a ${name} Topic reads as missing without querying a report`, async () => {
		// isolate each reason to withhold the badge
		const queries = stubConnectionPool(() => [...rows])
		const response = await documentsRoute.request("/badge/topic.svg")
		expect(response.status).toBe(404)
		expect(response.headers.get("Cache-Control")).toBeNull()
		expect(await response.text()).toBe("not found")
		expect(queries).toHaveLength(1)
	})
}
