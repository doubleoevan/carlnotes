// the Inspection Findings routes' reads: following the cursors or the numbered pages returns each finding once in the
// read's order under a status filter, Carl's ranks first, with how many findings the statuses match. each finding has its
// shown lines' permalink, its title, and the reader's own thumbs, one finding reads by its id, the findings of a list of
// ids read in one query, and a user who may not view gets 404. a page also says whether the reader may read Fix Prompts
// and update findings
import { afterEach, beforeEach, expect, test } from "bun:test"
import {
	type InspectionFinding,
	type InspectionFindingsResponse,
	inspectionFindingImpacts,
	inspectionFindingStatuses,
	inspectionFindingsResponse,
} from "@carlnotes/contracts/inspectionFindings"
import { PRIVATE_FEED } from "@carlnotes/pipeline/inspections/privateFeedTestFixtures"

// the signed-in app, the fake tables, and the routes
import { toSignedInApp } from "../testSession"
import { inspectionFindingsRoute } from "./inspectionFindingsRoute"
import {
	fakeTables,
	INSPECTION_FINDING_COUNTS,
	LATEST_INSPECTION_ID,
	restoreInspectionFindingsRoute,
	stubInspectionFindingsRoute,
	toInspectionFindingWrites,
	toReadFindings,
	toStoredFinding,
	updateInspectionFinding,
} from "./inspectionFindingsRouteTestFixtures"

// empty fake tables, a Topic that each user but other-user-1 may view, and the cleared page copies recorded
beforeEach(stubInspectionFindingsRoute)

// put the pool and the spies back
afterEach(restoreInspectionFindingsRoute)

// read a page of the findings as a user, and return the status and the body
async function readFindings(userId: string, query = ""): Promise<[number, InspectionFindingsResponse]> {
	const response = await toSignedInApp(inspectionFindingsRoute, userId).request(
		`/topics/topic-1/inspection-findings${query}`,
	)
	return [response.status, (await response.json()) as InspectionFindingsResponse]
}

// read one finding as a user, or as a visitor, and return the status and the body
async function readFinding(
	userId: string | null,
	findingId: string,
): Promise<[number, { finding?: InspectionFinding }]> {
	const app = userId ? toSignedInApp(inspectionFindingsRoute, userId) : inspectionFindingsRoute
	const response = await app.request(`/topics/topic-1/inspection-findings/${findingId}`)
	return [response.status, await response.json()]
}

// read the findings of a list of ids as a user, and return the status and the body
async function readFindingsById(
	userId: string,
	findingIds: string,
): Promise<[number, { findings?: InspectionFinding[] }]> {
	const findingsResponse = await toSignedInApp(inspectionFindingsRoute, userId).request(
		`/topics/topic-1/inspection-findings/by-id?ids=${findingIds}`,
	)
	return [findingsResponse.status, await findingsResponse.json()]
}

test("a related subject reaches the finding without exposing its private citations", async () => {
	// Read a finding merged from two subjects through the same route the app uses.
	fakeTables.storedFindings = [toStoredFinding("shared", { relatedSubjects: ["memoryAndAllocation"] })]
	const [status, page] = await readFindings("member-1", "")
	expect(status).toBe(200)
	expect(page.findings[0]?.relatedSubjects).toEqual(["memoryAndAllocation"])
	expect(JSON.stringify(page)).not.toContain("private.md")
})

test("each read shows a private package server's real name in every text of a finding, and no list of names", async () => {
	// store an address with a placeholder in each text, once in capital letters, and a placeholder with no stored name
	const unknownPlaceholder = "private-server-00000000"
	fakeTables.storedFindings = [
		toStoredFinding("feed", {
			title: `Pin ${PRIVATE_FEED.placeholderAddress}`,
			mechanism: `${PRIVATE_FEED.placeholderAddress.toUpperCase()} serves any version, and ${unknownPlaceholder} serves none.`,
			fix: `Restore from ${PRIVATE_FEED.placeholderAddress} alone.`,
			serverNames: PRIVATE_FEED.serverNames,
		}),
	]

	// read the finding in a page, in a list of ids and by its own id
	const [, findingsPage] = await readFindings("member-1")
	const [, { findings: listedFindings }] = await readFindingsById("member-1", "feed")
	const [, { finding: feedFinding }] = await readFinding("member-1", "feed")
	for (const shownFinding of [findingsPage.findings[0], listedFindings?.[0], feedFinding]) {
		expect(shownFinding).toMatchObject({
			title: `Pin ${PRIVATE_FEED.realAddress}`,
			mechanism: `HTTPS://nuget.acme.example/v3/index.json serves any version, and ${unknownPlaceholder} serves none.`,
			fix: `Restore from ${PRIVATE_FEED.realAddress} alone.`,
		})
		expect(shownFinding).not.toHaveProperty("privateServerPlaceholders")
	}
})

