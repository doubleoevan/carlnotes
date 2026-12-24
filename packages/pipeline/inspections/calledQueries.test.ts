// a loop that calls a method with a query. its candidate names the query's location for a pass that sees the query's
// file, and a change of the query brings the loop into an incremental read
import { expect, test } from "bun:test"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import { toFindingPass, writeInspectionSubjectTask } from "./inspectionFindingPrompts"
import { expandPerformanceReadPaths } from "./inspectionReadDependencies"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { readTestSource } from "./sourceReadTestFixtures"

const REPORT_PATH = "services/report.ts"
const REPOSITORY_PATH = "repositories/customerRepository.ts"

// no import joins the report to the repository, as if the report called an interface
const SNAPSHOT_FILES = new Map([
	[REPORT_PATH, "export function run(customers, ids) {\n\tfor (const id of ids) {\n\t\tcustomers.find(id)\n\t}\n}\n"],
	[REPOSITORY_PATH, "export function find(id) {\n\treturn load(id)\n}\n"],
	["models/customer.ts", "export const table = 1\n"],
])

// the candidate without the query's location, and the location. both are the same for every language
const LOOP_CANDIDATE = { subject: "databaseQueries", path: REPORT_PATH, line: 3, checkName: "loopQuery" } as const
const CALLED_QUERY_LOCATION = { queryPath: REPOSITORY_PATH, queryLine: 2 }
const SOURCE_READ = { ...readTestSource(SNAPSHOT_FILES), candidates: [{ ...LOOP_CANDIDATE, ...CALLED_QUERY_LOCATION }] }

/**
 * Returns the database candidates of a Performance pass that sees the files.
 */
async function readDatabaseCandidates(
	visibleFiles: Map<string, string>,
): Promise<readonly InspectionFindingCandidate[] | undefined> {
	const candidatesBySubject = await collectInspectionFindingCandidates({
		findingPass: toFindingPass("performance"),
		snapshotFiles: visibleFiles,
		sourceRead: SOURCE_READ,
	})
	return candidatesBySubject.get("databaseQueries")
}

test("a candidate names the location of the query only for a pass that sees it", async () => {
	const promptCandidate = { ...LOOP_CANDIDATE, entry: REPORT_PATH }
	expect(await readDatabaseCandidates(SNAPSHOT_FILES)).toEqual([{ ...promptCandidate, ...CALLED_QUERY_LOCATION }])

	// leave the repository's file out of what the pass sees
	const visibleFiles = new Map(SNAPSHOT_FILES)
	visibleFiles.delete(REPOSITORY_PATH)
	expect(await readDatabaseCandidates(visibleFiles)).toEqual([promptCandidate])
})

test("a session's task names the query only if its file is in the session's scope", () => {
	const promptCandidate = { ...LOOP_CANDIDATE, entry: REPORT_PATH }
	const writeSubjectTask = (scopePaths: string[]): string =>
		writeInspectionSubjectTask({
			pass: { messages: [], findings: [], ending: null, spentDollars: 0, turnCount: 0 } as never,
			isCombinedSubjectRead: true,
			scopePaths,
			inspectionFindingCandidatesBySubject: new Map([
				["databaseQueries", [{ ...promptCandidate, ...CALLED_QUERY_LOCATION }]],
			]),
			subjectTemplate: "{{subject}} {{sessionEndRule}} {{coverage}}",
			sessionEndRule: "",
			inspectionSubjects: ["databaseQueries"],
		})
	expect(writeSubjectTask([REPORT_PATH, REPOSITORY_PATH])).toContain(
		JSON.stringify({ ...promptCandidate, ...CALLED_QUERY_LOCATION }),
	)
	expect(writeSubjectTask([REPORT_PATH])).toContain(JSON.stringify(promptCandidate))
})

test("a changed query brings the loop that runs it into an incremental read", () => {
	const expandChangedPath = (changedPath: string): string[] | null =>
		expandPerformanceReadPaths(SNAPSHOT_FILES, SOURCE_READ, undefined, {
			paths: [changedPath],
			removed: [],
			remainingBytes: 5000,
		})
	expect(expandChangedPath(REPOSITORY_PATH)).toContain(REPORT_PATH)

	// expect no loop for models/customer.ts, whose code no loop calls
	expect(expandChangedPath("models/customer.ts")).toEqual(["models/customer.ts"])
})
