import { expect, test } from "bun:test"
import {
	compareInputs,
	eligibleResult,
	fingerprints,
	manualWriterFiles,
	modelLibraries,
	previousCoverage,
	selectSuites,
	suiteInputs,
} from "./evalFingerprint"
import { coverageIssues, promptCoverage } from "./promptCoverage"

test("a new or removed template, empty reason or unknown suite blocks preflight", () => {
	expect(coverageIssues(["new"], { old: [] }, {})).toHaveLength(2)
	expect(coverageIssues(["a"], { a: { reason: " " } }, {})).toHaveLength(1)
	expect(coverageIssues(["a"], { a: ["missing"] }, {})).toHaveLength(1)
	expect(coverageIssues(["a"], { a: { reason: "needs a live recording" } }, {})).toEqual([])
	expect(promptCoverage["chat-conduct"]).toContain("new-topic-chat")
})

test("dirty inputs, model identity and grading versions have distinct responses", () => {
	const hash = fingerprints("suggested-replies", ["cheap-model"], "score-model")
	const changed = fingerprints("suggested-replies", ["chat-model"], "score-model")
	expect(compareInputs(hash, changed)).toBe("writer changed")
	expect(compareInputs(hash, fingerprints("suggested-replies", ["cheap-model"], "chat-model"))).toBe("grading changed")
	// keep historical and harness-only evidence distinct
	expect(compareInputs({}, hash)).toBe("unverified")
	expect(compareInputs({ ...hash, graderFingerprint: "old" }, hash)).toBe("earlier test runner")
	expect(compareInputs(hash, hash)).toBe("current")
})

test("mark both Topic chat writers stale when the reader's calendar limits change", () => {
	// Include the same date filter in suite selection and saved writer inputs.
	const topicMemoryDatesPath = "packages/pipeline/chat/topicMemoryDates.ts"
	const affectedChatSuites = selectSuites([topicMemoryDatesPath])
	for (const chatSuiteName of ["topic-chat", "topic-chat-tools"]) {
		expect(affectedChatSuites).toContain(chatSuiteName)
		expect(suiteInputs(chatSuiteName).writer).toContain(topicMemoryDatesPath)
	}
})

test("follow shared fragments, tools, old paths and cases while leaving inspection releases separate", () => {
	expect(selectSuites(["evals/evalHarness.ts"])).toEqual(["grader-calibration"])
	expect(selectSuites(["packages/models/prompts/chat-team.md"])).toEqual(["grader-calibration", "team-chat"])
	expect(selectSuites(["apps/api/tool/newTopicChatTools.ts"])).toContain("new-topic-chat")
	expect(selectSuites(["packages/pipeline/chat/topicEditReply.ts"])).toContain("new-topic-chat")
	expect(selectSuites(["packages/pipeline/chat/draftEditReply.ts"])).toContain("new-topic-chat")
	expect(selectSuites(["packages/pipeline/chat/podcastReply.ts"])).toContain("podcast-chat")
	expect(selectSuites(["apps/api/tool/chatTools.ts"])).toContain("team-chat")
	// include schema changes and the builder of the draft block
	expect(selectSuites(["apps/api/tool/topicTools.ts"])).toContain("new-topic-chat")
	expect(selectSuites(["packages/pipeline/chat/chatPrompts.ts"])).toContain("suggested-replies")
	expect(suiteInputs("topic-chat-tools").checks).toContain("evals/topic-chat/topicChatCases.ts")
	expect(selectSuites(["evals/inspection-findings/inspectionFindingsEval.ts", "evals/results/foo.json"])).toEqual([])
	expect(selectSuites(["evals/team-chat/teamChatRubrics.ts"])).toEqual(["grader-calibration", "team-chat"])
})

test("leave proof grading and both Security writers to the Inspection release suite", () => {
	const stems = ["grade-security-proof", "prepare-security-guidance", "inspection-security-recheck"]
	for (const stem of stems) {
		expect(promptCoverage[stem]).toEqual(["inspection-findings"])
	}
	// neither a manual template nor a split runner enters promptfoo
	const manual = ["inspectionFindingsEval", "inspectionEvalPlan", "securityProofEval"]
	expect(
		selectSuites([
			...stems.map((stem) => `packages/models/prompts/${stem}.md`),
			...manual.map((file) => `evals/inspection-findings/${file}.ts`),
		]),
	).toEqual([])
})

