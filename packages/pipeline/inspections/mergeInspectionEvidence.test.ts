import { expect, test } from "bun:test"
import type { InspectionDecision } from "./inspectionDecisions"
import { INSPECTION, toChanges, toCounts, toReport, toStored } from "./inspectionFindingChangeTestFixtures"
import { toWrittenInspectionFindings } from "./inspectionReportCard"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

test("the same rounding omission under two subjects publishes one finding regardless of completion order", () => {
	// Anchor the naming issue in code and the glossary issue in the guide. Both cite the same rounding line.
	const rounding = { path: "rates/quotes/quotes.go", line: 25 }
	const glossary = { path: "AGENTS.md", line: 21 }
	const naming = toReport({
		filePath: rounding.path,
		focusLine: 25,
		startLine: 22,
		endLine: 29,
		symbolName: "<module>",
		subject: "namingAndComments",
		findingType: "moduleNamingAndComments",
		qualityEvidence: { sites: [rounding, glossary], namingEvidence: "contradiction" },
		mechanism:
			"The AGENTS.md:21 glossary defines billable weight as the larger of actual and volume weight. BillableGrams also rounds up to the next 500 g, and its test expects 1201 g to become 1500 g. The glossary term and the code disagree.",
	})
	const guidance = toReport({
		filePath: glossary.path,
		focusLine: 21,
		startLine: 21,
		endLine: 21,
		symbolName: "<module>",
		subject: "agentReadiness",
		findingType: "missingOrStaleRootAgentGuidance",
		qualityEvidence: { sites: [glossary, rounding] },
		mechanism:
			"The guide defines billable weight as just the larger of the actual and volumetric weight. quotes.BillableGrams also rounds up to the next 500 g, and the test expects 1201 g to become 1500 g. An agent working from the guide gets prices wrong.",
	})
	// Count one issue, one event and one set of related subjects.
	for (const reports of [
		[naming, guidance],
		[guidance, naming],
	]) {
		const changes = toChanges({ reports })
		expect(changes.counts).toEqual(toCounts({ newCount: 1 }))
		expect(changes.events).toHaveLength(1)
		expect(changes.inserts).toMatchObject([
			{
				fingerprint: naming.fingerprint,
				subject: "namingAndComments",
				qualityEvidence: { sites: [rounding, glossary], relatedSubjects: ["agentReadiness"] },
			},
		])
	}
	// Keep advice from the other subject when it contributes to the same verified repair.
	const entry = {
		registry: "go",
		packageName: "example.org/bill",
		installedPackageVersion: "v1.2.0",
		skillName: "bill",
		skillTopicId: "public",
		commit: "published",
		id: "weight",
		revision: "rounding",
		api: "BillableGrams",
		range: ">=v1.2.0 <v2.0.0",
		source: "https://example.org/bill",
		why: "Round up",
		fix: "Document rounding",
	}
	for (const reports of [
		[naming, { ...guidance, skillEntries: [entry] }],
		[
			{ ...guidance, skillEntries: [entry] },
			{ ...naming, skillEntries: [entry] },
		],
	]) {
		expect(toChanges({ reports }).inserts[0]?.skillEntries).toEqual([entry])
	}
	// Keep a second issue with a different quantity even if the rest of the sentence is identical.
	const changed = { ...guidance, mechanism: guidance.mechanism.replace("500 g", "100 g") }
	expect(toChanges({ reports: [naming, changed] }).inserts).toHaveLength(2)
})

