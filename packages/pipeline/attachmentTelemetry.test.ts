import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toChatCompletionResponse } from "@carlnotes/models/chatCompletionTestFixtures"
import { cheapModel } from "@carlnotes/models/models"
import * as analytics from "@carlnotes/server/analytics"
import * as monitoring from "@carlnotes/server/monitoring"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { generateText, registerTelemetry } from "ai"
import { generateAttachmentContext } from "./attach"
import { writeSuggestedReply } from "./chat/suggestedReply"
import { generateSearchQueries } from "./ingest/search"

// restore the global fetch and model settings after each proxy test
const originalGlobalFetch = globalThis.fetch
const restoreModelTelemetrySettings = saveEnvSettings([
	"LITELLM_BASE_URL",
	"LITELLM_MASTER_KEY",
	"LANGFUSE_PUBLIC_KEY",
	"LANGFUSE_SECRET_KEY",
])

// count only traces started during the test
let aiSdkTraceStartCount: number | null = null
registerTelemetry({
	onStart: () => {
		if (aiSdkTraceStartCount !== null) {
			aiSdkTraceStartCount++
		}
	},
})
afterEach(() => {
	aiSdkTraceStartCount = null
	globalThis.fetch = originalGlobalFetch
	restoreModelTelemetrySettings()
	mock.restore()
})

test("a protected request and an echoed rejection leave no model trace or diagnostic text", async () => {
	// send a control through the same SDK so an unregistered observer fails the test
	const attachmentTextMarker = crypto.randomUUID()
	const capturedDiagnostics: string[] = []
	const captureDiagnostic = (...diagnosticArguments: unknown[]): void => {
		capturedDiagnostics.push(Bun.inspect(diagnosticArguments))
	}
	// watch both SDK diagnostics and the application sinks
	spyOn(console, "error").mockImplementation(captureDiagnostic)
	spyOn(console, "warn").mockImplementation(captureDiagnostic)
	spyOn(monitoring, "reportError").mockImplementation(captureDiagnostic)
	spyOn(analytics, "trackEvent").mockImplementation(captureDiagnostic)
	// the local proxy stub needs no external trace exporter
	Bun.env.LITELLM_BASE_URL = "http://proxy.test"
	Bun.env.LITELLM_MASTER_KEY = "fixture"
	delete Bun.env.LANGFUSE_PUBLIC_KEY
	delete Bun.env.LANGFUSE_SECRET_KEY
	let shouldRejectModelRequest = false
	let protectedModelRequestCount = 0
	// echo the private input in both success and error responses
	globalThis.fetch = (async (_input: RequestInfo | URL, requestOptions?: RequestInit) => {
		if (String(requestOptions?.body).includes(attachmentTextMarker)) {
			protectedModelRequestCount++
		}
		return shouldRejectModelRequest
			? Response.json(
					{ error: { message: attachmentTextMarker, type: "invalid_request_error", code: "rejected" } },
					{ status: 400 },
				)
			: toChatCompletionResponse(attachmentTextMarker)
	}) as typeof fetch
	// prove the telemetry observer receives an ordinary call
	aiSdkTraceStartCount = 0
	await generateText({ model: cheapModel("fixture"), prompt: "control", telemetry: { isEnabled: true } })
	expect(aiSdkTraceStartCount).toBe(1)

	// verify the authorized text and a private failure through the real proxy adapter
	expect((await generateAttachmentContext(attachmentTextMarker, "fixture")) === attachmentTextMarker).toBe(true)
	shouldRejectModelRequest = true
	const attachmentContextError = await generateAttachmentContext(attachmentTextMarker, "fixture").catch(
		(error) => error,
	)
	expect(attachmentContextError).toBeInstanceOf(Error)
	expect(Bun.inspect(attachmentContextError).includes(attachmentTextMarker)).toBe(false)
	// a failed Scan search must not propagate the extract into the Source result
	const searchQueryError = await generateSearchQueries({
		topicContext: attachmentTextMarker,
		topicName: "Files",
		litellmApiKey: "fixture",
	}).catch((error) => error)
	expect(searchQueryError).toBeInstanceOf(Error)
	expect(Bun.inspect(searchQueryError).includes(attachmentTextMarker)).toBe(false)

	// a failed suggestion also exercises the diagnostic path
	await writeSuggestedReply({
		chatTurns: [{ question: attachmentTextMarker, answer: attachmentTextMarker }],
		litellmApiKey: "fixture",
	})
	expect(protectedModelRequestCount).toBeGreaterThanOrEqual(4)
	expect(aiSdkTraceStartCount).toBe(1)
	expect(capturedDiagnostics.length).toBeGreaterThan(0)
	expect(capturedDiagnostics.join("").includes(attachmentTextMarker)).toBe(false)
})
