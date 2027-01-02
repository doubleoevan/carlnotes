// the inspection Worker tests. the start checks the source reader's binary before the replica polls
import { afterEach, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { createInspectionWorkers } from "./inspectionWorkers"

// restore the path setting after each test
const restoreEnvSettings = saveEnvSettings(["SOURCE_READER_PATH"])
afterEach(restoreEnvSettings)

test("the Workers start with the built source reader", () => {
	delete Bun.env.SOURCE_READER_PATH
	const workers = createInspectionWorkers((workerOptions) => workerOptions)
	expect(workers).toHaveLength(3)
	const large = workers.find((worker) => worker.taskQueue === "inspection-large-previews")
	expect(large?.maxConcurrentActivityTaskExecutions).toBe(1)
	expect(Object.keys(large?.activities ?? {})).toEqual(["previewInspectionReadActivity"])
})

test("a missing source reader stops the start and names its path", () => {
	Bun.env.SOURCE_READER_PATH = "/missing/source-reader"
	expect(() => createInspectionWorkers((workerOptions) => workerOptions)).toThrow("/missing/source-reader")
})

test("a source reader with another rules version stops the start and names both versions", () => {
	// a source reader binary from an earlier build
	const binaryFolder = mkdtempSync(join(tmpdir(), "source-reader-"))
	const binaryPath = join(binaryFolder, "source-reader")
	writeFileSync(binaryPath, "#!/bin/sh\necho 'source-reader 0.1.0 rules 0'\n")
	chmodSync(binaryPath, 0o755)

	// the start refuses the earlier source reader
	try {
		Bun.env.SOURCE_READER_PATH = binaryPath
		expect(() => createInspectionWorkers((workerOptions) => workerOptions)).toThrow(
			/"source-reader 0.1.0 rules 0", not \d/,
		)
	} finally {
		rmSync(binaryFolder, { recursive: true })
	}
})
