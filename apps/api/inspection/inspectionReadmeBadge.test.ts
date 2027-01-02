import { Database } from "bun:sqlite"
import { afterEach, expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSqliteRows,
} from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { toReadableTopicFilter } from "@carlnotes/db/topicViewAccess"
import { COFFEE_MUG_CUP_PATH, COFFEE_MUG_HANDLE_PATH } from "@carlnotes/nightshift/coffeeMug"
import { colors } from "@carlnotes/nightshift/colors"
import * as analytics from "@carlnotes/server/analytics"
import { documentsRoute } from "../documents"

afterEach(restoreConnectionPool)

// stub the inspection kind and completion status independently of the report rows. a report with no score is partial
function stubInspectionReadmeBadgeRead(
	inspectionKind: string | null,
	scores: (number | null)[],
	hasPublishedInspection = true,
	isPartial = false,
): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return [[inspectionKind ? "inspection" : "topic", inspectionKind, hasPublishedInspection]]
		}
		return scores.map((score) => [
			{
				score,
				...(score === null || isPartial ? { issueCount: 20, isPartial: true } : {}),
				subjects: [],
				severityCounts: { critical: 0, high: 0, medium: 0, low: 0 },
			},
			100,
			"2026-12-01 12:00:00+00",
		])
	})
}

test("a published report with no finished areas shows the issue count and no numeric grade", async () => {
	stubInspectionReadmeBadgeRead("performance", [null])
	const svg = await (await documentsRoute.request("/badge/topic-1.svg")).text()
	expect(svg).toContain(">20 issues</text>")
	expect(svg).not.toMatch(/pending|partial|[0-9]+%/)
})

test("a Security report with no finished areas shows pending and no issue count", async () => {
	stubInspectionReadmeBadgeRead("security", [null])
	const readmeBadgeSvg = await (await documentsRoute.request("/badge/topic-1.svg")).text()
	expect(readmeBadgeSvg).toContain(">pending</text>")
	expect(readmeBadgeSvg).not.toContain("issue")
})

test("a partial report with a score shows the score alone", async () => {
	stubInspectionReadmeBadgeRead("performance", [91], true, true)
	const svg = await (await documentsRoute.request("/badge/topic-1.svg")).text()
	expect(svg).toContain(">91%</text>")
	expect(svg).toContain('aria-label="performance: 91%"')
	expect(svg).not.toContain("partial")
})

for (const [inspectionKind, readmeBadgeLabel, scores, scoreText, color] of [
	["performance", "performance", [99.8, 85], "99.80%", "#67ac09"],
	["quality", "quality", [89.99, 25], "89.99%", "#95991a"],
	["upgrades", "tech stack", [79.99], "79.99%", "#d8b800"],
	["performance", "performance", [80], "80%", "#95991a"],
	["quality", "quality", [90, 100], "90%", "#67ac09"],
	["upgrades", "tech stack", [0, 0], "0%", "#dd4343"],
	["quality", "quality", [100], "100%", "#4b0"],
	["security", "security", [90, 100], "90%", "#67ac09"],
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

		// check the repository grant and inspection status filters
		expect(queries[0]?.values).toContain("succeeded")
		expect(queries[0]?.values).toContain("topic-1")
		expect(queries[0]?.text).toContain('"revoked_at"')
		expect(queries[1]?.text).toContain('"report_card"')
		expect(queries[1]?.text).not.toContain('"skills_used"')
		expect(queries.some((query) => query.text.includes('"package_skills"'))).toBeFalse()
	})
}

test("private and invite badges stay public while their pages stay gated and a revoked grant hides both", async () => {
	// execute the badge and visitor queries against the same private repository
	using fixtures = new Database(":memory:")
	fixtures.exec(`
		create table topics (id text, topic_kind text, inspection_kind text, visibility text);
		create table inspections (id text, topic_id text, status text,report_card text);
		create table topic_personal_source_contexts (topic_id text, public_outputs_version int);
		create table topic_repositories (topic_id text, owner_id text, github_repository_id int, github_grant_id text, repository_visibility text, pause_reason text, access_change text);
		create table github_repository_grants (id text, owner_id text, github_repository_id int, revoked_at text);
	`)

	// the private topic, its repository, and the repository's grant
	fixtures.exec(`
		insert into topics values ('topic', 'inspection', 'performance', 'private');
		insert into topic_repositories values ('topic', 'owner', 1, 'grant', 'private', null, null);
		insert into github_repository_grants values ('grant', 'owner', 1, null);
	`)

	// run each query on the fixture database
	stubConnectionPool((sentQuery) => toSqliteRows(fixtures, sentQuery))

	// an anonymous visitor can load the badge but cannot follow its link into either Topic
	for (const visibility of ["private", "invite"]) {
		fixtures.run("update topics set visibility = ?", [visibility])
		expect((await documentsRoute.request("/badge/topic.svg")).status).toBe(200)
		expect(await db.select({ id: topics.id }).from(topics).where(toReadableTopicFilter(null))).toEqual([])
	}

	// revoking the repository also withdraws the badge
	fixtures.run("update github_repository_grants set revoked_at = '2026-12-10'")
	expect((await documentsRoute.request("/badge/topic.svg")).status).toBe(404)
})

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
	["ordinary", [[null, true]]],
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

test("only a successful GET of the badge sends a visitor event with no Topic identity", async () => {
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		// exclude HEAD requests, missing files and guarded topics from the render count
		stubInspectionReadmeBadgeRead("performance", [], false)
		const badgePath = "/badge/secret.svg"

		// exclude metadata requests and unknown formats
		await documentsRoute.request(badgePath, { method: "HEAD" })
		await documentsRoute.request("/badge/secret.txt")
		expect(trackVisitorEventSpy).not.toHaveBeenCalled()

		// verify the cache policy and count one served badge
		const badgeResponse = await documentsRoute.request(badgePath)
		expect(badgeResponse.headers.get("Cache-Control")).toBe("max-age=300")
		const badgeBytes = (await badgeResponse.arrayBuffer()).byteLength
		expect(trackVisitorEventSpy.mock.calls).toEqual([
			["inspection_badge_served", { entryPoint: "web", kind: "performance", isGraded: false, bytes: badgeBytes }],
		])
	} finally {
		trackVisitorEventSpy.mockRestore()
	}
})
