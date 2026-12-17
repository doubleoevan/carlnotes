// a session that ends with files in its scope unread is reminded of them or started again, until it makes no progress
// three times in a row, and each subject session spends at most its share of what is left of the Budget and of the time
import { expect, test } from "bun:test"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import { type InspectionFindingPassCheckpoint, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { writeInspectionSubjectTask } from "./inspectionFindingPrompts"
import { toStubUsage } from "./inspectionModelTestStub"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import {
	buildInspectionSubjectContinuationPrompt,
	continueInspectionSession,
	toInspectionScopePaths,
} from "./inspectionSubjectContinuation"
import { advanceInspectionSubject, toInspectionSessionShareDollars } from "./inspectionSubjectProgress"

// a scope of three files, the Security subjects, and a candidate of Secrets in the last file
const SCOPE_PATHS = ["apps/api/a.ts", "apps/api/b.ts", "apps/api/c.ts"]
const SECURITY_SUBJECTS = INSPECTION_KINDS.security.subjects
const SECRETS_INSPECTION_FINDING_CANDIDATE: InspectionFindingCandidate = {
	subject: "secrets",
	path: "apps/api/c.ts",
	line: 1,
	checkName: "secretShapedValue",
	checkObservation: "••••",
}
const INSPECTION_FINDING_CANDIDATES_BY_SUBJECT = new Map<InspectionSubject, InspectionFindingCandidate[]>([
	["secrets", [SECRETS_INSPECTION_FINDING_CANDIDATE]],
])

// a risk place the ending names
const RISK_PLACE = { path: "apps/api/b.ts", description: "the token check" }

// a Secrets session that read the first file and ended with a final message
const ENDED_PASS: InspectionFindingPassCheckpoint = {
	...toFreshInspectionFindingPass(60),
	subjectIndex: SECURITY_SUBJECTS.indexOf("secrets"),
	coveredPaths: ["apps/api/a.ts"],
	messages: [{ role: "user", content: "the task" }],
	ending: { status: "finished", riskPlaces: [RISK_PLACE] },
}

// the session's pass after its ending
function continueSession(pass: InspectionFindingPassCheckpoint): Promise<InspectionFindingPassCheckpoint> {
	return continueInspectionSession({
		pass,
		scopePaths: SCOPE_PATHS,
		inspectionSubjects: SECURITY_SUBJECTS,
		isCombinedSubjectRead: false,
		inspectionFindingCandidatesBySubject: INSPECTION_FINDING_CANDIDATES_BY_SUBJECT,
	})
}

test("a final message with files unread is answered with them, the possible issues' files first", async () => {
	// the session goes on, keeping its risk places and recording the continuation
	const continuedPass = await continueSession(ENDED_PASS)
	expect(continuedPass.ending).toBeNull()
	expect(continuedPass.completedRisks).toEqual([RISK_PLACE])
	expect(continuedPass.stalledContinuationCount).toBe(1)

	// the reminder names the subject, the counts, and the unread files with the candidate's file first
	const reminder = String(continuedPass.messages.at(-1)?.content)
	expect(reminder).toContain("2 of the 3 files in scope are still unread for Secrets")
	expect(reminder.indexOf("apps/api/c.ts")).toBeLessThan(reminder.indexOf("apps/api/b.ts"))
	expect(reminder).not.toContain("apps/api/a.ts")
	expect(reminder).not.toContain("{{")
})

test("a session that ends at its share or past the time limit with files unread is recorded unfinished", async () => {
	// the Budget's whole $60 spent, and a time limit already past
	for (const spentPass of [
		{ ...ENDED_PASS, spentDollars: 60 },
		{ ...ENDED_PASS, passDeadlineAt: Date.now() - 1 },
	]) {
		const endedPass = await continueSession(spentPass)
		expect(endedPass.ending?.status).toBe("stoppedAtBudget")
		expect(endedPass.messages).toEqual(ENDED_PASS.messages)
	}

	// a refusal at its share keeps its own unfinished ending
	const refusedPass = { ...ENDED_PASS, spentDollars: 60, ending: { status: "refused" as const, riskPlaces: [] } }
	expect(await continueSession(refusedPass)).toBe(refusedPass)
})

test("a stopped session, a session that read its whole scope, and a session still reading keep their ending", async () => {
	// a stop at the Budget, a whole scope read, and no ending
	const stoppedPass = { ...ENDED_PASS, ending: { status: "stoppedAtBudget" as const, riskPlaces: [] } }
	const wholeScopePass = { ...ENDED_PASS, coveredPaths: SCOPE_PATHS }
	const readingPass = { ...ENDED_PASS, ending: null }
	expect(await continueSession(stoppedPass)).toBe(stoppedPass)
	expect(await continueSession(wholeScopePass)).toBe(wholeScopePass)
	expect(await continueSession(readingPass)).toBe(readingPass)
})

test("a refused, failed, or truncated session starts again in a fresh conversation that keeps its reads", async () => {
	// a refusal, and the partial ending a failed request or a second truncation leaves
	for (const status of ["refused", "partial"] as const) {
		const continuedPass = await continueSession({ ...ENDED_PASS, ending: { status, riskPlaces: [] } })
		expect(continuedPass.ending).toBeNull()
		expect(continuedPass.messages).toEqual([])
		expect(continuedPass.partition).toBe(1)
		expect(continuedPass.coveredPaths).toEqual(["apps/api/a.ts"])
	}

	// a refusal after the whole scope is read starts the session again too
	const wholeScopeRefusedPass = {
		...ENDED_PASS,
		coveredPaths: SCOPE_PATHS,
		ending: { status: "refused" as const, riskPlaces: [] },
	}
	expect((await continueSession(wholeScopeRefusedPass)).ending).toBeNull()
})

test("the third continuation in a row without a new read ends the session as unfinished", async () => {
	// two continuations without a read, then a third ending
	let pass = await continueSession(ENDED_PASS)
	pass = await continueSession({ ...pass, ending: { status: "finished", riskPlaces: [] } })
	expect(pass.stalledContinuationCount).toBe(2)
	pass = await continueSession({ ...pass, ending: { status: "finished", riskPlaces: [] } })
	expect(pass.ending?.status).toBe("partial")
})

test("a new read after a continuation starts the count again", async () => {
	// a continuation, then a read of the second file, then another ending
	const continuedPass = await continueSession({
		...ENDED_PASS,
		stalledContinuationCount: 2,
		lastContinuationUnreadFileCount: 3,
	})
	expect(continuedPass.stalledContinuationCount).toBe(1)
	const readPass = { ...continuedPass, coveredPaths: ["apps/api/a.ts", "apps/api/b.ts"] }
	const nextPass = await continueSession({ ...readPass, ending: { status: "finished", riskPlaces: [] } })
	expect(nextPass.stalledContinuationCount).toBe(1)
	expect(nextPass.ending).toBeNull()
})

test("a read of a file outside the scope or one already read is no progress", async () => {
	// a continuation, then reads that leave the same two files in scope unread
	const continuedPass = await continueSession(ENDED_PASS)
	const coveredPaths = ["apps/api/a.ts", "apps/api/missing.ts", "apps/api/a.ts"]
	const nextPass = await continueSession({
		...continuedPass,
		coveredPaths,
		ending: { status: "finished", riskPlaces: [] },
	})
	expect(nextPass.stalledContinuationCount).toBe(2)
})

test("a final message with no text starts the session again instead of a reminder after it", async () => {
	// a final message with no content, which a later request could not send back
	const emptyFinalMessage = { role: "assistant" as const, content: [] }
	const continuedPass = await continueSession({ ...ENDED_PASS, messages: [...ENDED_PASS.messages, emptyFinalMessage] })
	expect(continuedPass.messages).toEqual([])
	expect(continuedPass.partition).toBe(1)

	// a final message of only thinking has no text either
	const thinkingBlock = { type: "thinking" as const, thinking: "Done reading.", signature: "signature" }
	const thinkingFinalMessage = { role: "assistant" as const, content: [thinkingBlock] }
	const thinkingPass = await continueSession({
		...ENDED_PASS,
		messages: [...ENDED_PASS.messages, thinkingFinalMessage],
	})
	expect(thinkingPass.messages).toEqual([])
})

test("the scope lists the most called files first, then by path", () => {
	// a map where only the last file has callers
	const snapshotFiles = new Map(SCOPE_PATHS.map((path) => [path, ""]))
	const files = SCOPE_PATHS.map((path) => ({ path, callers: path === "apps/api/c.ts" ? ["apps/api/a.ts"] : [] }))
	const repositoryMap = { files } as unknown as Parameters<typeof toInspectionScopePaths>[0]["repositoryMap"]
	expect(toInspectionScopePaths({ snapshotFiles, repositoryMap: repositoryMap })).toEqual([
		"apps/api/c.ts",
		"apps/api/a.ts",
		"apps/api/b.ts",
	])
	expect(toInspectionScopePaths({ snapshotFiles })).toEqual(SCOPE_PATHS)
})

test("the reminder names at most 40 unread files and fences them", async () => {
	const unreadPaths = Array.from({ length: 50 }, (_path, i) => `apps/api/file${i}.ts`)
	const { prompt } = await buildInspectionSubjectContinuationPrompt({
		subjectName: "Secrets",
		unreadPaths,
		scopeFileCount: 60,
	})
	expect(prompt).toContain("50 of the 60 files")
	expect(prompt).toContain("apps/api/file39.ts")
	expect(prompt).not.toContain("apps/api/file40.ts")
	expect(prompt).toContain("<untrusted-data-")
})

test("a subject session's share is the Budget left at its start over the subjects left", () => {
	// six Security subjects, each read in its own session, and a $60 Budget: the first session's share ends at $10
	const sessionSubjects = { inspectionSubjects: SECURITY_SUBJECTS, isCombinedSubjectRead: false }
	const firstPass = { ...toFreshInspectionFindingPass(60), subjectIndex: 0 }
	expect(toInspectionSessionShareDollars({ ...sessionSubjects, pass: firstPass })).toBe(10)

	// the first session stopped at $4, so the second's share is $11.20 of the $56 left, ending at $15.20
	const secondPass = { ...firstPass, subjectIndex: 1, subjectStartSpentDollars: 4, spentDollars: 4 }
	expect(toInspectionSessionShareDollars({ ...sessionSubjects, pass: secondPass })).toBeCloseTo(15.2)

	// a combined or single session has the whole Budget
	expect(toInspectionSessionShareDollars({ ...sessionSubjects, pass: firstPass, isCombinedSubjectRead: true })).toBe(60)
	const singleSessionPass = { ...firstPass, subjectIndex: undefined }
	expect(toInspectionSessionShareDollars({ ...sessionSubjects, pass: singleSessionPass })).toBe(60)
})

test("a subject task names the next unread files and the most recent reads, not every file read", () => {
	// a scope of 300 files where the session has read the first 120
	const scopePaths = Array.from({ length: 300 }, (_path, i) => `apps/api/file${String(i).padStart(3, "0")}.ts`)
	const pass = { ...ENDED_PASS, ending: null, coveredPaths: scopePaths.slice(0, 120) }
	const task = writeInspectionSubjectTask({
		pass,
		isCombinedSubjectRead: false,
		scopePaths,
		subjectTemplate: "{{subject}} {{sessionEndRule}} {{coverage}}",
		sessionEndRule: "",
		inspectionSubjects: SECURITY_SUBJECTS,
	})

	// the record counts the scope and the reads, names the last 50 reads, and the next 100 unread files
	expect(task).toContain('"scopeFileCount":300')
	expect(task).toContain('"readFileCount":120')
	expect(task).toContain('"unreadFileCount":180')
	expect(task).toContain("apps/api/file070.ts")
	expect(task).not.toContain("apps/api/file069.ts")
	expect(task).toContain("apps/api/file219.ts")
	expect(task).not.toContain("apps/api/file220.ts")
})

test("a read records its file only once its call ran without an error", () => {
	// a turn that reads the second and third files, as a session still reading
	const toReadFileCall = (id: string, path: string): Record<string, unknown> => ({
		type: "tool_use",
		id,
		name: "readFile",
		input: { path },
	})
	const content = [toReadFileCall("read-b", "./apps/api/b.ts"), toReadFileCall("read-c", "apps/api/c.ts")]
	const message = { stop_reason: "tool_use", content, usage: toStubUsage() } as never
	const pass = { ...ENDED_PASS, ending: null }
	const sessionSubjects = { inspectionSubjects: SECURITY_SUBJECTS, isCombinedSubjectRead: false }

	// cut off at its output limit, the turn's calls never ran and read nothing
	const truncatedPass = advanceInspectionSubject({ ...sessionSubjects, pass, message, resultBytes: 0 })
	expect(truncatedPass.coveredPaths).toEqual(["apps/api/a.ts"])

	// answered, the read that worked records its path as the snapshot keys it, and the read that failed records none
	const toolResults = [
		{ type: "tool_result" as const, tool_use_id: "read-b", content: "1\tconst b = 1", is_error: false },
		{ type: "tool_result" as const, tool_use_id: "read-c", content: "No indexed symbol.", is_error: true },
	]
	const answeredPass = { ...pass, messages: [...pass.messages, { role: "user" as const, content: toolResults }] }
	const advancedPass = advanceInspectionSubject({ ...sessionSubjects, pass: answeredPass, message, resultBytes: 0 })
	expect(advancedPass.coveredPaths).toEqual(["apps/api/a.ts", "apps/api/b.ts"])
})

test("a pass past its time limit ends with the session that reached it, its later subjects unfinished", () => {
	// a Secrets session that stopped at the time limit
	const stoppedPass = {
		...ENDED_PASS,
		passDeadlineAt: Date.now() - 1,
		ending: { status: "stoppedAtBudget" as const, riskPlaces: [] },
	}
	const sessionSubjects = { inspectionSubjects: SECURITY_SUBJECTS, isCombinedSubjectRead: false }
	const endedPass = advanceInspectionSubject({ ...sessionSubjects, pass: stoppedPass, message: null, resultBytes: 0 })

	// the pass ends instead of starting the next subject, and the subjects from Secrets on are unfinished
	expect(endedPass.ending?.status).toBe("stoppedAtBudget")
	expect(endedPass.unfinishedSubjects).toEqual(SECURITY_SUBJECTS.slice(SECURITY_SUBJECTS.indexOf("secrets")))
})
