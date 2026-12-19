// the inspection settings tests: the default model, how many long steps one replica runs at once and the source
// reader's path
import { afterEach, expect, test } from "bun:test"
import { defaultInspectionModel, inspectionConcurrency, sourceReaderPath } from "./inspectionSettings"
import { saveEnvSettings } from "./savedEnvSettings"

// the settings, put back after each test
const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL", "INSPECTION_CONCURRENCY", "SOURCE_READER_PATH"])
afterEach(restoreEnvSettings)

test("the default model is Claude Fable 5.2 unless DEFAULT_INSPECTION_MODEL names another", () => {
	// unset and empty read as the code's default
	delete Bun.env.DEFAULT_INSPECTION_MODEL
	expect(defaultInspectionModel()).toBe("anthropicPremium")
	Bun.env.DEFAULT_INSPECTION_MODEL = ""
	expect(defaultInspectionModel()).toBe("anthropicPremium")

	// a development environment names Claude Opus 5.5
	Bun.env.DEFAULT_INSPECTION_MODEL = "anthropicStandard"
	expect(defaultInspectionModel()).toBe("anthropicStandard")
})

// a misspelled name must fail loudly instead of running the code's default
test("a name that is not an inspection model throws an error", () => {
	for (const settingValue of ["claude-opus-5-5", "AnthropicStandard", "opus"]) {
		Bun.env.DEFAULT_INSPECTION_MODEL = settingValue
		expect(() => defaultInspectionModel()).toThrow("DEFAULT_INSPECTION_MODEL")
	}
})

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

test("the source reader's path is the setting, or the built binary if it is unset or empty", () => {
	delete Bun.env.SOURCE_READER_PATH
	expect(sourceReaderPath()).toBeUndefined()
	Bun.env.SOURCE_READER_PATH = ""
	expect(sourceReaderPath()).toBeUndefined()
	Bun.env.SOURCE_READER_PATH = "/opt/source-reader"
	expect(sourceReaderPath()).toBe("/opt/source-reader")
})