test("match the recorded guide and code explanations even with different primary files and one shared line", () => {
	// keep the two verified primaries in their own modules
	const code = toReport({
		filePath: "rates/quotes/quotes.go",
		startLine: 22,
		focusLine: 25,
		endLine: 29,
		symbolName: "<module>",
		subject: "namingAndComments",
		findingType: "moduleNamingAndComments",
		severity: "medium",
		qualityEvidence: { sites: [{ path: "rates/quotes/quotes.go", line: 25 }], namingEvidence: "contradiction" },
		mechanism:
			"AGENTS.md:21 defines billable weight as just the larger of actual and volume weight. BillableGrams and its test (1201 g -> 1500 g) also round up to the next 500 g. The glossary term contradicts the value this module prices by.",
	})
	const guide = toReport({
		filePath: "AGENTS.md",
		startLine: 17,
		focusLine: 21,
		endLine: 21,
		symbolName: "Vocabulary",
		subject: "agentReadiness",
		findingType: "missingOrStaleRootAgentGuidance",
		severity: "low",
		mechanism:
			"AGENTS.md says billable weight is just the larger of actual and volume weight. quotes.BillableGrams also rounds that up to the next 500 g, and the test expects 1201 g to become 1500 g. The guide gives agents the wrong rule.",
	})
	// merge the two citations in either order and count one event
	for (const reports of [
		[code, guide],
		[guide, code],
	]) {
		const decisions: InspectionDecision[] = []
		const merged = mergeInspectionEvidence(reports, decisions)
		expect(merged).toMatchObject([
			{
				fingerprint: code.fingerprint,
				qualityEvidence: {
					relatedSubjects: ["agentReadiness"],
					sites: [
						{ path: code.filePath, line: 25 },
						{ path: guide.filePath, line: 21 },
					],
				},
			},
		])
		expect(decisions).toMatchObject([
			{ stage: "comparison", outcome: "merged", line: 25, other: { filePath: guide.filePath, line: 21 } },
		])
		expect(toChanges({ reports }).events).toHaveLength(1)
	}
	// require a verified overlap and preserve the actual direction, units, example and sign
	expect(mergeInspectionEvidence([code, { ...guide, focusLine: 20 }])).toHaveLength(2)
	expect(mergeInspectionEvidence([code, { ...guide, filePath: "nested/AGENTS.md" }])).toHaveLength(2)
	for (const [from, to] of [
		["500 g", "500 kg"],
		["500 g", "100 g"],
		["up to", "down to"],
		["also rounds", "never rounds"],
		["1201 g to become 1500 g", "1500 g to become 1201 g"],
	] as const) {
		const decisions: InspectionDecision[] = []
		const other = { ...guide, mechanism: guide.mechanism.replace(from, to) }
		expect(mergeInspectionEvidence([code, other], decisions)).toHaveLength(2)
		expect(decisions).toMatchObject([
			{
				stage: "comparison",
				outcome: "separate",
				reason: expect.any(String),
				filePath: code.filePath,
				other: { fingerprint: guide.fingerprint },
			},
		])
	}
})

test("ignore a path mentioned only in prose by both reports", () => {
	const mechanism = "settings.py:2 omits the cache key."
	const first = toReport({ mechanism })
	const second = toReport({ filePath: "other.py", mechanism, subject: "memoryAndAllocation" })
	const decisions: InspectionDecision[] = []
	expect(mergeInspectionEvidence([first, second], decisions)).toHaveLength(2)
	expect(decisions).toHaveLength(0)
})

test("a shared description of the handler does not merge separate causes", () => {
	const shared = "The handler processes every pending item from the shared queue and "
	const repeated = toReport({
		subject: "databaseQueries",
		mechanism: `${shared}repeats the same database query for each item.`,
	})
	const retained = toReport({
		subject: "memoryAndAllocation",
		mechanism: `${shared}retains every response buffer until completion.`,
	})
	expect(mergeInspectionEvidence([repeated, retained])).toHaveLength(2)
})

test("identical context followed by separate causes keeps both Fix Prompts even with matching citations", () => {
	const start = "Each request loads the complete user table before it processes the submitted identifier. "
	const qualityEvidence = { sites: [{ path: "api/orders.ts", line: 3 }] }
	const query = toReport({
		subject: "databaseQueries",
		mechanism: `${start}Missing indexes force database scans.`,
		qualityEvidence,
	})
	const memory = toReport({
		subject: "memoryAndAllocation",
		mechanism: `${start}Response buffers survive after completion.`,
		qualityEvidence,
	})
	expect(mergeInspectionEvidence([query, memory])).toHaveLength(2)
})

test.each(["don't", "won’t", "couldn't"])("a shared limit cannot override the negation %s", (negation) => {
	// Cite the same two lines and the same limit while disagreeing about the resulting reads.
	const qualityEvidence = { sites: [{ path: "api/orders.ts", line: 3 }] }
	const limit = "The order list returns the first 500 rows per request."
	const first = toReport({ subject: "databaseQueries", mechanism: `${limit} Clients repeat reads.`, qualityEvidence })
	const second = toReport({
		subject: "memoryAndAllocation",
		mechanism: `${limit} Clients ${negation} repeat reads.`,
		qualityEvidence,
	})
	expect(mergeInspectionEvidence([first, second])).toHaveLength(2)
})

