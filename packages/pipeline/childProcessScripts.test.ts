// tests for how each child process's script ends: a SIGTERM, which a container's runtime can send to every process,
// leaves it to reply to its parent, and it ends with its parent
import { afterEach, expect, test } from "bun:test"

// the child process of the test that runs, which the test ends if it fails before the child process does
let childProcess: Bun.Subprocess | undefined
afterEach(() => childProcess?.kill("SIGKILL"))

test.each([
	"attachExtractionChild.ts",
	"cardElementPngChild.ts",
	"inspections/incrementalCloneReaderChild.ts",
	"inspections/inspectionMapChild.ts",
	"inspections/inspectionSnapshotChild.ts",
	"inspections/qualityReaderChild.ts",
	"inspections/securityReaderChild.ts",
	"packageSkills/collectSkillEvidenceChild.ts",
])(
	"%s outlives a SIGTERM and ends with its parent",
	async (scriptPath) => {
		// a child process that is ready for its request
		const ready = Promise.withResolvers<void>()
		const startedProcess = Bun.spawn([process.execPath, `${import.meta.dir}/${scriptPath}`], {
			env: {},
			stdio: ["pipe", "ignore", "inherit"],
			serialization: "advanced",
			ipc: () => ready.resolve(),
		})
		childProcess = startedProcess
		await ready.promise

		// it runs on after the stop signal
		startedProcess.kill("SIGTERM")
		expect(await Promise.race([startedProcess.exited, Bun.sleep(200).then(() => "still running")])).toBe(
			"still running",
		)

		// it exits by itself once its parent is gone
		startedProcess.disconnect()
		expect(await startedProcess.exited).toBe(0)
	},
	30_000,
)
