import { afterEach, beforeEach, expect, test } from "bun:test"
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { checkAgentParity, EVAL_SKILLS } from "./agentParity"

let fixtureRoot: string

beforeEach(() => {
	// isolate each mutation from the real agent settings
	fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), "carlnotes agents ")))
	for (const projectFilePath of [
		"AGENTS.md",
		"CLAUDE.md",
		".claude/settings.json",
		".codex/hooks.json",
		".gemini/settings.json",
		".opencode/plugin/guardrails.mjs",
	]) {
		copyToFixture(projectFilePath)
	}

	// include upstream metadata in every discovery path
	for (const skill of EVAL_SKILLS) {
		copyToFixture(`.agents/skills/${skill}/SKILL.md`)
		copyToFixture(`.agents/skills/${skill}/agents/openai.yaml`)
		symlinkToFixture(`../../.agents/skills/${skill}`, `.claude/skills/${skill}`)
	}
	// Install the shared review without a command shortcut.
	copyToFixture(".agents/skills/ponytail-review/SKILL.md")
	symlinkToFixture("../../.agents/skills/ponytail-review", ".claude/skills/ponytail-review")
	// connect two authored workflows and an independent OpenSpec variant
	for (const workflowName of ["ship", "audit-structure"]) {
		copyToFixture(`.agents/skills/${workflowName}/SKILL.md`)
		symlinkToFixture(`../../.agents/skills/${workflowName}`, `.claude/skills/${workflowName}`)
		copyToFixture(`.agents/commands/${workflowName}.md`)
		for (const agentFolder of [".claude", ".opencode"]) {
			symlinkToFixture(`../../.agents/commands/${workflowName}.md`, `${agentFolder}/commands/${workflowName}.md`)
		}
	}

	// keep generated files in each CLI target
	symlinkToFixture("../.agents/skills", ".grok/skills")
	for (const agentFolder of [".agents", ".claude", ".opencode"]) {
		copyToFixture(`${agentFolder}/skills/openspec-apply-change/SKILL.md`)
	}
	copyToFixture(".claude/commands/opsx/apply.md")
	copyToFixture(".opencode/commands/opsx-apply.md")
})

afterEach(() => rmSync(fixtureRoot, { recursive: true, force: true }))

test("accept the repository and agent-specific generated instructions", async () => {
	// require clean results before introducing any drift
	expect(await checkAgentParity(process.cwd())).toEqual([])
	expect(await checkAgentParity(fixtureRoot)).toEqual([])
})

test("require the shared instructions and the project ship workflow", async () => {
	// drop the rule import and let the built-in workflow take precedence
	writeFileSync(join(fixtureRoot, "CLAUDE.md"), "# Claude Code")
	const claudeSettingsPath = join(fixtureRoot, ".claude/settings.json")
	const claudeSettings = JSON.parse(readFileSync(claudeSettingsPath, "utf8"))
	delete claudeSettings.skillOverrides
	writeFileSync(claudeSettingsPath, JSON.stringify(claudeSettings))

	// require an exact context filename for Gemini
	const geminiPath = join(fixtureRoot, ".gemini/settings.json")
	const geminiSettings = JSON.parse(readFileSync(geminiPath, "utf8"))
	geminiSettings.context.fileName = "OTHER-AGENTS.md"
	writeFileSync(geminiPath, JSON.stringify(geminiSettings))

	// report all three problems together
	const parityDiagnostics = (await checkAgentParity(fixtureRoot)).join("\n")
	expect(parityDiagnostics).toContain("import @AGENTS.md")
	expect(parityDiagnostics).toContain("disable ship-local")
	expect(parityDiagnostics).toContain("must load AGENTS.md")
})

test("reject disabled checks even when the script name is present", async () => {
	// leave the real command in the file but skip execution after edits
	const geminiSettingsPath = join(fixtureRoot, ".gemini/settings.json")
	const geminiSettings = JSON.parse(readFileSync(geminiSettingsPath, "utf8"))
	const afterToolEntry = geminiSettings.hooks.AfterTool[0]
	afterToolEntry.matcher = "read_file"
	writeFileSync(geminiSettingsPath, JSON.stringify(geminiSettings))
	expect((await checkAgentParity(fixtureRoot)).join("\n")).toContain("Gemini CLI: .gemini/settings.json")

	// restore the event but replace execution with an echo
	afterToolEntry.matcher = "write_file|replace"
	afterToolEntry.hooks[0].command = "echo scripts/check-edits.sh"
	writeFileSync(geminiSettingsPath, JSON.stringify(geminiSettings))
	expect((await checkAgentParity(fixtureRoot)).join("\n")).toContain("scripts/check-edits.sh")
})

