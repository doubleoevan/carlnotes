// the inspection concurrency setting: how many of an Inspection's long steps one inspection replica runs at once
import { afterEach, expect, test } from "bun:test"
import { inspectionConcurrency } from "./inspectionSettings"
import { saveEnvSettings } from "./savedEnvSettings"

// the setting, put back after each test
const restoreEnvSettings = saveEnvSettings(["INSPECTION_CONCURRENCY"])
afterEach(restoreEnvSettings)

test("the inspection concurrency defaults to 2 and reads a whole number above zero", () => {
	// unset and empty read as the default
	delete Bun.env.INSPECTION_CONCURRENCY
	expect(inspectionConcurrency()).toBe(2)
	Bun.env.INSPECTION_CONCURRENCY = ""
	expect(inspectionConcurrency()).toBe(2)

	// a whole number above zero is used as it is
	Bun.env.INSPECTION_CONCURRENCY = "3"
	expect(inspectionConcurrency()).toBe(3)
})

// a replica with no slots or a size nobody chose must stop before it polls
test("zero, a fraction, and text throw an error", () => {
	for (const settingValue of ["0", "-1", "1.5", "two"]) {
		Bun.env.INSPECTION_CONCURRENCY = settingValue
		expect(() => inspectionConcurrency()).toThrow("INSPECTION_CONCURRENCY")
	}
})
