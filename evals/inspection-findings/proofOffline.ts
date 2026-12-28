import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { proofFixtures, proofTestSource } from "./proofFixtures"

// Execute only the three authored fixture programs in isolated temporary folders.
for (const fixture of proofFixtures) {
	const cwd = mkdtempSync(join(tmpdir(), "proof-"))
	try {
		const test = proofTestSource(fixture, "Only editors may edit", "all")
		writeFileSync(join(cwd, fixture.testPath), test)
		const isGo = fixture.filePath.endsWith(".go")
		// Keep the Docker fallback offline and restrict its input to this temporary folder.
		const command = isGo
			? Bun.which("go")
				? ["go", "test", "access.go", "access_test.go"]
				: [
						"docker",
						"run",
						"--rm",
						"--network=none",
						"-v",
						`${cwd}:/test:ro`,
						"-w",
						"/test",
						"golang:1.24-alpine",
						"go",
						"test",
						"access.go",
						"access_test.go",
					]
			: fixture.filePath.endsWith(".py")
				? ["python3", "-m", "unittest"]
				: ["bun", "test"]
		for (const variant of ["weak", "fixed", "denied"] as const) {
			writeFileSync(join(cwd, fixture.filePath), fixture.source.replace("VALUE", fixture[variant]))
			const result = Bun.spawnSync(command, {
				cwd,
				env: { PATH: Bun.env.PATH, HOME: Bun.env.HOME, REDIS_URL: "redis://127.0.0.1:1", GOPROXY: "off" },
			})
			const output = result.stdout.toString() + result.stderr.toString()
			// Require an assertion failure, never a missing runtime or compilation error.
			const expected =
				variant === "fixed"
					? result.exitCode === 0
					: result.exitCode === 1 && /AssertionError|expect\(received\)|--- FAIL: FuzzEditRoles/.test(output)
			// Fail the suite if any of the three controls disagrees.
			console.log(fixture.filePath, variant, expected, result.exitCode)
			if (!expected) {
				console.log(output.slice(-500))
				process.exitCode = 1
			}
		}
	} finally {
		// Clean only this runner’s generated test directory, including Python caches.
		rmSync(cwd, { recursive: true, force: true })
	}
}
