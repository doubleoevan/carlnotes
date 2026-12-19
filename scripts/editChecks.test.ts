import { afterEach, beforeEach, expect, test } from "bun:test"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

// exercise the same command for all hook inputs and preflight
const editCheckCommand = ["bash", "scripts/check-edits.sh"]
const uncommentedStatements = "record()\n".repeat(9)
const uncommentedRustStatements = "record();\n".repeat(9)
const commentedStatements = `// record the initial sample\nrecord()\n\n// record the remaining samples\n${"record()\n".repeat(8)}`
type CommandResult = { exitCode: number; stdout: string; stderr: string }
let fixtureRoot: string

beforeEach(() => {
	// isolate the index, branches and scripts from the developer's checkout
	fixtureRoot = mkdtempSync(join(tmpdir(), "carlnotes edit checks "))
	git("init", "-q", "-b", "main")
	mkdirSync(join(fixtureRoot, "scripts"))
	// resolve the counter's parser from the real checkout
	symlinkSync(resolve("scripts/check-comment-groups.ts"), join(fixtureRoot, "scripts/check-comment-groups.ts"))
	writeFixture(".git/info/exclude", "/scripts/check-comment-groups.ts\n")
	for (const scriptName of ["check-edits", "check-comment-groups", "check-structure", "preflight"]) {
		copyFileSync(`scripts/${scriptName}.sh`, join(fixtureRoot, "scripts", `${scriptName}.sh`))
	}
})

afterEach(() => rmSync(fixtureRoot, { recursive: true, force: true }))

test("check Git changes independently of Claude Code, Codex or empty input", () => {
	// leave a violation on main and change a different file without a final newline
	writeFixture("legacy.ts", uncommentedStatements)
	writeFixture("changed.ts", "record()\n")
	writeFixture("legacy.rs", uncommentedRustStatements)
	writeFixture("changed.rs", "record();\n")
	createFixtureCommit(["legacy.ts", "changed.ts", "legacy.rs", "changed.rs"])
	writeFixture("changed.ts", uncommentedStatements.trimEnd())
	writeFixture("changed.rs", uncommentedRustStatements)

	// point both payloads at the untouched file to catch any reliance on their contents
	const hookInputs = [
		JSON.stringify({ tool_name: "Edit", tool_input: { file_path: "legacy.ts" } }),
		JSON.stringify({
			tool_name: "apply_patch",
			tool_input: { command: "*** Begin Patch\n*** Update File: legacy.ts\n*** End Patch" },
		}),
		"",
	]
	for (const hookInput of hookInputs) {
		// reject the ninth line and name only the file Git selected
		const editCheckResult = runCommand(editCheckCommand, { stdin: hookInput })
		expect(editCheckResult.exitCode).toBe(2)
		expect(editCheckResult.stdout).toBe("")
		expect(editCheckResult.stderr).toContain("changed.ts has 9 consecutive uncommented lines from line 1")
		expect(editCheckResult.stderr).toContain("changed.rs has 9 consecutive uncommented lines from line 1")
		expect(editCheckResult.stderr).not.toContain("legacy.")
	}

	// accept the same statements in groups of one and eight
	writeFixture("changed.ts", commentedStatements)
	writeFixture("changed.rs", `// record every sample\n${"record();\n".repeat(8)}`)
	for (const hookInput of hookInputs) {
		expect(runCommand(editCheckCommand, { stdin: hookInput })).toEqual({ exitCode: 0, stdout: "", stderr: "" })
	}
})

test("report misplaced manifests and comment failures together and ignore untouched files", () => {
	// keep the standalone repository audit independent of the edit selection
	writeFixture("scripts/package.json", "{}")
	createFixtureCommit(["scripts/package.json"])
	expect(runCommand(["bash", "scripts/check-structure.sh"]).exitCode).toBe(2)
	expect(runCommand(editCheckCommand).exitCode).toBe(0)

	// reject a manifest even when the edit contains no TypeScript
	writeFixture("scripts/package.json", '{"name":"misplaced"}')
	expect(runCommand(editCheckCommand).exitCode).toBe(2)
	writeFixture("new.ts", uncommentedStatements)

	// surface both diagnostics through preflight
	const preflightResult = runCommand(["bash", "scripts/preflight.sh"])
	expect(preflightResult.exitCode).toBe(2)
	expect(preflightResult.stderr).toContain("structure: scripts/package.json")
	expect(preflightResult.stderr).toContain("new.ts has 9")
})

