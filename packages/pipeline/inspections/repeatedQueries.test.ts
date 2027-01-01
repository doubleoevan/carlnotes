import { describe, expect, test } from "bun:test"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import type { CitedSite } from "./inspectionFindingReports"
import { findRepeatedQueries, type QueryFinding } from "./repeatedQueries"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

// a function with two queries, one with a distinct select, and one that takes a limit
const TEAMS = `import { db } from "./database"
export async function loadTeams(userId: string) {
	const teams = await db
		.select({ id: teamTable.id })
		.from(teamTable)
	const members = await db.select().from(memberTable)
	return { teams, members }
}
export async function loadNames() {
	return await db.selectDistinct({ name: teamTable.name }).from(teamTable)
}
export async function loadPage(options: { teamId: string }) {
	return await db.select().from(postTable)
}
`

// the callers of these functions
const ROUTES = `import { loadNames, loadPage, loadTeams } from "./teams"
import { loadOverview } from "./overview"
const PAGE_SIZE = 50
export async function readRoutes(userId: string, page: number) {
	const direct = await loadTeams(userId)
	const indirect = await loadOverview(userId)
	const names = await loadNames()
	const sized = await loadPage({ teamId: userId, limit: PAGE_SIZE })
	const paged = await loadPage({ teamId: userId, page })
	const counted = await loadPage(userId, 20)
	const whole = await loadPage({ teamId: userId })
	const own = await db.select().from(ownTable).where(loadTeams(userId))
}
`

// a function without a query of its own that calls a function of its own file
const OVERVIEW = `import { loadTeams } from "./teams"
export async function loadOverview(userId: string) {
	return await readOverview(userId)
}
async function readOverview(userId: string) {
	return { teams: await loadTeams(userId) }
}
`

// queries in code without indentation, one with a comment in it, and two queries that share a list
const LOOSE = `import { db } from "./database"
export async function loadOwners() {
return db.select()
.from(ownerTable)
}
export async function loadGuests() {
return db.select({ id: guestTable.id })
// the newest first
.from(guestTable)
}
export const loadEveryone = async () => [
	...(await db.select().from(ownerTable)),
	...(await db.select().from(guestTable)),
]
`

// one chain of routes whose handlers each run a query
const ROUTER = `import { db } from "./database"
export const router = new Hono()
	.get("/owners", async (context) => context.json(await db.select().from(ownerTable)))
	.get("/guests", async (context) => context.json(await db.select().from(guestTable)))
`

const FILES = new Map([
	["src/loose.ts", LOOSE],
	["src/router.ts", ROUTER],
	["src/teams.ts", TEAMS],
	["src/routes.ts", ROUTES],
	["src/overview.ts", OVERVIEW],
])
const EVIDENCE = toTestSnapshotEvidence(FILES)

// the line of a file that holds a text
function siteOf(path: string, text: string): CitedSite {
	const line = (FILES.get(path) ?? "").split("\n").findIndex((fileLine) => fileLine.includes(text)) + 1
	expect(line).toBeGreaterThan(0)
	return { path, line }
}

// a finding at the line that holds a text, with its other cited lines
function toQueryFinding(
	focusSite: CitedSite,
	citedSites: CitedSite[] = [],
	findingType: InspectionFindingType = "unboundedQuery",
): QueryFinding {
	return {
		filePath: focusSite.path,
		focusLine: focusSite.line,
		findingType,
		qualityEvidence: { sites: [focusSite, ...citedSites] },
	}
}

// the queries and the calls that the tests report
const TEAM_QUERY = siteOf("src/teams.ts", "const teams = await db")
const TEAM_SELECT = siteOf("src/teams.ts", ".select({ id:")
const MEMBER_QUERY = siteOf("src/teams.ts", "const members")
const PAGE_QUERY = siteOf("src/teams.ts", "from(postTable)")
const DIRECT_CALL = siteOf("src/routes.ts", "const direct")

