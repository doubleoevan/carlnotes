import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

// register the discovery paths used by each agent in a trusted checkout
const SHARED_SKILLS_FOLDER = ".agents/skills"
const CLAUDE_HOOK = { path: ".claude/settings.json", event: "PostToolUse", matcher: "Edit|Write|MultiEdit" }
const EDIT_CHECK_COMMAND = 'root=$(git rev-parse --show-toplevel) || exit 2; bash "$root/scripts/check-edits.sh"'
export const EVAL_SKILLS = ["eval-audit", "validate-evaluator", "write-judge-prompt", "write-code-eval"]
const SHORTCUTS = ["ship", "audit-structure"]

type Agent = {
	agentName: string
	agentFolder: string
	skillsFolder: string
	openSpecSkillsFolder?: string
	shouldRequireShortcuts?: boolean
	hook: { path: string; event: string; matcher: string }
}

// keep the agent-specific OpenSpec output separate from shared skill discovery
const AGENTS: Agent[] = [
	{
		agentName: "Claude Code",
		agentFolder: ".claude",
		skillsFolder: ".claude/skills",
		openSpecSkillsFolder: ".claude/skills",
		shouldRequireShortcuts: true,
		hook: CLAUDE_HOOK,
	},
	{
		agentName: "Codex",
		agentFolder: ".codex",
		skillsFolder: SHARED_SKILLS_FOLDER,
		hook: { path: ".codex/hooks.json", event: "PostToolUse", matcher: "apply_patch|Edit|Write" },
	},
	{
		agentName: "OpenCode",
		agentFolder: ".opencode",
		skillsFolder: SHARED_SKILLS_FOLDER,
		openSpecSkillsFolder: ".opencode/skills",
		shouldRequireShortcuts: true,
		hook: { path: ".opencode/plugin/guardrails.mjs", event: "tool.execute.after", matcher: "edit|write|apply_patch" },
	},
	{
		agentName: "Gemini CLI",
		agentFolder: ".gemini",
		skillsFolder: SHARED_SKILLS_FOLDER,
		hook: { path: ".gemini/settings.json", event: "AfterTool", matcher: "write_file|replace" },
	},
	{ agentName: "Cursor", agentFolder: ".cursor", skillsFolder: SHARED_SKILLS_FOLDER, hook: CLAUDE_HOOK },
	{ agentName: "Grok Build", agentFolder: ".grok", skillsFolder: ".grok/skills", hook: CLAUDE_HOOK },
]

/** Reports broken project instructions, hooks, skills and workflow shortcuts together. */
export async function checkAgentParity(checkoutRoot: string): Promise<string[]> {
	// check the rules and shared sources before testing each consumer
	const violations: string[] = []
	const agentGuideText = readText(join(checkoutRoot, "AGENTS.md"))
	if (!agentGuideText || Buffer.byteLength(agentGuideText) > 32 * 1024) {
		violations.push("AGENTS.md must contain the shared rules and fit the Codex 32 KiB instruction budget")
	}
	if (!readText(join(checkoutRoot, "CLAUDE.md")).startsWith("@AGENTS.md\n")) {
		violations.push("Claude Code: CLAUDE.md must import @AGENTS.md")
	}

	// require workflows even if all of their entry points were deleted together
	const openSpecFlagsBySkillName = readSkills(checkoutRoot, violations)
	// Keep ship's review available even if its source and every link disappear together.
	if (!openSpecFlagsBySkillName.has("ponytail-review")) {
		violations.push("Missing ship review skill: ponytail-review")
	}
	// catch even the loss of the canonical directory and all links together
	for (const skill of EVAL_SKILLS) {
		if (
			!openSpecFlagsBySkillName.has(skill) ||
			!existsSync(join(checkoutRoot, SHARED_SKILLS_FOLDER, skill, "agents/openai.yaml"))
		) {
			violations.push(`Missing eval skill or agent metadata: ${skill}`)
		}
	}
	// check shared workflow commands against the installed skills
	checkCommands({
		checkoutRoot,
		agentFolder: ".agents",
		agentName: "Shared",
		openSpecFlagsBySkillName,
		violations,
		shouldRequireShortcuts: true,
	})
	for (const agent of AGENTS) {
		// collect drift across all supported agents in one pass
		await checkHook(checkoutRoot, agent, violations)
		checkDiscovery({ checkoutRoot, agent, openSpecFlagsBySkillName, violations })
		checkCommands({ checkoutRoot, ...agent, openSpecFlagsBySkillName, violations })
	}
	return violations
}

