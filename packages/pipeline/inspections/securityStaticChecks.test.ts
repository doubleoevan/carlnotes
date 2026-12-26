// the order in which the Security checks keep a subject's candidates. the sink calls are written by hand, because the
// order is the same for every language
import { expect, test } from "bun:test"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { writeInspectionSubjectTask } from "./inspectionFindingPrompts"
import {
	type InspectionFindingCandidate,
	MAX_PROMPT_CANDIDATES,
	MAX_SUBJECT_CANDIDATES,
} from "./inspectionStaticChecks"
import { runSecurityStaticChecks } from "./securityStaticChecks"

/**
 * Returns the injection candidates of one check in one file, one for each line.
 */
function toSinkCalls(filePath: string, checkName: string, candidateCount: number): SourceReaderCandidate[] {
	return Array.from({ length: candidateCount }, (_, lineIndex) => ({
		subject: "injection",
		path: filePath,
		line: lineIndex + 1,
		checkName,
		checkObservation: "a value that can change",
	}))
}

/**
 * Returns the candidates that the Security checks keep of sink calls in files with no text.
 */
function keepSinkCalls(sourceCandidates: SourceReaderCandidate[]): Promise<InspectionFindingCandidate<"security">[]> {
	return runSecurityStaticChecks(
		{ sourceCandidates },
		new Map(sourceCandidates.map((sourceCandidate) => [sourceCandidate.path, ""])),
	)
}

/**
 * Writes each candidate as `path:line check`.
 */
function listCandidates(findingCandidates: InspectionFindingCandidate[]): string[] {
	return findingCandidates.map(
		(findingCandidate) => `${findingCandidate.path}:${findingCandidate.line} ${findingCandidate.checkName}`,
	)
}

test("a prompt with room for every candidate keeps the order of the files", async () => {
	const [searchQuery] = toSinkCalls("search.php", "rawQuery", 1)
	const sourceCandidates = [
		...toSinkCalls("page.php", "rawHtml", MAX_PROMPT_CANDIDATES - 1),
		{ ...searchQuery, hasRequestData: true } as SourceReaderCandidate,
	]
	expect(await keepSinkCalls(sourceCandidates)).toEqual(sourceCandidates as never)
})

test("a longer list starts with request data and the first candidate of each file, and the checks take turns", async () => {
	const [firstQuery, secondQuery, thirdQuery] = toSinkCalls("search.php", "rawQuery", 3)
	const sourceCandidates = [
		...toSinkCalls("page.php", "rawHtml", MAX_PROMPT_CANDIDATES),
		...toSinkCalls("report.php", "rawHtml", 2),
		...([firstQuery, secondQuery, { ...thirdQuery, hasRequestData: true }] as SourceReaderCandidate[]),
		...toSinkCalls("tools.php", "shellCommand", 1),
	]
	const keptCandidates = await keepSinkCalls(sourceCandidates)
	expect(listCandidates(keptCandidates).slice(0, 9)).toEqual([
		"search.php:3 rawQuery",
		"page.php:1 rawHtml",
		"tools.php:1 shellCommand",
		"report.php:1 rawHtml",
		"search.php:1 rawQuery",
		"page.php:2 rawHtml",
		"search.php:2 rawQuery",
		"report.php:2 rawHtml",
		"page.php:3 rawHtml",
	])
	expect(listCandidates(keptCandidates).sort()).toEqual(listCandidates(sourceCandidates as never).sort())

	// expect the first hundred in a session's task
	const subjectTask = writeInspectionSubjectTask({
		pass: { messages: [], findings: [], ending: null, spentDollars: 0, turnCount: 0 } as never,
		isCombinedSubjectRead: false,
		scopePaths: ["page.php", "report.php", "search.php", "tools.php"],
		inspectionFindingCandidatesBySubject: new Map([["injection", keptCandidates]]),
		subjectTemplate: "{{coverage}}",
		sessionEndRule: "",
		inspectionSubjects: ["injection"],
	})
	const promptCandidates = JSON.stringify(keptCandidates.slice(0, MAX_PROMPT_CANDIDATES))
	expect(subjectTask).toContain(`"inspectionFindingCandidates":${promptCandidates},`)
})

test("a longer list puts production code before tests, even if the tests read request data", async () => {
	const testCalls = toSinkCalls("tests/reader_search.py", "rawQuery", MAX_PROMPT_CANDIDATES)
	const sourceCandidates = [
		...testCalls.map((testCall): SourceReaderCandidate => ({ ...testCall, hasRequestData: true })),
		...toSinkCalls("library/reader_search.py", "rawQuery", 2),
	]
	expect(listCandidates(await keepSinkCalls(sourceCandidates)).slice(0, 3)).toEqual([
		"library/reader_search.py:1 rawQuery",
		"library/reader_search.py:2 rawQuery",
		"tests/reader_search.py:1 rawQuery",
	])
})

test("files full of secret-shaped values hide no other file's secret", async () => {
	const passwordLine = "DB_PASSWORD=Tr0ub4dor\n"
	const snapshotFiles = new Map([
		["first/.env", passwordLine.repeat(MAX_SUBJECT_CANDIDATES)],
		["second/.env", passwordLine.repeat(MAX_SUBJECT_CANDIDATES)],
		["third/.env", passwordLine.repeat(MAX_SUBJECT_CANDIDATES)],
		["fourth/.env", passwordLine],
	])
	const secretCandidates = await runSecurityStaticChecks({ sourceCandidates: [] }, snapshotFiles)
	expect(secretCandidates).toHaveLength(MAX_SUBJECT_CANDIDATES)
	expect(listCandidates(secretCandidates).slice(0, 6)).toEqual([
		"first/.env:1 secretShapedValue",
		"second/.env:1 secretShapedValue",
		"third/.env:1 secretShapedValue",
		"fourth/.env:1 secretShapedValue",
		"first/.env:2 secretShapedValue",
		"second/.env:2 secretShapedValue",
	])
})