describe("a finding that reports a query again", () => {
	test("at a line that calls the function around the query", () => {
		const query = toQueryFinding(TEAM_QUERY)
		const caller = toQueryFinding(DIRECT_CALL, [TEAM_SELECT, siteOf("src/teams.ts", "function loadTeams")])
		// the order of the findings makes no difference
		expect(findRepeatedQueries([query, caller], EVIDENCE)).toEqual(new Map([[caller, query]]))
		expect(findRepeatedQueries([caller, query], EVIDENCE)).toEqual(new Map([[caller, query]]))
	})

	test("through functions that run no query of their own", () => {
		const query = toQueryFinding(TEAM_QUERY)
		const citedCalls = [siteOf("src/overview.ts", "await readOverview"), siteOf("src/overview.ts", "await loadTeams")]
		const caller = toQueryFinding(siteOf("src/routes.ts", "const indirect"), [...citedCalls, TEAM_QUERY])
		expect(findRepeatedQueries([query, caller], EVIDENCE)).toEqual(new Map([[caller, query]]))
	})

	test("at a distinct select, which the repository map leaves out", () => {
		const query = toQueryFinding(siteOf("src/teams.ts", "selectDistinct"))
		const caller = toQueryFinding(siteOf("src/routes.ts", "const names"), [siteOf("src/teams.ts", "selectDistinct")])
		expect(findRepeatedQueries([query, caller], EVIDENCE)).toEqual(new Map([[caller, query]]))
	})

	test.each([
		["the same statement", TEAM_QUERY, TEAM_SELECT],
		["a statement without indentation", siteOf("src/loose.ts", "guestTable.id"), siteOf("src/loose.ts", "guestTable)")],
	])("at another line of %s", (_name, firstSite, secondSite) => {
		const [first, second] = [toQueryFinding(firstSite), toQueryFinding(secondSite)]
		expect(findRepeatedQueries([second, first], EVIDENCE)).toEqual(new Map([[second, first]]))
	})

	test("at a caller of two queries that both have their own finding", () => {
		const [teams, members] = [toQueryFinding(TEAM_QUERY), toQueryFinding(MEMBER_QUERY)]
		const caller = toQueryFinding(DIRECT_CALL, [MEMBER_QUERY, TEAM_QUERY])
		// the two queries stay two findings, and the caller repeats the one it cites first
		expect(findRepeatedQueries([teams, members, caller], EVIDENCE)).toEqual(new Map([[caller, members]]))
	})

	test("and cites what the query's own finding cites", () => {
		const query = toQueryFinding(TEAM_QUERY, [siteOf("src/teams.ts", "return { teams, members }")])
		const caller = toQueryFinding(DIRECT_CALL, [TEAM_QUERY, siteOf("src/teams.ts", "return { teams, members }")])
		expect(findRepeatedQueries([query, caller], EVIDENCE)).toEqual(new Map([[caller, query]]))
	})
})

describe("a finding stays on its own", () => {
	test.each([
		["a call that passes a limit", "const sized"],
		["a call that passes a page", "const paged"],
		["a call that passes a number", "const counted"],
	])("at %s", (_name, callText) => {
		const query = toQueryFinding(PAGE_QUERY)
		const caller = toQueryFinding(siteOf("src/routes.ts", callText), [PAGE_QUERY])
		expect(findRepeatedQueries([query, caller], EVIDENCE).size).toBe(0)
	})

	test("the same call without a limit repeats the query", () => {
		const query = toQueryFinding(PAGE_QUERY)
		const caller = toQueryFinding(siteOf("src/routes.ts", "const whole"), [PAGE_QUERY])
		expect(findRepeatedQueries([query, caller], EVIDENCE).size).toBe(1)
	})

	test.each<[string, QueryFinding[]]>([
		["cites no query", [toQueryFinding(TEAM_QUERY), toQueryFinding(DIRECT_CALL)]],
		[
			"cites a second query without a finding",
			[toQueryFinding(TEAM_QUERY), toQueryFinding(DIRECT_CALL, [TEAM_QUERY, MEMBER_QUERY])],
		],
		["cites a query without a finding", [toQueryFinding(MEMBER_QUERY), toQueryFinding(DIRECT_CALL, [TEAM_QUERY])]],
		[
			"cites a query that its line doesn't reach",
			[toQueryFinding(PAGE_QUERY), toQueryFinding(DIRECT_CALL, [PAGE_QUERY])],
		],
		[
			"runs a query of its own",
			[toQueryFinding(TEAM_QUERY), toQueryFinding(siteOf("src/routes.ts", "const own"), [TEAM_QUERY])],
		],
		[
			"is about another query of the function",
			[toQueryFinding(TEAM_QUERY), toQueryFinding(MEMBER_QUERY, [TEAM_QUERY])],
		],
		[
			"is in the next statement of code without indentation",
			["ownerTable)", "guestTable)"].map((text) => toQueryFinding(siteOf("src/loose.ts", text))),
		],
		[
			"adds its rows to the list of another query",
			["...(await db.select().from(owner", "...(await db.select().from(guest"].map((text) =>
				toQueryFinding(siteOf("src/loose.ts", text)),
			),
		],
		[
			"is in the next route of one chain",
			["/owners", "/guests"].map((text) => toQueryFinding(siteOf("src/router.ts", text))),
		],
		["has another type", [toQueryFinding(TEAM_QUERY), toQueryFinding(DIRECT_CALL, [TEAM_QUERY], "nPlusOneQuery")]],
	])("if it %s", (_name, inspectionFindings) => {
		expect(findRepeatedQueries(inspectionFindings, EVIDENCE).size).toBe(0)
	})

	test("if its citation came from a report merged into it", () => {
		const query = toQueryFinding(TEAM_QUERY)
		const caller = {
			...toQueryFinding(DIRECT_CALL),
			qualityEvidence: { sites: [DIRECT_CALL, TEAM_QUERY], primarySiteCount: 1 },
		}
		expect(findRepeatedQueries([query, caller], EVIDENCE).size).toBe(0)
	})
})