// read only the metadata needed for skill discovery
function skillMetadata(path: string): {
	name?: string
	description?: string
	metadata?: { author?: string; generatedBy?: string }
} {
	const frontmatterText = readText(path).match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
	try {
		return frontmatterText ? (Bun.YAML.parse(frontmatterText) ?? {}) : {}
	} catch {
		return {}
	}
}

function readSkills(checkoutRoot: string, violations: string[]): Map<string, boolean> {
	// discover new skills without maintaining a second name list
	const openSpecFlagsBySkillName = new Map<string, boolean>()
	const sharedSkillsRoot = join(realpathSync(checkoutRoot), SHARED_SKILLS_FOLDER)
	if (realpathSync(sharedSkillsRoot) !== sharedSkillsRoot) {
		violations.push(`Shared: ${SHARED_SKILLS_FOLDER} must be a directory in this checkout`)
		return openSpecFlagsBySkillName
	}

	// require a local source even when all agents follow the same link
	for (const skillFolderEntry of readdirSync(sharedSkillsRoot, { withFileTypes: true })) {
		if (!skillFolderEntry.isDirectory() && !skillFolderEntry.isSymbolicLink()) {
			continue
		}

		const relativeSkillFilePath = join(SHARED_SKILLS_FOLDER, skillFolderEntry.name, "SKILL.md")
		const skillFilePath = join(sharedSkillsRoot, skillFolderEntry.name, "SKILL.md")
		if (!skillFolderEntry.isDirectory() || !lstatSync(skillFilePath, { throwIfNoEntry: false })?.isFile()) {
			violations.push(`Shared: ${relativeSkillFilePath} must be a regular file in its own directory in this checkout`)
			continue
		}

		// accept a generated variant only when the canonical skill identifies its generator
		const skillFrontmatter = skillMetadata(skillFilePath)
		if (skillFrontmatter.name !== skillFolderEntry.name || !skillFrontmatter.description) {
			violations.push(`Shared: ${relativeSkillFilePath} needs a matching skill name and description`)
		}
		openSpecFlagsBySkillName.set(
			skillFolderEntry.name,
			skillFolderEntry.name.startsWith("openspec-") &&
				skillFrontmatter.metadata?.author === "openspec" &&
				!!skillFrontmatter.metadata.generatedBy,
		)
	}
	return openSpecFlagsBySkillName
}

type ProjectInventory = {
	checkoutRoot: string
	openSpecFlagsBySkillName: Map<string, boolean>
	violations: string[]
}

function checkDiscovery({
	checkoutRoot,
	agent,
	openSpecFlagsBySkillName,
	violations,
}: ProjectInventory & { agent: Agent }): void {
	for (const [skillName, isGeneratedByOpenSpec] of openSpecFlagsBySkillName) {
		// select the agent's generated folder only for OpenSpec skills
		const skillSearchFolder =
			isGeneratedByOpenSpec && agent.openSpecSkillsFolder ? agent.openSpecSkillsFolder : agent.skillsFolder
		const relativeSkillFolder = join(skillSearchFolder, skillName)
		const agentSkillFolder = join(checkoutRoot, relativeSkillFolder)
		const sharedSkillFolder = join(checkoutRoot, SHARED_SKILLS_FOLDER, skillName)

		// report missing instructions before resolving the folder link
		if (!existsSync(join(agentSkillFolder, "SKILL.md"))) {
			violations.push(`${agent.agentName}: missing ${relativeSkillFolder}/SKILL.md`)
			continue
		}

		// require independent generated copies for tools with their own command syntax
		if (isGeneratedByOpenSpec && agent.openSpecSkillsFolder) {
			if (!isGeneratedSkill(agentSkillFolder, skillName)) {
				violations.push(`${agent.agentName}: regenerate ${relativeSkillFolder}/SKILL.md with OpenSpec`)
			}
		} else if (realpathSync(agentSkillFolder) !== realpathSync(sharedSkillFolder)) {
			violations.push(`${agent.agentName}: ${relativeSkillFolder} must resolve to ${SHARED_SKILLS_FOLDER}/${skillName}`)
		}
	}

	checkLocalSkills({ checkoutRoot, agent, openSpecFlagsBySkillName, violations })
}

function isGeneratedSkill(agentSkillFolder: string, skillName: string): boolean {
	// keep generated instructions local to the target agent
	const skillFilePath = join(agentSkillFolder, "SKILL.md")
	const skillFrontmatter = skillMetadata(skillFilePath)
	const hasOpenSpecMetadata =
		skillFrontmatter.metadata?.author === "openspec" && !!skillFrontmatter.metadata.generatedBy
	return (
		hasOpenSpecMetadata && skillFrontmatter.name === skillName && realpathSync(skillFilePath) === resolve(skillFilePath)
	)
}

