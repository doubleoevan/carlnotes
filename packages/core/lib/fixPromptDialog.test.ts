import { describe, expect, test } from "bun:test"
import {
	type FixPrompt,
	toAlphabeticalFixPromptModelLines,
	toFixPromptCommitLine,
	toFixPromptModelTableLines,
} from "@carlnotes/contracts/fixPrompts"
import {
	FIX_PROMPT_DIALOG_TABS,
	toFixPromptExportCountLine,
	toFixPromptExportFileName,
	toFixPromptFormatChoices,
	toFixPromptText,
} from "./fixPromptDialog"

// a Fix Prompt at abc1234 with two formats and two model lines
const FIX_PROMPT: FixPrompt = {
	commitSha: "abc1234ffffffffffffffffffffffffffffffffff",
	commitSubject: "Load the cart once",
	formats: [
		{ format: "agentPrompt", text: "agent prompt text" },
		{ format: "githubIssue", text: "github issue text" },
	],
	modelLines: [
		{ codingAgent: "Claude Code", modelName: "Fable 5.2", modelEffortName: "high", note: null },
		{ codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "high", note: "without Fable access" },
	],
}

describe("the dialog's words", () => {
	test("the tab row holds Prompt alone", () => {
		expect(FIX_PROMPT_DIALOG_TABS).toEqual([{ value: "prompt", label: "Prompt" }])
	})

	test("the commit line names the commit where the issue was last seen at 7 characters", () => {
		expect(toFixPromptCommitLine(FIX_PROMPT.commitSha)).toBe(
			"based on abc1234, the commit where this issue was last seen",
		)
	})

	test("the format choice offers the known formats in order, and the copy reads the chosen one's text alone", () => {
		// a format this release does not know is left out
		const fixPrompt: FixPrompt = {
			...FIX_PROMPT,
			formats: [...FIX_PROMPT.formats, { format: "unknown", text: "later format" }],
		}
		expect(toFixPromptFormatChoices(fixPrompt)).toEqual([
			{ value: "agentPrompt", label: "Agent prompt" },
			{ value: "githubIssue", label: "GitHub issue text" },
		])

		// each format's text
		expect(toFixPromptText(fixPrompt, "agentPrompt")).toBe("agent prompt text")
		expect(toFixPromptText(fixPrompt, "githubIssue")).toBe("github issue text")
	})

	test("the model table reads a row per model line alphabetically, each note after its model", () => {
		expect(toFixPromptModelTableLines(FIX_PROMPT.modelLines)).toEqual([
			"Recommended model and reasoning effort",
			"| Coding agent | Model | Reasoning effort |",
			"| --- | --- | --- |",
			"| Claude Code | Fable 5.2 | high |",
			"| Claude Code | Opus 5.5 (without Fable access) | high |",
		])
		expect(toFixPromptModelTableLines([])).toEqual([])

		// a later coding agent, listed first, follows the earlier one
		const claudeCodeLine = { codingAgent: "Claude Code", modelName: "Fable 5.2", modelEffortName: "high", note: null }
		const opusLine = { codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "high", note: null }
		const codexLine = { codingAgent: "Codex", modelName: "GPT-6.2 Astra", modelEffortName: "high", note: null }
		expect(toAlphabeticalFixPromptModelLines([codexLine, opusLine, claudeCodeLine])).toEqual([
			claudeCodeLine,
			opusLine,
			codexLine,
		])
	})
})

describe("the export's words", () => {
	test("the count line counts the issues, singular for one", () => {
		expect(toFixPromptExportCountLine(148)).toBe("148 issues")
		expect(toFixPromptExportCountLine(1)).toBe("1 issue")
	})

	test("the file name is the Topic's slug, or inspection for a name with no letter or digit", () => {
		expect(toFixPromptExportFileName("Bean Market performance")).toBe("bean-market-performance-fix-prompt.md")
		expect(toFixPromptExportFileName("☕☕")).toBe("inspection-fix-prompt.md")
	})
})