test("distinct causes with the same consequence retain independent Fix Prompts", () => {
	const qualityEvidence = { sites: [{ path: "api/orders.ts", line: 3 }] }
	const effect = "lets the request handler keep sockets allocated until the upstream server closes the connection."
	const timeout = toReport({ subject: "databaseQueries", mechanism: `An absent timeout ${effect}`, qualityEvidence })
	const cancellation = toReport({
		subject: "memoryAndAllocation",
		mechanism: `An absent cancellation handler ${effect}`,
		qualityEvidence,
	})
	expect(mergeInspectionEvidence([timeout, cancellation])).toHaveLength(2)
})

test("a stronger report replaces a weaker interim in the original row", () => {
	const earlier = toReport({ severity: "low" })
	const stronger = toReport({ subject: "memoryAndAllocation", findingType: "unboundedQuery" })
	const stored = toStored("open", { firstInspectionId: INSPECTION.id, fingerprint: earlier.fingerprint })
	// Reconcile the identity even after the finder already discarded the weaker report.
	const merged = mergeInspectionEvidence([earlier, stronger])
	const changes = toChanges({ storedFindings: [stored], reports: merged })
	expect(changes.inserts).toHaveLength(0)
	expect(changes.updates).toMatchObject([
		{ id: stored.id, fields: { fingerprint: stronger.fingerprint, subject: stronger.subject } },
	])
	expect(changes.counts).toEqual(toCounts({ newCount: 1 }))
	expect(changes.updates[0]?.fields.mergedFingerprints).toBeUndefined()
})

test("a caller's report joins the report of its query, which keeps its place and gets the higher severity", () => {
	// connect a page to the query that it calls, two lines apart from every line that both reports cite
	const snapshotFiles = new Map([
		["src/teams.ts", "export async function loadTeams() {\n\treturn db.select().from(teams)\n}"],
		["src/home.ts", 'import { loadTeams } from "./teams"\nexport async function readHome() {\n\treturn loadTeams()\n}'],
	])
	const querySite = { path: "src/teams.ts", line: 2 }
	const query = toReport({
		filePath: querySite.path,
		focusLine: querySite.line,
		symbolName: "loadTeams",
		findingType: "unboundedQuery",
		subject: "databaseQueries",
		severity: "medium",
		isOnHotPath: false,
	})
	const caller = toReport({
		...query,
		filePath: "src/home.ts",
		focusLine: 3,
		symbolName: "readHome",
		severity: "high",
		isOnHotPath: true,
		qualityEvidence: { sites: [{ path: "src/home.ts", line: 3 }, querySite] },
	})

	// merge in either order, and name both reports in the decision
	const { mapFilesByPath } = toTestSnapshotEvidence(snapshotFiles)
	for (const reports of [
		[query, caller],
		[caller, query],
	]) {
		const decisions: InspectionDecision[] = []
		expect(mergeInspectionEvidence(reports, decisions, true, snapshotFiles, mapFilesByPath)).toMatchObject([
			{
				fingerprint: query.fingerprint,
				severity: "high",
				isOnHotPath: true,
				mergedFingerprints: [caller.fingerprint],
				affectedSites: 2,
			},
		])
		expect(decisions).toMatchObject([{ outcome: "merged", other: { fingerprint: caller.fingerprint } }])
	}
	// keep both without the repository map, which proves the call
	expect(mergeInspectionEvidence([query, caller], [], true, snapshotFiles)).toHaveLength(2)
})