test("a text that a real name makes longer than the contract allows is cut at a word", async () => {
	// fill each text to its limit around a placeholder that is shorter than its name
	const longName = `packages.${"build-tools.".repeat(4)}acme.example`
	const toTextWithPlaceholder = (maxLength: number): string =>
		`private-server-1a2b3c4d ${"word ".repeat(200)}`.slice(0, maxLength)
	fakeTables.storedFindings = [
		toStoredFinding("long", {
			title: toTextWithPlaceholder(80),
			mechanism: toTextWithPlaceholder(300),
			fix: toTextWithPlaceholder(1000),
			serverNames: { "private-server-1a2b3c4d": longName },
		}),
	]

	// the response still parses, and each text ends after a whole word
	const [, findingsPage] = await readFindings("member-1")
	const [longFinding] = inspectionFindingsResponse.parse(findingsPage).findings
	for (const findingText of [longFinding?.title, longFinding?.mechanism, longFinding?.fix]) {
		expect(findingText).toStartWith(`${longName} word`)
		expect(findingText).toEndWith("word…")
	}
})

test("following the cursors returns each of 120 findings once in their order, with the counts on every page", async () => {
	// every status and impact, with last seen times that repeat so the id breaks ties
	fakeTables.storedFindings = Array.from({ length: 120 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			status: inspectionFindingStatuses[index % 5],
			impact: inspectionFindingImpacts[index % 3],
			lastSeenEpoch: `17647200${String(index % 7).padStart(2, "0")}.${String(index % 4).padStart(6, "0")}`,
		}),
	)

	// the pages, following each next cursor
	const pageSizes: number[] = []
	const readIds: string[] = []
	let cursor: string | null = null
	do {
		// each page returns the counts, and its findings are kept in order
		const [status, page] = await readFindings("member-1", cursor ? `?cursor=${cursor}` : "")
		expect(status).toBe(200)
		expect(page.counts).toEqual(INSPECTION_FINDING_COUNTS)
		pageSizes.push(page.findings.length)
		readIds.push(...page.findings.map(({ id }) => id))
		cursor = page.nextCursor
	} while (cursor)

	// every finding, 50, 50, and 20, each once, in the read's order
	const orderedIds = toReadFindings(fakeTables.storedFindings).map(({ id }) => id)
	expect(pageSizes).toEqual([50, 50, 20])
	expect(readIds).toEqual(orderedIds)
})

test("the Topics feed pages through five inspection findings at a time and keeps the filtered count", async () => {
	// the last page is short, and the fixed finding stays out of the list
	fakeTables.storedFindings = Array.from({ length: 13 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, { status: index < 12 ? "open" : "fixed" }),
	)
	const pages = await Promise.all(
		[1, 2, 3].map(
			async (pageNumber) => (await readFindings("member-1", `?statuses=open&pageSize=5&page=${pageNumber}`))[1],
		),
	)
	expect(pages.map(({ findings }) => findings.length)).toEqual([5, 5, 2])
	expect(pages.map(({ findingCount }) => findingCount)).toEqual([12, 12, 12])
	expect(pages.map((page) => page.filterCounts?.databaseQueries)).toEqual([12, 12, 12])
	expect(pages.flatMap(({ findings }) => findings.map(({ id }) => id))).toEqual(
		fakeTables.storedFindings.slice(0, 12).map(({ id }) => id),
	)

	// only the two list sizes are available
	const [status] = await readFindings("member-1", "?page=1&pageSize=500")
	expect(status).toBe(400)
})

test("the numbered pages hold 10 findings each in the read's order, with how many findings the statuses match", async () => {
	// 25 open findings and 5 fixed ones
	fakeTables.storedFindings = Array.from({ length: 30 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, { status: index < 25 ? "open" : "fixed" }),
	)

	// the three pages of every finding, 10, 10, and 10, each once, in the read's order, each with the count of 30
	const pages = await Promise.all(
		[1, 2, 3].map(async (pageNumber) => (await readFindings("member-1", `?page=${pageNumber}`))[1]),
	)
	expect(pages.map(({ findings }) => findings.length)).toEqual([10, 10, 10])
	expect(pages.flatMap(({ findings }) => findings.map(({ id }) => id))).toEqual(
		toReadFindings(fakeTables.storedFindings).map(({ id }) => id),
	)
	expect(pages.map(({ findingCount }) => findingCount)).toEqual([30, 30, 30])

	// the open findings' third page holds the last 5, with the count of 25
	const [, openPage] = await readFindings("member-1", "?statuses=open&page=3")
	expect(openPage.findings.map(({ id }) => id)).toEqual([
		"finding-020",
		"finding-021",
		"finding-022",
		"finding-023",
		"finding-024",
	])
	expect(openPage.findingCount).toBe(25)
})