test("reject a plugin that swallows a failed edit and report the shared hook for its three readers", async () => {
	// replace the plugin's error path and remove the inherited hook
	const openCodePluginPath = join(fixtureRoot, ".opencode/plugin/guardrails.mjs")
	writeFileSync(openCodePluginPath, readFileSync(openCodePluginPath, "utf8").replace(/throw new Error.*/, "return"))
	unlinkSync(join(fixtureRoot, ".claude/settings.json"))
	const parityDiagnostics = (await checkAgentParity(fixtureRoot)).join("\n")
	expect(parityDiagnostics).toContain("OpenCode: .opencode/plugin/guardrails.mjs")

	// name every consumer of the missing settings
	for (const agentName of ["Claude Code", "Cursor", "Grok Build"]) {
		expect(parityDiagnostics).toContain(`${agentName}: .claude/settings.json`)
	}
})

test("reject a missing link, a private copy and a generated skill linked over its CLI output", async () => {
	// remove a single discovery link
	const claudeShipSkillPath = ".claude/skills/ship"
	unlinkSync(join(fixtureRoot, claudeShipSkillPath))
	expect((await checkAgentParity(fixtureRoot)).join("\n")).toContain(
		`Claude Code: missing ${claudeShipSkillPath}/SKILL.md`,
	)

	// require the canonical directory even for an identical copy
	copyToFixture(".agents/skills/ship/SKILL.md", `${claudeShipSkillPath}/SKILL.md`)
	expect((await checkAgentParity(fixtureRoot)).join("\n")).toContain(
		`${claudeShipSkillPath} must resolve to .agents/skills/ship`,
	)

	// reject a generated variant that now points to a different agent's instructions
	const openCodeSkillFolder = ".opencode/skills/openspec-apply-change"
	rmSync(join(fixtureRoot, openCodeSkillFolder), { recursive: true })
	symlinkToFixture("../../.agents/skills/openspec-apply-change", openCodeSkillFolder)
	expect((await checkAgentParity(fixtureRoot)).join("\n")).toContain(`regenerate ${openCodeSkillFolder}`)
})

test("reject shared sources outside the checkout and copied shortcuts", async () => {
	// link to valid skills in another checkout at both levels
	const sharedShipFolder = ".agents/skills/ship"
	const auditSkillFilePath = ".agents/skills/audit-structure/SKILL.md"
	rmSync(join(fixtureRoot, sharedShipFolder), { recursive: true })
	unlinkSync(join(fixtureRoot, auditSkillFilePath))
	symlinkToFixture(join(process.cwd(), sharedShipFolder), sharedShipFolder)
	symlinkToFixture(join(process.cwd(), auditSkillFilePath), auditSkillFilePath)

	// replace a command link with a byte-identical copy
	const claudeShipCommandPath = ".claude/commands/ship.md"
	unlinkSync(join(fixtureRoot, claudeShipCommandPath))
	copyToFixture(claudeShipCommandPath)
	const parityDiagnostics = (await checkAgentParity(fixtureRoot)).join("\n")
	expect(parityDiagnostics).toContain(`Shared: ${sharedShipFolder}/SKILL.md must be a regular file`)
	expect(parityDiagnostics).toContain(`Shared: ${auditSkillFilePath} must be a regular file`)
	expect(parityDiagnostics).toContain(`${claudeShipCommandPath} must link`)
})

test("reject command-only workflows and independent steps in a shortcut", async () => {
	// test a private command even inside a generated namespace
	writeFileSync(join(fixtureRoot, ".claude/commands/opsx/review.md"), "Run a review")
	writeFileSync(join(fixtureRoot, ".agents/commands/ship.md"), "Run the release independently")
	const parityDiagnostics = (await checkAgentParity(fixtureRoot)).join("\n")
	expect(parityDiagnostics).toContain(".agents/skills/review/SKILL.md")
	expect(parityDiagnostics).toContain(".opencode/commands/ship.md")
})

function copyToFixture(source: string, destination = source): void {
	// copy only the source needed for this fixture
	const fixtureFilePath = join(fixtureRoot, destination)
	mkdirSync(dirname(fixtureFilePath), { recursive: true })
	copyFileSync(source, fixtureFilePath)
}

function symlinkToFixture(target: string, destination: string): void {
	// preserve project-relative discovery links
	const fixtureFilePath = join(fixtureRoot, destination)
	mkdirSync(dirname(fixtureFilePath), { recursive: true })
	symlinkSync(target, fixtureFilePath)
}

test("a missing eval source or agent link fails parity", async () => {
	// remove independent parts of the installation
	unlinkSync(join(fixtureRoot, ".claude/skills/eval-audit"))
	rmSync(join(fixtureRoot, ".agents/skills/write-code-eval"), { recursive: true })
	const issues = (await checkAgentParity(fixtureRoot)).join("\n")
	expect(issues).toContain("eval-audit")
	expect(issues).toContain("write-code-eval")
})

test("ship still requires its reviewer when both the source and link are missing", async () => {
	// Simulate losing the whole installation in a fixture.
	unlinkSync(join(fixtureRoot, ".claude/skills/ponytail-review"))
	rmSync(join(fixtureRoot, ".agents/skills/ponytail-review"), { recursive: true })
	expect(await checkAgentParity(fixtureRoot)).toContain("Missing ship review skill: ponytail-review")
})