function checkLocalSkills({
	checkoutRoot,
	agent,
	openSpecFlagsBySkillName,
	violations,
}: ProjectInventory & { agent: Agent }): void {
	// catch private copies that could take precedence over a shared skill
	const localSkillsFolder = join(agent.agentFolder, "skills")
	if (!existsSync(join(checkoutRoot, localSkillsFolder))) {
		return
	}
	// report unexpected names as well as copies of existing skills
	for (const localSkillName of readdirSync(join(checkoutRoot, localSkillsFolder))) {
		if (
			localSkillName.startsWith(".") ||
			(localSkillsFolder === agent.skillsFolder && openSpecFlagsBySkillName.has(localSkillName)) ||
			(openSpecFlagsBySkillName.get(localSkillName) && agent.openSpecSkillsFolder === localSkillsFolder)
		) {
			continue
		}
		// identify the private skill that could mask the shared one
		violations.push(
			`${agent.agentName}: remove the shadow skill ${localSkillsFolder}/${localSkillName} and use ${SHARED_SKILLS_FOLDER}/${localSkillName}`,
		)
	}
}

type CommandInventory = ProjectInventory & { agentFolder: string; agentName: string; shouldRequireShortcuts?: boolean }

function checkCommands({
	checkoutRoot,
	agentFolder,
	agentName,
	openSpecFlagsBySkillName,
	violations,
	shouldRequireShortcuts,
}: CommandInventory): void {
	// include nested commands and keep required shortcuts visible even when absent
	const relativeCommandsFolder = join(agentFolder, "commands")
	const commandRoot = join(checkoutRoot, relativeCommandsFolder)
	const commandEntryPaths = new Set(
		existsSync(commandRoot) ? readdirSync(commandRoot, { recursive: true, encoding: "utf8" }) : [],
	)
	if (shouldRequireShortcuts) {
		for (const workflowName of SHORTCUTS) {
			commandEntryPaths.add(`${workflowName}.md`)
		}
	}

	// inspect authored commands in every supported agent folder
	for (const relativeCommandPath of commandEntryPaths) {
		if (!/\.(md|toml)$/.test(relativeCommandPath)) {
			continue
		}

		// match generator command names to actual OpenSpec skills
		const commandFilePath = join(commandRoot, relativeCommandPath)
		const commandName = relativeCommandPath.replace(/\.(md|toml)$/, "")
		const workflowName = commandName.split("/").at(-1)
		if (isGeneratedCommand({ agentFolder, commandName, openSpecFlagsBySkillName, commandFilePath })) {
			continue
		}

		// enforce a single argument-preserving pointer for authored commands
		const skillPath = `${SHARED_SKILLS_FOLDER}/${workflowName}/SKILL.md`
		const expectedShortcutText = `Follow \`${skillPath}\` with the supplied arguments $ARGUMENTS`
		if (
			agentFolder !== ".agents" &&
			SHORTCUTS.includes(commandName) &&
			!linksToShortcut(checkoutRoot, commandFilePath, relativeCommandPath)
		) {
			violations.push(
				`${agentName}: ${relativeCommandsFolder}/${relativeCommandPath} must link to .agents/commands/${relativeCommandPath}`,
			)
		}

		// flag every command with missing or independent workflow instructions
		if (
			!workflowName ||
			!openSpecFlagsBySkillName.has(workflowName) ||
			readText(commandFilePath).trim() !== expectedShortcutText
		) {
			violations.push(
				`${agentName}: ${relativeCommandsFolder}/${relativeCommandPath} must delegate to ${skillPath} with $ARGUMENTS`,
			)
		}
	}
}

function linksToShortcut(checkoutRoot: string, commandFilePath: string, relativeCommandPath: string): boolean {
	// require the repository shortcut even if an independent copy still matches its text
	const sharedShortcutPath = join(realpathSync(checkoutRoot), ".agents/commands", relativeCommandPath)
	return existsSync(commandFilePath) && realpathSync(commandFilePath) === sharedShortcutPath
}