test("of 40 open findings the read holds Carl's ranks first, then the unranked ones by impact", async () => {
	// 37 unranked high findings, and three low ones that Carl ranked
	fakeTables.storedFindings = Array.from({ length: 40 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			impact: index < 3 ? "low" : "high",
			severityRank: index < 3 ? 3 - index : null,
			status: index % 2 ? "reopened" : "open",
		}),
	)

	// one page of all 40, his ranks in his order, then the unranked findings by id
	const [, page] = await readFindings("member-1")
	expect(page.findings).toHaveLength(40)
	expect(page.nextCursor).toBeNull()
	expect(page.findings.slice(0, 4).map(({ id }) => id)).toEqual([
		"finding-002",
		"finding-001",
		"finding-000",
		"finding-003",
	])
	expect(page.findings.at(-1)?.id).toBe("finding-039")
})

test("a status filter holds across the pages, and 50 findings or fewer have no next cursor", async () => {
	// 70 dismissed and 30 open findings
	fakeTables.storedFindings = Array.from({ length: 100 }, (_, index) =>
		toStoredFinding(`finding-${String(index).padStart(3, "0")}`, {
			status: index < 70 ? "dismissed" : "open",
			issueDismissalReason: index < 70 ? "wontFix" : null,
		}),
	)

	// two pages of dismissed findings alone
	const [, firstPage] = await readFindings("member-1", "?statuses=dismissed")
	const [, secondPage] = await readFindings("member-1", `?statuses=dismissed&cursor=${firstPage.nextCursor}`)
	const [, mixedPage] = await readFindings("member-1", `?statuses=dismissed&page=2&cursor=${firstPage.nextCursor}`)
	expect(mixedPage.findings).toEqual(secondPage.findings)
	const dismissedPages = [...firstPage.findings, ...secondPage.findings]
	expect(dismissedPages).toHaveLength(70)
	expect(
		dismissedPages.every(
			({ status, issueDismissalReason }) => status === "dismissed" && issueDismissalReason === "wontFix",
		),
	)
	expect(secondPage.nextCursor).toBeNull()

	// the 30 open findings fit one page
	const [, openPage] = await readFindings("member-1", "?statuses=open,reopened")
	expect(openPage.findings).toHaveLength(30)
	expect(openPage.nextCursor).toBeNull()
})

test("each finding has its shown lines' permalink at the commit that last saw it with its subject, its new mark, and no fix sketch", async () => {
	// a long range first reported by the latest compared Inspection, and a short range reported before it
	fakeTables.storedFindings = [
		toStoredFinding("long", { startLine: 120, endLine: 180, focusLine: 150, firstInspectionId: LATEST_INSPECTION_ID }),
		toStoredFinding("short", { impact: "low" }),
	]
	const [, page] = await readFindings("member-1")

	// lines 143 to 157 of the long range, the whole short range, and only the latest Inspection's finding new
	const [longFinding, shortFinding] = page.findings
	expect(longFinding?.permalink).toBe("https://github.com/acme/shop/blob/def5678/src/orders.ts#L143-L157")
	expect(shortFinding?.permalink).toBe("https://github.com/acme/shop/blob/def5678/src/orders.ts#L40-L48")
	expect(longFinding?.lastSeenCommitSubject).toBe("Load the cart once")
	expect([longFinding?.isNew, shortFinding?.isNew]).toEqual([true, false])
	expect(longFinding).not.toHaveProperty("fixSketch")
})

test("a report card row's subject filter reads the subject's findings the latest Inspection read, old ones by their finding type", async () => {
	// the page select and the count both bind the subject and its finding types
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	await readFindings("member-1", "?subject=databaseQueries&isInspected=true&page=1")
	const findingsReads = fakeTables.sentQueries.filter(
		({ text }) => /from "inspection_findings"/.test(text) && !text.includes("group by"),
	)
	expect(findingsReads.length).toBeGreaterThan(0)

	// each read matches the subject, or no subject and one of the subject's finding types, and leaves out a finding whose
	// file the latest snapshot left out
	for (const { text, values } of findingsReads) {
		expect(text).toContain('"inspection_findings"."subject" = $')
		expect(text).toContain('"inspection_findings"."subject" is null')
		expect(text).toContain('"inspection_findings"."is_not_inspected" = $')
		expect(values).toEqual(expect.arrayContaining(["databaseQueries", "nPlusOneQuery", "unboundedQuery", false]))
	}

	// a subject the list does not offer, and an inspected value it does not know
	const [subjectStatus] = await readFindings("member-1", "?subject=dropTables")
	const [inspectedStatus] = await readFindings("member-1", "?isInspected=yes")
	expect([subjectStatus, inspectedStatus]).toEqual([400, 400])
})

