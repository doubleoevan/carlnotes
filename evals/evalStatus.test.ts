import { expect, test } from "bun:test"
import { fingerprints, selectSuites } from "./evalFingerprint"
import { resultLabel, shouldStopAfterRun, verdict } from "./evalStatus"

test("reject missing or failing original cases and recognize a newer shared test runner", () => {
	// compare the saved identity with the current tree
	const name = "team-chat"
	const saved = {
		name,
		writerModelIds: ["chat-model"],
		graderModelId: "score-model",
		complete: true,
		repeatCount: 3,
		passedRunCount: 33,
		runCount: 33,
		original: { passed: 3, total: 3 },
		added: { passed: 30, total: 30 },
		...fingerprints(name, ["chat-model"], "score-model"),
	}
	expect(verdict(name, saved)).toBe("current")
	expect(verdict(name)).toBe("not run")
	expect(resultLabel(verdict(name))).toBe("No saved result.")
	// never count a provider error as a completed test
	const interrupted = { ...saved, complete: false, errorCount: 4, passedRunCount: 16, runCount: 30 }
	expect(resultLabel(verdict(name, interrupted), interrupted)).toBe("Incomplete — 16 of 30 passed, 4 calls failed.")
	expect(verdict(name, { ...saved, errorCount: 1 })).toBe("incomplete")
	expect(resultLabel("writer changed", saved)).toContain("Outdated")
	expect(resultLabel("earlier test runner", saved)).toContain("Measured with an earlier test runner")
	expect(verdict(name, { ...saved, graderFingerprint: "prior" })).toBe("earlier test runner")
	expect(verdict(name, { ...saved, repeatCount: 1 })).toBe("incomplete")
	// Reject a purportedly complete result made only of later additions.
	expect(verdict(name, { ...saved, original: { passed: 0, total: 0 }, added: { passed: 33, total: 33 } })).toBe(
		"incomplete",
	)
	// Exercise both sides of the 90% gate.
	for (const passed of [26, 27, 28]) {
		const row = {
			...saved,
			original: { passed, total: 30 },
			added: { passed: 3, total: 3 },
			passedRunCount: passed + 3,
		}
		expect(verdict(name, row)).toBe(passed < 27 ? "missed gate" : "current")
	}
	// preserve every gate even if the pooled result passes
	expect(verdict(name, { ...saved, original: { passed: 2, total: 3 }, passedRunCount: 32 })).toBe("missed gate")
	expect(verdict(name, { ...saved, added: undefined })).toBe("incomplete")
	expect(verdict(name, { ...saved, original: { passed: -1, total: 3 }, added: { passed: 34, total: 30 } })).toBe(
		"incomplete",
	)
	expect(verdict(name, { ...saved, complete: false })).toBe("incomplete")
	expect(verdict(name, { ...saved, suiteFingerprint: "old" })).toBe("grading changed")
})

test("follow both sides of a rename and revisit a later fix", () => {
	const files = ["packages/models/prompts/chat-team.md", "packages/models/prompts/suggest-reply.md"]
	expect(selectSuites(files)).toContain("team-chat")
	expect(selectSuites(files)).toContain("suggested-replies")
	expect(selectSuites(["bun.lock"])).toContain("team-chat")
	expect(selectSuites(["packages/models/package.json"])).toContain("team-chat")
	expect(selectSuites(["evals/results/team-chat.json", "evals/README.md"])).toEqual([])
})

test("stop paid runs after a missing or stale result and continue only on a completed test", () => {
	// never let an earlier passing or failing result conceal an interrupted command
	expect(shouldStopAfterRun("team-chat", 0, "current", false)).toBe(true)
	expect(shouldStopAfterRun("team-chat", 1, "missed gate", false)).toBe(true)
	expect(shouldStopAfterRun("team-chat", 1, "incomplete", true)).toBe(true)
	expect(shouldStopAfterRun("team-chat", 2, "missed gate", true)).toBe(true)
	// require calibration to pass before spending on other suites
	expect(shouldStopAfterRun("grader-calibration", 1, "missed gate", true)).toBe(true)
	expect(shouldStopAfterRun("team-chat", 1, "missed gate", true)).toBe(false)
	expect(shouldStopAfterRun("team-chat", 0, "current", true)).toBe(false)
})
