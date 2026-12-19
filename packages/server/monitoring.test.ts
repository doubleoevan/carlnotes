// monitoring tests for the zero-reporting default, the release tag, the error-loop warning, the slot a report takes
// before it is sent, the warnings, a report by an error's name alone, and the fatal exit
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as Sentry from "@sentry/bun"
import {
	clearReportHistory,
	exitOnFatalError,
	reportError,
	reportErrorName,
	reportThresholdCrossing,
	reportWarning,
	shutdownMonitoring,
	startMonitoring,
	toLoggableError,
	toSentryRelease,
	warnCheckpointFailure,
} from "./monitoring"
import { limitReportsBySlot } from "./monitoringReportLimits"
import { saveEnvSettings } from "./savedEnvSettings"

// each test starts as a process that takes no slot and has reported nothing
afterEach(() => {
	limitReportsBySlot(null)
	clearReportHistory()
	mock.restore()
})

// a fatal error is logged, reported once under its stage, and exits with code 1 after the report flushes
test("exitOnFatalError reports the error once and exits 1", async () => {
	// stub the report, the flush, the log, and the exit, so the test process keeps running
	const captureExceptionSpy = spyOn(Sentry, "captureException").mockImplementation(() => "")
	const flushSpy = spyOn(Sentry, "flush").mockResolvedValue(true)
	const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {})
	const exitSpy = spyOn(process, "exit").mockImplementation((() => {}) as typeof process.exit)

	try {
		// exit on a connection failure, as the worker does if Temporal refuses the connection
		const connectionError = new Error("temporal connection refused, for the fatal exit test")
		await exitOnFatalError({ error: connectionError, stage: "startup", message: "temporal worker failed" })

		// log only the fixed message and send the exception through the filtered transport
		expect(consoleErrorSpy.mock.calls).toEqual([["temporal worker failed"]])
		expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain(connectionError.message)

		// flush the report before exiting with status one
		expect(captureExceptionSpy).toHaveBeenCalledTimes(1)
		expect(captureExceptionSpy.mock.calls[0]?.[1]).toMatchObject({ tags: { stage: "startup" } })
		expect(flushSpy).toHaveBeenCalledTimes(1)
		expect(exitSpy).toHaveBeenCalledWith(1)
	} finally {
		// restore the real report, flush, log, and exit
		captureExceptionSpy.mockRestore()
		flushSpy.mockRestore()
		consoleErrorSpy.mockRestore()
		exitSpy.mockRestore()
	}
})

// without a sentry dsn set, nothing starts
test("monitoring is a no-op without its key", () => {
	// clear the sentry dsn so the run is deterministic regardless of the calling shell's environment
	const restoreEnvSettings = saveEnvSettings(["SENTRY_DSN"])
	delete Bun.env.SENTRY_DSN

	try {
		// the call does not throw an error and has no client to send through
		expect(() => startMonitoring()).not.toThrow()
	} finally {
		restoreEnvSettings()
	}
})

// ten reports an hour stay under an error rate alert, so the tenth also warns through the alert on threshold warnings
test("the tenth report of one stage's error in an hour sends one error-loop warning that names the stage", () => {
	const captureMessageSpy = spyOn(Sentry, "captureMessage").mockImplementation(() => "")
	const captureExceptionSpy = spyOn(Sentry, "captureException").mockImplementation(() => "")

	// nine reports of one error warn nobody, and the tenth sends the warning
	for (let report = 0; report < 9; report++) {
		reportError(new Error("the speech model timed out"), "podcast-episode")
	}
	expect(captureMessageSpy).not.toHaveBeenCalled()
	reportError(new Error("the speech model timed out"), "podcast-episode")
	expect(captureMessageSpy.mock.calls).toEqual([
		[
			"one stage's error repeated to the hourly report limit",
			{
				level: "warning",
				fingerprint: ["performance", "error-loop"],
				tags: { alert: "performance", condition: "error-loop", stage: "podcast-episode" },
				extra: { sentReportCount: 10 },
			},
		],
	])

	// the hour's later repeats send no report and no second warning, and neither does another error of the stage
	for (let report = 0; report < 30; report++) {
		reportError(new Error("the speech model timed out"), "podcast-episode")
		reportError(new Error("the script was rejected"), "podcast-episode")
	}
	expect(captureExceptionSpy).toHaveBeenCalledTimes(20)
	expect(captureMessageSpy).toHaveBeenCalledTimes(1)

	// another stage's looping error has a warning of its own
	for (let report = 0; report < 10; report++) {
		reportError(new Error("the page could not be read"), "fetch")
	}
	expect(captureMessageSpy).toHaveBeenCalledTimes(2)
	expect(captureMessageSpy.mock.calls[1]?.[1]).toMatchObject({ tags: { stage: "fetch" } })
})

// the release is SENTRY_RELEASE if set, then the commit SHA Northflank deployed, then none
test("toSentryRelease reads SENTRY_RELEASE, then Northflank's deployed commit SHA", () => {
	expect(toSentryRelease({ SENTRY_RELEASE: "a-release", NF_DEPLOYMENT_SHA: "abc123" })).toBe("a-release")
	expect(toSentryRelease({ NF_DEPLOYMENT_SHA: "abc123" })).toBe("abc123")
	expect(toSentryRelease({ SENTRY_RELEASE: "", NF_DEPLOYMENT_SHA: "" })).toBeUndefined()
	expect(toSentryRelease({})).toBeUndefined()
})