test("a cursor that does not parse is a 400, and a user who may not view the Topic reads a 404 with no finding", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	const [cursorStatus] = await readFindings("member-1", "?cursor=not-a-cursor")
	expect(cursorStatus).toBe(400)

	// a non-viewer's read and update both read as not found, and nothing is written
	const [readStatus, readBody] = await readFindings("other-user-1")
	const [updateStatus] = await updateInspectionFinding("other-user-1", "finding-1", "mark-fixed")
	expect([readStatus, updateStatus]).toEqual([404, 404])
	expect(readBody).not.toHaveProperty("findings")
	expect(toInspectionFindingWrites()).toEqual({ updates: [], events: [] })
})

test("a page holds each finding's title and the reader's own thumbs, and a visitor's page holds none", async () => {
	// a titled finding and an untitled one, which member-1 rated up and shared-1 rated down
	fakeTables.storedFindings = [toStoredFinding("titled"), toStoredFinding("untitled", { impact: "low", title: null })]
	fakeTables.storedRatings = new Map([
		["titled:member-1", { rating: "up", note: null }],
		["titled:shared-1", { rating: "down", note: null }],
	])

	// member-1 reads their own thumbs beside each title
	const [, memberPage] = await readFindings("member-1")
	const toTitleAndRating = ({ title, rating }: InspectionFinding): (string | null | undefined)[] => [title, rating]
	expect(memberPage.findings.map(toTitleAndRating)).toEqual([
		["Each order runs its own query", "up"],
		[null, null],
	])

	// a visitor reads the titles with no thumbs, and the select joins no reader
	const visitorResponse = await inspectionFindingsRoute.request("/topics/topic-1/inspection-findings")
	const visitorPage = (await visitorResponse.json()) as InspectionFindingsResponse
	expect(visitorPage.findings.map(toTitleAndRating)).toEqual([
		["Each order runs its own query", null],
		[null, null],
	])
	expect(visitorResponse.headers.get("cache-control")).toBe("private, no-store")
})

test("a page says whether the reader may read Fix Prompts and update findings, and a visitor's page says neither", async () => {
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	const toPermissions = ({
		canReadFixPrompts,
		canUpdateInspectionFindings,
	}: InspectionFindingsResponse): Partial<InspectionFindingsResponse> => ({
		canReadFixPrompts,
		canUpdateInspectionFindings,
	})

	// a member of the owning team may read Fix Prompts and update the findings, and a member of a Team the Topic is only
	// shared into may do neither
	const [, memberPage] = await readFindings("member-1")
	const [, sharedPage] = await readFindings("shared-1")
	expect(toPermissions(memberPage)).toEqual({ canReadFixPrompts: true, canUpdateInspectionFindings: true })
	expect(toPermissions(sharedPage)).toEqual({ canReadFixPrompts: false, canUpdateInspectionFindings: false })

	// a visitor's page holds neither field
	const visitorResponse = await inspectionFindingsRoute.request("/topics/topic-1/inspection-findings")
	expect(toPermissions((await visitorResponse.json()) as InspectionFindingsResponse)).toEqual({
		canReadFixPrompts: undefined,
		canUpdateInspectionFindings: undefined,
	})
})

test("one finding reads by its id with the reader's thumbs, and another Topic's finding or a hidden Topic is a 404", async () => {
	// a finding that member-1 rated down
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	fakeTables.storedRatings = new Map([["finding-1:member-1", { rating: "down", note: null }]])

	// the member's read, as the page read returns the finding
	const [status, body] = await readFinding("member-1", "finding-1")
	expect(status).toBe(200)
	expect(body.finding).toMatchObject({
		id: "finding-1",
		title: "Each order runs its own query",
		rating: "down",
		permalink: "https://github.com/acme/shop/blob/def5678/src/orders.ts#L40-L48",
	})

	// a visitor reads it with no thumbs
	const [visitorStatus, visitorBody] = await readFinding(null, "finding-1")
	expect([visitorStatus, visitorBody.finding?.rating]).toEqual([200, null])

	// a finding the Topic does not hold, and a Topic other-user-1 may not view, are not found
	const [missingStatus] = await readFinding("member-1", "finding-of-another-topic")
	const [otherUserStatus, otherUserBody] = await readFinding("other-user-1", "finding-1")
	expect([missingStatus, otherUserStatus]).toEqual([404, 404])
	expect(otherUserBody).not.toHaveProperty("finding")
})