test("run the configured hooks from a subdirectory without edit arguments", () => {
	// give each agent the same untracked violation
	writeFixture("main.ts", commentedStatements)
	createFixtureCommit(["main.ts"])
	writeFixture("new.ts", uncommentedStatements)
	const workingDirectory = join(fixtureRoot, "scripts")

	// invoke each JSON hook from the same subdirectory
	for (const [settingsPath, hookEvent] of [
		[".claude/settings.json", "PostToolUse"],
		[".codex/hooks.json", "PostToolUse"],
		[".gemini/settings.json", "AfterTool"],
	] as const) {
		const editHooks = JSON.parse(readFileSync(settingsPath, "utf8")).hooks[hookEvent][0].hooks
		expect(editHooks).toHaveLength(1)
		const hookResult = runCommand(["bash", "-c", editHooks[0].command], {
			cwd: workingDirectory,
			stdin: JSON.stringify({ tool_input: { file_path: "main.ts" } }),
		})
		expect(hookResult.exitCode).toBe(2)
		expect(hookResult.stderr).toContain("new.ts has 9")
	}

	// run OpenCode with its Bun shell and verify that reads skip the check
	copyFileSync(".opencode/plugin/guardrails.mjs", join(workingDirectory, "guardrails.mjs"))
	const pluginScript = `
		import { $ } from "bun"
		import { GuardrailsPlugin } from "./guardrails.mjs"
		// exercise the selected tool without passing any file paths
		const hooks = await GuardrailsPlugin({ $, directory: process.cwd() })
		await hooks["tool.execute.after"]({tool: process.argv.at(-1)})
	`

	// distinguish a read from an edit in the same working tree
	const pluginCommand = [process.execPath, "-e", pluginScript]
	expect(runCommand([...pluginCommand, "read"], { cwd: workingDirectory }).exitCode).toBe(0)
	const pluginResult = runCommand([...pluginCommand, "apply_patch"], { cwd: workingDirectory })
	expect(pluginResult.exitCode).not.toBe(0)
	expect(pluginResult.stderr).toContain("new.ts has 9")
})

test("preflight includes unchanged, branch, staged, unstaged and untracked TypeScript", () => {
	// start with an untouched violation and two clean files on main
	writeFixture("legacy.ts", uncommentedStatements)
	writeFixture("staged.ts", commentedStatements)
	writeFixture("unstaged.ts", commentedStatements)
	const mainSha = createFixtureCommit(["legacy.ts", "staged.ts", "unstaged.ts"])
	git("switch", "-q", "-c", "work")

	// put one violation in each source of changes
	writeFixture("branch.ts", uncommentedStatements)
	createFixtureCommit(["branch.ts"], mainSha)
	writeFixture("staged.ts", uncommentedStatements)
	git("add", "--", "staged.ts")
	writeFixture("unstaged.ts", uncommentedStatements)
	writeFixture("new file.ts", uncommentedStatements)
	writeFixture("ignored.tsx", uncommentedStatements)

	// run the actual preflight and require it to stop before the other tools
	const preflightResult = runCommand(["bash", "scripts/preflight.sh"])
	expect(preflightResult.exitCode).toBe(2)
	expect(preflightResult.stderr).toContain("legacy.ts has 9")
	expect(preflightResult.stderr).not.toContain("ignored.tsx")

	// fix every changed file in place while keeping the original violation
	for (const changedFile of ["branch.ts", "staged.ts", "unstaged.ts", "new file.ts"]) {
		expect(preflightResult.stderr).toContain(`${changedFile} has 9 consecutive uncommented lines`)
		writeFixture(changedFile, commentedStatements)
	}
	expect(runCommand(editCheckCommand).exitCode).toBe(0)
})

test("check unchanged TypeScript and untracked declarations in full mode", () => {
	// preserve the distinction between edit and full selection
	writeFixture("existing.ts", uncommentedStatements)
	createFixtureCommit(["existing.ts"])
	expect(runCommand(editCheckCommand).exitCode).toBe(0)
	writeFixture("new file.d.ts", uncommentedStatements)
	writeFixture("view.tsx", uncommentedStatements)

	// report both violations and keep the JSX exemption
	const fullEditCheckResult = runCommand([...editCheckCommand, "--all"])
	expect(fullEditCheckResult.exitCode).toBe(2)
	expect(fullEditCheckResult.stderr).toContain("existing.ts has 9")
	expect(fullEditCheckResult.stderr).toContain("new file.d.ts has 9")
	expect(fullEditCheckResult.stderr).not.toContain("view.tsx")
})

test("check every existing file in CI independently of changes to documentation", () => {
	// leave one violation in a tracked fixture and delete another file
	writeFixture("legacy.ts", uncommentedStatements)
	writeFixture("deleted.ts", uncommentedStatements)
	writeFixture(".gitignore", "ignored.ts\n")
	const comparisonBase = createFixtureCommit(["legacy.ts", "deleted.ts", ".gitignore"])
	rmSync(join(fixtureRoot, "deleted.ts"))
	writeFixture("ignored.ts", uncommentedStatements)
	writeFixture("guide.md", "Documentation")

	// exclude deleted and ignored paths while reporting the untouched violation
	expect(runCommand(editCheckCommand, { base: comparisonBase }).exitCode).toBe(0)
	const preflightResult = runCommand(["bash", "scripts/preflight.sh"], { base: comparisonBase })
	expect(preflightResult.exitCode).toBe(2)
	expect(preflightResult.stderr).toContain("legacy.ts has 9")
	expect(preflightResult.stderr).not.toContain("deleted.ts")
	expect(preflightResult.stderr).not.toContain("ignored.ts")
})