test("track installed model code independently of grader and unrelated upgrades", () => {
	const base = modelLibraries({ ai: ["ai@7"], "@ai-sdk/openai": ["@ai-sdk/openai@4"], zod: ["zod@4"] })
	expect(base).toHaveLength(3)
	expect(
		modelLibraries({
			ai: ["ai@7"],
			"@ai-sdk/openai": ["@ai-sdk/openai@4"],
			zod: ["zod@4"],
			promptfoo: ["promptfoo@2"],
			vite: ["vite@7"],
		}),
	).toEqual(base)
	// distinguish upgrades and nested provider changes
	expect(modelLibraries({ ai: ["ai@8"], "@ai-sdk/openai": ["@ai-sdk/openai@4"], zod: ["zod@4"] })).not.toEqual(base)
	expect(modelLibraries({ "ai/@ai-sdk/provider": ["@ai-sdk/provider@4"] })).toHaveLength(1)
})

test("exclude partial, renamed and obsolete reports", () => {
	const report = { name: "team-chat", passedRunCount: 1, runCount: 1 }
	expect(eligibleResult("team-chat.json", { ...report, complete: false })).toBe(false)
	expect(eligibleResult("extra.json", report)).toBe(false)
	expect(eligibleResult("dashboard-paragraph.json", { ...report, name: "dashboard-paragraph" })).toBe(false)
	expect(eligibleResult("inspection-findings.json", { ...report, name: "inspection-findings" })).toBe(true)
})

test("changing the shared chat model invalidates Dashboard grades and calibration", () => {
	const aliases = "packages/models/models.ts"
	const suites = selectSuites([aliases])
	expect(suites).toContain("dashboard-ai-summary")
	expect(suites).toContain("grader-calibration")
	expect(suiteInputs("dashboard-ai-summary").checks).toContain(aliases)
})

test("registering a manual skill suite selects no unrelated writers", () => {
	expect(
		selectSuites([
			"evals/evalFingerprint.ts",
			"evals/promptCoverage.ts",
			"packages/models/prompts/fetch.ts",
			"packages/models/prompts/extract-skill-entries.md",
			"evals/package-skills/gradeSkillEntries.ts",
		]),
	).toEqual([])
	// Bind the new prompt to its own writer only.
	expect(suiteInputs("package-skills").writer).toContain("packages/models/prompts/extract-skill-entries.md")
	expect(suiteInputs("topic-chat-tools").writer).not.toContain("packages/models/prompts/extract-skill-entries.md")
})
test("select both owners on a transfer and leave unrelated suites current", () => {
	const source = 'export const promptCoverage = {\n"chat-team": ["topic-chat"],\n}'
	const previous = { ...promptCoverage, ...previousCoverage(source) }
	expect(selectSuites(["evals/promptCoverage.ts"], previous)).toEqual(["grader-calibration", "team-chat", "topic-chat"])
	// Adding a manual suite changes only its own prompt inputs.
	const { "extract-skill-entries": _added, ...unchanged } = promptCoverage
	expect(selectSuites(["evals/promptCoverage.ts"], unchanged)).toEqual([])
})

test("route the Skill writer to its manual gate while retaining shared and unregistered checks", () => {
	const writer = "packages/models/skillEntryWriter.ts"
	expect(manualWriterFiles("package-skills")).toContain(writer)
	expect(suiteInputs("package-skills").writer).toContain("crates/source-reader/src/skill_examples.rs")
	expect(selectSuites([writer])).toEqual([])
	expect(selectSuites(["packages/models/AGENTS.md"])).toEqual([])
	// Adding a manual file cannot hide a promptfoo change.
	expect(selectSuites([writer, "packages/models/prompts/chat-team.md"])).toEqual(["grader-calibration", "team-chat"])
	expect(selectSuites([writer, "packages/models/unregistered.ts"])).toContain("topic-chat-tools")
	expect(selectSuites(["evals/evalSpend.ts"])).toContain("grader-calibration")
})