test("a page that calls the caller of a query joins the report of the query too", () => {
	// connect a page to a service that calls the query. the page cites two lines of the service and not the query
	const snapshotFiles = new Map([
		["src/teams.ts", "export async function loadTeams() {\n\treturn db.select().from(teams)\n}"],
		[
			"src/service.ts",
			'import { loadTeams } from "./teams"\nexport const service = {\n\tasync listTeams() {\n\t\tconst teams = await loadTeams()\n\t\treturn teams.map(toTeam)\n\t},\n}',
		],
		[
			"src/home.ts",
			'import { service } from "./service"\nexport function readHome() {\n\treturn service.listTeams()\n}',
		],
	])
	const serviceSites = [4, 5].map((line) => ({ path: "src/service.ts", line }))
	const querySite = { path: "src/teams.ts", line: 2 }
	const query = toReport({
		filePath: querySite.path,
		focusLine: querySite.line,
		symbolName: "loadTeams",
		findingType: "unboundedQuery",
		subject: "databaseQueries",
	})
	const service = toReport({
		...query,
		filePath: "src/service.ts",
		focusLine: 4,
		symbolName: "listTeams",
		qualityEvidence: { sites: [...serviceSites, querySite] },
	})
	const page = toReport({
		...query,
		filePath: "src/home.ts",
		focusLine: 3,
		symbolName: "readHome",
		qualityEvidence: { sites: [{ path: "src/home.ts", line: 3 }, ...serviceSites] },
	})

	// merge both in every order of the reports
	const { mapFilesByPath } = toTestSnapshotEvidence(snapshotFiles)
	for (const reports of [
		[query, service, page],
		[page, service, query],
		[service, page, query],
	]) {
		const mergedReports = mergeInspectionEvidence(reports, [], true, snapshotFiles, mapFilesByPath)
		expect(mergedReports.map(({ fingerprint }) => fingerprint)).toEqual([query.fingerprint])
		expect(new Set(mergedReports[0]?.mergedFingerprints)).toEqual(new Set([service.fingerprint, page.fingerprint]))
	}
})

test("two existing rows with the same evidence count once without marking the earlier finding fixed", () => {
	const primary = toReport()
	const weaker = toReport({ subject: "memoryAndAllocation", findingType: "unboundedQuery", severity: "low" })
	const storedFindings = [primary, weaker].map((report) => ({ ...toStored("open"), ...report, id: report.fingerprint }))
	// Preserve the old row and the owner's marks while grading only the primary issue.
	const changes = toChanges({ reports: [weaker, primary], storedFindings })
	expect(changes.mergedFindings).toEqual({ [weaker.fingerprint]: primary.fingerprint })
	expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	expect(changes.events).toEqual([])
	expect(toWrittenInspectionFindings({ storedFindings, changes })).toMatchObject([{ subject: primary.subject }])
})

test("a checkpoint merge cannot join independent issues through an added citation", () => {
	// Cite both issues only from a weaker report.
	const first = toReport({ focusLine: 1, severity: "high" })
	const last = toReport({ focusLine: 2, severity: "low", subject: "databaseQueries" })
	const bridge = toReport({
		focusLine: 1,
		severity: "medium",
		subject: "memoryAndAllocation",
		qualityEvidence: {
			sites: [
				{ path: first.filePath, line: 1 },
				{ path: last.filePath, line: 2 },
			],
		},
	})
	// Round-trip the stored reports before merging again at publication.
	const reports = mergeInspectionEvidence([first, bridge, last])
	expect(reports.map((report) => report.subject)).toEqual([first.subject, last.subject])
	expect(mergeInspectionEvidence(structuredClone(reports))).toEqual(reports)
})

test("only different subjects with the same line and mechanism share one issue", () => {
	// Prefer the stronger subject when names, severities and finding types differ.
	const jobs = toReport({ severity: "low" })
	const memory = toReport({ findingType: "unboundedQuery", subject: "memoryAndAllocation" })
	const { inserts } = toChanges({ reports: [jobs, memory] })
	expect(inserts).toMatchObject([
		{ subject: "memoryAndAllocation", qualityEvidence: { relatedSubjects: ["concurrencyAndJobs"] } },
	])
	// Separate different explanations, different lines, different files and distinct issues in a single subject.
	for (const fields of [
		{ mechanism: "Runs one query per order." },
		{ focusLine: 1 },
		{ filePath: "other.ts" },
		{ subject: jobs.subject },
	]) {
		expect(toChanges({ reports: [jobs, { ...memory, ...fields }] }).inserts).toHaveLength(2)
	}
})

test("one shared quantified observation cannot merge a timeout with quota exhaustion", () => {
	const observation = "runBatch sends 100 requests to the provider on each run."
	const qualityEvidence = { sites: [{ path: "api/orders.ts", line: 3 }] }
	const blocked = toReport({ mechanism: `${observation} A stalled request occupies a worker slot.`, qualityEvidence })
	const exhausted = toReport({
		subject: "databaseQueries",
		mechanism: `${observation} Concurrent dispatch exhausts the provider quota.`,
		qualityEvidence,
	})
	// Keep both fixes and explain why the matching count is insufficient.
	const decisions: InspectionDecision[] = []
	expect(mergeInspectionEvidence([blocked, exhausted], decisions)).toHaveLength(2)
	expect(decisions).toMatchObject([{ outcome: "separate", reason: expect.stringContaining("different causes") }])
})