test("the findings of a list of ids read in one query, leaving out an id the Topic does not hold", async () => {
	// three findings, one of which member-1 rated up
	fakeTables.storedFindings = ["finding-1", "finding-2", "finding-3"].map((findingId) => toStoredFinding(findingId))
	fakeTables.storedRatings = new Map([["finding-2:member-1", { rating: "up", note: null }]])

	// the member's read of two of them and a finding of another Topic, in one select of the findings
	const [memberStatus, memberBody] = await readFindingsById("member-1", "finding-2,finding-of-another-topic,finding-1")
	expect(memberStatus).toBe(200)
	expect(memberBody.findings?.map(({ id, rating }) => [id, rating])).toEqual([
		["finding-1", null],
		["finding-2", "up"],
	])
	const findingSelects = fakeTables.sentQueries.filter(({ text }) => text.includes('"inspection_findings"."id" in ('))
	expect(findingSelects).toHaveLength(1)

	// a user who may not view the Topic finds it not found, and a read that names no id or more than 50 is rejected
	const [hiddenTopicStatus, hiddenTopicBody] = await readFindingsById("other-user-1", "finding-1")
	const [emptyStatus] = await readFindingsById("member-1", "")
	const fiftyOneFindingIds = Array.from({ length: 51 }, (_, findingIndex) => `finding-${findingIndex}`).join(",")
	const [fiftyOneStatus] = await readFindingsById("member-1", fiftyOneFindingIds)
	expect([hiddenTopicStatus, emptyStatus, fiftyOneStatus]).toEqual([404, 400, 400])
	expect(hiddenTopicBody).not.toHaveProperty("findings")
})

test("issue types combine with status before counting and sorting the page", async () => {
	// Both type clauses must reach the page and the total count.
	fakeTables.storedFindings = [toStoredFinding("finding-1")]
	const [status] = await readFindings(
		"member-1",
		"?page=1&issueTypes=databaseQueries,hotPathIo&statuses=open&sort=recent",
	)
	expect(status).toBe(200)
	const findingReadQueries = fakeTables.sentQueries.filter(
		({ text }) => text.includes('from "inspection_findings"') && !text.includes("group by"),
	)
	expect(findingReadQueries.length).toBeGreaterThanOrEqual(2)
	for (const { values } of findingReadQueries) {
		expect(values).toEqual(expect.arrayContaining(["open", "databaseQueries", "hotPathIo"]))
	}
	const [invalid] = await readFindings("member-1", "?page=1&issueTypes=databaseQueries,unknown")
	expect(invalid).toBe(400)
})

test("only a Topic reader receives the public fields of a private proof", async () => {
	const sentence = "Only editors can save"
	const securityProof = {
		digest: "private digest",
		promptVersion: 4,
		behavior: {
			testForm: "testCases" as const,
			expectedBehavior: {
				sentence,
				cases: [
					{ inputClass: "Readers", outcome: "refuse" as const, expectedResult: "Save is refused" },
					{ inputClass: "Editors", outcome: "keep" as const, expectedResult: "Saved" },
				],
			},
			proofTest: { coverage: "all" as const },
			creditedTests: [
				{
					path: "hidden.test.ts",
					label: "roles",
					labelOffset: 0,
					digest: "private",
					startLine: 1,
					endLine: 5,
					caseIndexes: [0, 1],
				},
			],
		},
	}
	fakeTables.storedFindings.push(toStoredFinding("proof", { status: "fixed", securityProof }))
	// Check the list and the single read after the Topic gate.
	for (const userId of ["owner-1", "member-1", "shared-1"]) {
		const [, body] = await readFinding(userId, "proof")
		expect(body.finding?.expectedBehavior?.sentence).toBe(sentence)
		expect(body.finding?.proofTest?.coverage).toBe("all")
		const [, page] = await readFindings(userId)
		expect(page.findings[0]?.testForm).toBe("testCases")
		expect(JSON.stringify([page, body])).not.toMatch(/private digest|hidden.test.ts|creditedTests|promptVersion/)
	}
	// A visitor and a revoked reader see no proof.
	expect(JSON.stringify(await readFinding(null, "proof"))).not.toContain(sentence)
	expect((await readFinding("other-user-1", "proof"))[0]).toBe(404)
})
