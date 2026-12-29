import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// keep all owner data outside checkouts and reject links through any private parent
export function privatePath(name: string): string {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
		throw Error("Invalid private filename")
	}
	let folder = realpathSync(homedir())
	for (const part of [".carlnotes", "eval-audit"]) {
		// ensure only the owner can read each new directory
		folder = join(folder, part)
		if (!existsSync(folder)) {
			mkdirSync(folder, { mode: 0o700 })
		}
		if (realpathSync(folder) !== folder || !lstatSync(folder).isDirectory()) {
			throw Error("Unsafe private directory")
		}
	}
	// Check the destination itself. A push hook exports the caller's repository to every Git child.
	const repositoryCheck = Bun.spawnSync(["git", "rev-parse", "--git-dir"], {
		cwd: folder,
		env: { PATH: Bun.env.PATH, LC_ALL: "C", GIT_DISCOVERY_ACROSS_FILESYSTEM: "1" },
		stdout: "ignore",
		stderr: "pipe",
	})
	// Accept only Git's explicit result for a directory outside any repository.
	if (
		repositoryCheck.exitCode !== 128 ||
		!repositoryCheck.stderr.toString().startsWith("fatal: not a git repository")
	) {
		throw Error("Private data must be outside Git")
	}
	// reject reused files with another name or broader access
	if ((lstatSync(folder).mode & 0o077) !== 0) {
		chmodSync(folder, 0o700)
	}
	// reject links to other private files
	const path = join(folder, name)
	const stat = lstatSync(path, { throwIfNoEntry: false })
	if (stat && (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0)) {
		throw Error("Unsafe private file")
	}
	return path
}

export function requireDisposableDatabase(database = Bun.env.DATABASE_URL, proxy = Bun.env.DATABASE_WS_PROXY): void {
	// require the same isolated service pair as db:prepare:smoke
	const target = new URL(database ?? "file:///missing")
	// accept only the fixed smoke database name
	if (
		!["postgres:", "postgresql:"].includes(target.protocol) ||
		target.hostname !== "postgres" ||
		target.pathname !== "/carlnotes_smoke" ||
		target.search ||
		// reject nonlocal WebSocket routes
		!/^127\.0\.0\.1:\d+\/v1$/.test(proxy ?? "")
	) {
		throw Error("Not run — the temporary test database carlnotes_smoke is unavailable")
	}
}
