// Pin the same pgvector server and Neon protocol proxy as the integration tests.
const postgres = "pgvector/pgvector@sha256:ac08538c6f8b9904c33c8224c5e5706dbe760aca29db1d096972b4052c22a75d"
const proxy = "ghcr.io/neondatabase/wsproxy@sha256:7f2e2149aa6a57ba382a140102fba44f5053f3e44389ccc18adcecf896054efb"

function docker(...args: string[]): string {
	const result = Bun.spawnSync(["docker", ...args], { stderr: "inherit" })
	if (!result.success) {
		throw Error(`Docker replay failed at ${args[0]}`)
	}
	return result.stdout.toString().trim()
}

/** Creates an isolated disposable network with no host database or mounted data. */
export async function withReplayDatabase(run: (proxyAddress: string) => Promise<void>): Promise<void> {
	const name = `carl-replay-${crypto.randomUUID()}`
	const containers: string[] = []
	let hasCompleted = false
	docker("network", "create", name)
	try {
		// Track only the containers owned by this replay.
		const start = (...args: string[]): number =>
			containers.push(docker("run", "--rm", "--detach", "--network", name, ...args))
		start(
			"--network-alias",
			"postgres",
			"-e",
			"POSTGRES_DB=carlnotes_fresh",
			"-e",
			"POSTGRES_PASSWORD=postgres",
			postgres,
		)
		start("-p", "127.0.0.1::80", "-e", "ALLOW_ADDR_REGEX=^postgres:5432$", proxy)
		// Wait for TCP rather than the temporary server used during initialization.
		for (let attempt = 0; attempt < 60; attempt++) {
			const ready = Bun.spawnSync([
				"docker",
				"exec",
				containers[0] as string,
				"pg_isready",
				"-h",
				"127.0.0.1",
				"-U",
				"postgres",
				"-d",
				"carlnotes_fresh",
			])
			if (ready.success) {
				// Accept only the randomly assigned loopback port.
				const port = docker("port", containers[1] as string, "80/tcp")
				if (!/^127\.0\.0\.1:\d+$/.test(port)) {
					throw Error("Unexpected proxy binding")
				}
				// Wait for the HTTP listener even when Postgres finished starting first.
				const proxyReady = await fetch(`http://${port}/v1`, {
					signal: AbortSignal.timeout(1000),
					redirect: "manual",
				}).catch(() => null)
				if (!proxyReady) {
					await Bun.sleep(1000)
					continue
				}
				// Start the child only after the proxy accepts a request.
				await proxyReady.body?.cancel()
				await run(`${port}/v1`)
				hasCompleted = true
				return
			}
			// Poll until the server can accept a connection.
			await Bun.sleep(1000)
		}
		throw Error("Isolated Postgres or its proxy did not start")
	} finally {
		closeReplayDatabase(name, containers, hasCompleted)
	}
}

// Attempt every cleanup and preserve the original error if replay failed.
function closeReplayDatabase(network: string, containers: string[], hasCompleted: boolean): void {
	const commands = containers.reverse().map((id) => ["stop", "-t", "2", id])
	commands.push(["network", "rm", network])
	let hasCleanupFailure = false
	// Continue through the network cleanup if a container has already exited.
	for (const args of commands) {
		const result = Bun.spawnSync(["docker", ...args])
		if (!result.success && !result.stderr.toString().includes("No such container")) {
			hasCleanupFailure = true
			console.error("Docker cleanup failed", args[0], network)
		}
	}
	// Keep a failed replay's original diagnostic.
	if (hasCleanupFailure && hasCompleted) {
		throw Error("Incomplete replay database cleanup")
	}
}