test("reject linked inputs before reading their contents", () => {
	// keep the link target outside the fixture
	writeFixture("main.ts", commentedStatements)
	createFixtureCommit(["main.ts"])
	symlinkSync(resolve("scripts/check-comment-groups.ts"), join(fixtureRoot, "linked.ts"))

	// require both entry points to report the unsafe path
	for (const editCheckArguments of [editCheckCommand, [...editCheckCommand, "--all"]]) {
		const editCheckResult = runCommand(editCheckArguments)
		expect(editCheckResult.exitCode).toBe(2)
		expect(editCheckResult.stderr).toContain("linked.ts: Error: expected a regular file inside the checkout")
	}
})

test("compare with the remote branch point when local main is behind", () => {
	// keep the older local main while the remote acquires an unrelated violation
	writeFixture("unchanged.ts", commentedStatements)
	const localMainSha = createFixtureCommit(["unchanged.ts"])
	git("switch", "-q", "-c", "work")
	writeFixture("remote.ts", uncommentedStatements)
	const remoteMainSha = createFixtureCommit(["remote.ts"], localMainSha)
	git("update-ref", "refs/remotes/origin/main", remoteMainSha)

	// select only the changed branch file, including a newline in its name
	writeFixture("branch\nchange.ts", uncommentedStatements)
	const editCheckResult = runCommand(editCheckCommand)
	expect(editCheckResult.exitCode).toBe(2)
	expect(editCheckResult.stderr).toContain("branch\nchange.ts has 9")
	expect(editCheckResult.stderr).not.toContain("remote.ts")
})

test("use the supplied CI base across multiple commits on main and fail on missing history", () => {
	// model a push with the violation in its first revision
	writeFixture("legacy.ts", uncommentedStatements)
	const pushBaseSha = createFixtureCommit(["legacy.ts"])
	writeFixture("earlier.ts", uncommentedStatements)
	const firstPushedSha = createFixtureCommit(["earlier.ts"], pushBaseSha)
	writeFixture("later.ts", commentedStatements)
	createFixtureCommit(["later.ts"], firstPushedSha)

	// verify the range starts at the provided base even when HEAD is main
	const editCheckResult = runCommand(editCheckCommand, { base: pushBaseSha })
	expect(editCheckResult.exitCode).toBe(2)
	expect(editCheckResult.stderr).toContain("earlier.ts has 9")
	expect(editCheckResult.stderr).not.toContain("legacy.ts")
	expect(runCommand(editCheckCommand, { base: firstPushedSha }).exitCode).toBe(0)
	expect(runCommand(editCheckCommand, { base: "unavailable" }).exitCode).toBe(2)
})

function writeFixture(fixturePath: string, fixtureContents: string): void {
	writeFileSync(join(fixtureRoot, fixturePath), fixtureContents)
}

function createFixtureCommit(fixtureFiles: string[], parentSha?: string): string {
	// build synthetic history only in the temporary repository
	git("add", "--", ...fixtureFiles)
	const commitSha = git("commit-tree", git("write-tree"), "-m", "fixture", ...(parentSha ? ["-p", parentSha] : []))
	git("update-ref", "HEAD", commitSha)
	return commitSha
}

function git(...gitArguments: string[]): string {
	// distinguish a Git setup failure from a rejected edit
	const gitResult = runCommand([
		"git",
		"-c",
		"user.name=Fixture",
		"-c",
		"user.email=test@example.invalid",
		...gitArguments,
	])
	expect(gitResult.exitCode, gitResult.stderr).toBe(0)
	return gitResult.stdout.trim()
}

function runCommand(
	commandArguments: string[],
	{ cwd: workingDirectory = fixtureRoot, base: comparisonBase = "", stdin: hookInput = "" } = {},
): CommandResult {
	// keep the caller's Git variables and CI comparison base out of the fixture
	const commandResult = Bun.spawnSync(commandArguments, {
		cwd: workingDirectory,
		env: { PATH: process.env.PATH, HOME: fixtureRoot, EDIT_CHECKS_BASE: comparisonBase },
		stdin: Buffer.from(hookInput),
	})
	return {
		exitCode: commandResult.exitCode,
		stdout: commandResult.stdout.toString(),
		stderr: commandResult.stderr.toString(),
	}
}