// a process that is new on every run asks a store that outlives it before each report
test("a report that takes its slot is sent, one whose slot is held is not, and one whose slot cannot be asked for is sent", async () => {
	// a slot per report key: taken, held, and a store that fails
	const captureMessageSpy = spyOn(Sentry, "captureMessage").mockImplementation(() => "")
	const captureExceptionSpy = spyOn(Sentry, "captureException").mockImplementation(() => "")
	spyOn(Sentry, "flush").mockResolvedValue(true)
	const askedReportKeys: string[] = []
	limitReportsBySlot(async (reportKey) => {
		// the store fails for one key, and another report holds the slot of the keys that say so
		askedReportKeys.push(reportKey)
		if (reportKey.includes("unreadable")) {
			throw new Error("the slot store is down")
		}
		return !reportKey.includes("held")
	})

	// three warnings and two errors, then the shutdown that waits for their slots
	for (const condition of ["slot-taken", "slot-held", "slot-unreadable"]) {
		reportThresholdCrossing({ condition, message: `the ${condition} warning`, values: {} })
	}
	reportError(new Error("a taken error, for the slot test"), "worker")
	reportError(new Error("a held error, for the slot test"), "worker")
	expect(captureMessageSpy).not.toHaveBeenCalled()
	await shutdownMonitoring()

	// each report asked under its own key, and only the held ones were dropped
	expect(askedReportKeys).toEqual([
		"condition:slot-taken",
		"condition:slot-held",
		"condition:slot-unreadable",
		"error:worker:a taken error, for the slot test",
		"error:worker:a held error, for the slot test",
	])
	expect(captureMessageSpy.mock.calls.map(([message]) => message)).toEqual([
		"the slot-taken warning",
		"the slot-unreadable warning",
	])
	expect(captureExceptionSpy.mock.calls.map(([error]) => (error as Error).message)).toEqual([
		"a taken error, for the slot test",
	])
})

// a short-lived process exits right after its shutdown, so a report still asking for its slot has to finish first
test("a shutdown sends a report that is still waiting on its slot before it flushes", async () => {
	// a slot that is given only once the test releases it
	const sentOrder: string[] = []
	spyOn(Sentry, "captureMessage").mockImplementation(() => `${sentOrder.push("warning")}`)
	spyOn(Sentry, "flush").mockImplementation(async () => sentOrder.push("flush") > 0)
	const slotGate = Promise.withResolvers<boolean>()
	limitReportsBySlot(() => slotGate.promise)

	// the warning waits, the shutdown waits on it, and the flush follows the send
	reportThresholdCrossing({ condition: "slot-waiting", message: "a waiting warning", values: {} })
	const shutdown = shutdownMonitoring()
	expect(sentOrder).toEqual([])
	slotGate.resolve(true)
	await shutdown
	expect(sentOrder).toEqual(["warning", "flush"])
})

// a long-running process keeps its own hourly counts and asks no store
test("a process that takes no slot sends its report at once", () => {
	const captureMessageSpy = spyOn(Sentry, "captureMessage").mockImplementation(() => "")
	reportThresholdCrossing({ condition: "no-slot", message: "a warning with no slot", values: {} })
	expect(captureMessageSpy).toHaveBeenCalledTimes(1)
})

// a warning is logged with its fields and sent as a warning, and the fields name ids and steps, never a path
test("the checkpoint warning and a warning with fields are logged and reach Sentry as warnings", () => {
	const captureMessageSpy = spyOn(Sentry, "captureMessage").mockImplementation(() => "")
	const consoleWarnSpy = spyOn(console, "warn").mockImplementation(() => {})
	spyOn(Sentry, "isInitialized").mockReturnValue(true)
	const unreadableEvidenceWarningFields = { topicId: "topic-1", failedStep: "decode" }

	// the checkpoint warning has no fields
	warnCheckpointFailure()
	reportWarning("Inspection read evidence unreadable", unreadableEvidenceWarningFields)
	expect(consoleWarnSpy.mock.calls).toEqual([
		["Inspection checkpoint save failed"],
		["Inspection read evidence unreadable", unreadableEvidenceWarningFields],
	])
	expect(captureMessageSpy.mock.calls).toEqual([
		["Inspection checkpoint save failed", { level: "warning", extra: undefined }],
		["Inspection read evidence unreadable", { level: "warning", extra: unreadableEvidenceWarningFields }],
	])
})

test("a loggable error keeps its name, message, and status, and never the request it sent", () => {
	// a model call's error with the chat text in its request body
	const modelCallError = Object.assign(new Error("Bad Gateway"), {
		name: "AI_APICallError",
		statusCode: 502,
		requestBodyValues: { messages: [{ content: "my private question" }] },
	})
	expect(toLoggableError(modelCallError)).toBe("AI_APICallError: Bad Gateway (502)")
	expect(toLoggableError(new TypeError("fetch failed"))).toBe("TypeError: fetch failed")
	expect(toLoggableError("timed out")).toBe("timed out")
})

test("an error reported by its name sends its name and its stage, and never its message", () => {
	// a parse error that quotes a line of a repository's code
	const captureExceptionSpy = spyOn(Sentry, "captureException").mockImplementation(() => "")
	const parseError = new SyntaxError('JSON Parse error: Unexpected identifier "listOrders"')
	reportErrorName(parseError, "inspection", { read: "finalMessage" })

	// the report holds the error's name, the stage, and the extra fields
	const [reportedError, captureContext] = captureExceptionSpy.mock.calls[0] ?? []
	expect((reportedError as Error).message).toBe("SyntaxError in the inspection stage")
	expect(captureContext).toMatchObject({ tags: { stage: "inspection" }, extra: { read: "finalMessage" } })
})