function isGeneratedCommand({
	agentFolder,
	commandName,
	openSpecFlagsBySkillName,
	commandFilePath,
}: {
	agentFolder: string
	commandName: string
	openSpecFlagsBySkillName: Map<string, boolean>
	commandFilePath: string
}): boolean {
	// allow only OpenSpec's real per-tool command paths
	const openSpecCommandPrefix = agentFolder === ".claude" ? "opsx/" : agentFolder === ".opencode" ? "opsx-" : null
	if (!openSpecCommandPrefix || !commandName.startsWith(openSpecCommandPrefix) || !commandFilePath.endsWith(".md")) {
		return false
	}

	// map the OpenSpec command to its generated skill name
	const operation = commandName.slice(openSpecCommandPrefix.length)
	const openSpecSkillSuffix =
		operation === "sync" ? "-specs" : ["onboard", "explore", "propose"].includes(operation) ? "" : "-change"

	// require both the companion skill and the agent's own command file
	return (
		!!openSpecFlagsBySkillName.get(`openspec-${operation}${openSpecSkillSuffix}`) &&
		lstatSync(commandFilePath).isFile() &&
		readText(commandFilePath).includes("openspec ")
	)
}

type HookEntry = { matcher: string; hooks: { type: string; command: string; async?: boolean; enabled?: boolean }[] }

function isEditHandler(handler: HookEntry["hooks"][number]): boolean {
	return (
		handler.type === "command" && handler.command === EDIT_CHECK_COMMAND && !handler.async && handler.enabled !== false
	)
}

async function checkHook(checkoutRoot: string, agent: Agent, violations: string[]): Promise<void> {
	// resolve the hook relative to the selected checkout
	const { hook, agentName } = agent
	const hookConfigurationPath = join(checkoutRoot, hook.path)
	try {
		// exercise the JavaScript adapter against a recording shell
		if (hook.event === "tool.execute.after") {
			await checkPlugin(hookConfigurationPath, hook)
			return
		}

		// verify the active event, tool matcher and executable command
		const agentSettings = JSON.parse(readText(hookConfigurationPath))
		const editHookEntries: HookEntry[] = agentSettings.hooks?.[hook.event] ?? []
		// require synchronous execution so errors reach the agent
		const hasMatchingEditHook = editHookEntries.some(
			(hookEntry) => hookEntry.matcher === hook.matcher && hookEntry.hooks.some(isEditHandler),
		)
		if (!hasMatchingEditHook || agentSettings.disableAllHooks || agentSettings.hooksConfig?.enabled === false) {
			throw new Error("missing synchronous edit hook")
		}

		// verify the context filename list used by Gemini
		const contextFiles = agentSettings.context?.fileName
		if (hook.event === "AfterTool" && ![contextFiles].flat().includes("AGENTS.md")) {
			violations.push(`${agentName}: ${hook.path} must load AGENTS.md`)
		}

		// keep the project ship workflow ahead of the built-in command
		if (agent.agentFolder === ".claude" && agentSettings.skillOverrides?.["ship-local"] !== "off") {
			violations.push(`${agentName}: ${hook.path} must disable ship-local`)
		}
	} catch {
		violations.push(
			`${agentName}: ${hook.path} must run scripts/check-edits.sh on ${hook.event} for ${hook.matcher} and surface failures`,
		)
	}
}

async function checkPlugin(file: string, hook: Agent["hook"]): Promise<void> {
	// load the adapter with a shell that cannot start a command
	const { GuardrailsPlugin } = await import(pathToFileURL(file).href)
	const fixtureDirectory = "fixture"
	const recordedShellCalls: string[] = []
	const shell = (parts: TemplateStringsArray): { cwd: (cwd: string) => { quiet: () => never } } => ({
		cwd: (cwd: string) => ({
			quiet: () => {
				// simulate a failing edit check and require the diagnostic to reach the caller
				recordedShellCalls.push(`${cwd}:${parts.join(" ")}`)
				throw new Error("fixture error")
			},
		}),
	})
	const plugin = await GuardrailsPlugin({ $: shell, directory: fixtureDirectory })

	// reject missing tool coverage, ignored failures and extra checks on reads
	for (const toolName of [...hook.matcher.split("|"), "read"]) {
		recordedShellCalls.length = 0
		let hasPropagatedCheckError = false
		try {
			await plugin[hook.event]({ tool: toolName })
		} catch (pluginError) {
			hasPropagatedCheckError = String(pluginError).includes("fixture error")
		}
		// require one invocation in the current worktree for each write
		const expectedShellCall =
			toolName === "read"
				? undefined
				: 'fixture:root=$(git rev-parse --show-toplevel) && bash "$root/scripts/check-edits.sh"'
		// check the number of invocations and the exact shell command
		if (
			recordedShellCalls.length !== Number(!!expectedShellCall) ||
			recordedShellCalls[0] !== expectedShellCall ||
			// require only editing tools to propagate the simulated failure
			hasPropagatedCheckError !== !!expectedShellCall
		) {
			throw new Error(toolName)
		}
	}
}

function readText(file: string): string {
	return existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : ""
}
