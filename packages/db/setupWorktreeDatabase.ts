import { realpathSync } from "node:fs"
import { basename } from "node:path"
import { parseArgs } from "node:util"
import { drizzle } from "drizzle-orm/neon-serverless"
import {
	archiveBranch,
	databaseIdentity,
	developmentBranch,
	developmentDatabase,
	worktreeConfig,
} from "./databaseTarget"

const project = "winter-band-74899313"
const neonProject = ["--project-id", project, "--output", "json"]
const dopplerProject = ["--project", "carlnotes"]
type Branch = { id: string; name: string; parent_id: string }

// Keep archive selection independent of the optional worktree path.
const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: { "attach-archive": { type: "boolean", default: false } },
	allowPositionals: true,
})
if (positionals.length > 1) {
	throw Error("Expected at most one worktree path")
}

// Restrict configuration to an existing worktree of this repository.
const worktrees = command(["git", "worktree", "list", "--porcelain", "-z"]).split("\0")
const directory = realpathSync(positionals[0] ?? process.cwd())
if (!worktrees.includes(`worktree ${directory}`)) {
	throw Error("Unknown Git worktree")
}
if (command(["git", "-C", directory, "branch", "--show-current"]) === "main") {
	throw Error("Use a feature worktree")
}

// Attach archived work only by matching the worktree and its existing branch.
const shouldAttachArchivedBranch = values["attach-archive"]
const parent = shouldAttachArchivedBranch ? archiveBranch : developmentBranch
const databaseName = shouldAttachArchivedBranch ? "neondb" : developmentDatabase
const name = shouldAttachArchivedBranch
	? `dev-${basename(directory)}`
	: worktreeConfig(directory, parent).replaceAll("_", "-")
const branch = await ensureBranch(name, parent, shouldAttachArchivedBranch)
const config = worktreeConfig(directory, branch.id)

// Verify the selected database before passing credentials over a pipe.
const connection = command([
	"neon",
	"connection-string",
	branch.id,
	"--project-id",
	project,
	"--database-name",
	databaseName,
	"--role-name",
	"neondb_owner",
	"--pooled",
])
await confirmBranch(connection, branch.id)
const options = [...dopplerProject, "--config", config]
if (!hasWorktreeConfig(config)) {
	command(["doppler", "configs", "create", config, "--environment", "dev", ...dopplerProject])
}

// Scope the inherited dev environment outside the checkout. Never print its values.
command(["doppler", "secrets", "set", "DATABASE_URL", ...options, "--silent"], connection)
command(["doppler", "configure", "set", "project=carlnotes", `config=${config}`, "--scope", directory, "--silent"])
if (command(["doppler", "configure", "get", "config", "--plain", "--scope", directory]) !== config) {
	throw Error("Unexpected Doppler scope")
}
const selected = command(["doppler", "secrets", "get", "DATABASE_URL", "--plain", ...options])
await confirmBranch(selected, branch.id)
console.log("Configured", basename(directory), name, config)

// Search every page before creating a directory-specific config.
function hasWorktreeConfig(name: string): boolean {
	const pageSize = 100
	for (let page = 1; ; page++) {
		const configs = JSON.parse(
			command([
				"doppler",
				"configs",
				...dopplerProject,
				"--page",
				String(page),
				"--number",
				String(pageSize),
				"--json",
			]),
		) as { name: string }[]
		if (configs.some((config) => config.name === name)) {
			return true
		}
		// Stop after the last partial page.
		if (configs.length < pageSize) {
			return false
		}
	}
}

async function confirmBranch(connectionString: string, expected: string): Promise<void> {
	const client = drizzle({ connection: { connectionString } })
	try {
		// Verify the actual database behind the scoped config.
		const actual = await databaseIdentity(client)
		if (actual.branch !== expected || actual.name !== databaseName) {
			throw Error("Unexpected worktree endpoint")
		}
	} finally {
		await client.$client.end()
	}
}

async function ensureBranch(branchName: string, parentId: string, existingOnly: boolean): Promise<Branch> {
	const list = (): Branch[] => JSON.parse(command(["neon", "branches", "list", ...neonProject])) as Branch[]
	let found = list().find((row) => row.name === branchName)
	// Resume a partial setup without resetting or cloning a feature twice.
	if (!found && !existingOnly) {
		command(["neon", "branches", "create", "--name", branchName, "--parent", parentId, "--no-secrets", ...neonProject])
		found = list().find((row) => row.name === branchName)
	}
	// Verify the parent before fetching any credentials.
	if (!found || found.parent_id !== parentId || found.id === developmentBranch) {
		throw Error("Missing feature branch or unexpected parent")
	}
	return found
}

function command(cmd: string[], value?: string): string {
	const result = Bun.spawnSync(cmd, { stdin: value ? Buffer.from(value) : "ignore", stdout: "pipe", stderr: "pipe" })
	if (!result.success) {
		throw Error(`Failed to run ${cmd.slice(0, 2).join(" ")}`)
	}
	return result.stdout.toString().trim()
}
