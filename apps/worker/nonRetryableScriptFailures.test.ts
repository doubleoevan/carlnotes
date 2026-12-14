// script call failure tests: a provider 400 fails for good, and a rate limit or a provider's 5xx is thrown as it is
import { expect, test } from "bun:test"
import { APICallError } from "ai"
import { withNonRetryableScriptFailures } from "./nonRetryableScriptFailures"

// the proxy's call error with a status and its body
function toApiCallError(statusCode: number, responseBody: string): APICallError {
	return new APICallError({
		message: `status ${statusCode}`,
		url: "http://litellm.test/v1/chat/completions",
		requestBodyValues: {},
		statusCode,
		responseBody,
	})
}

// what a script call that throws the error throws once wrapped
function readScriptCallFailure(error: Error): Promise<unknown> {
	return withNonRetryableScriptFailures(() => Promise.reject(error)).catch((failure: unknown) => failure)
}

test("a provider's 400 for an invalid schema is non-retryable", async () => {
	const invalidSchemaError = toApiCallError(400, '{"error":{"message":"Invalid schema for response_format"}}')
	expect(await readScriptCallFailure(invalidSchemaError)).toMatchObject({
		nonRetryable: true,
		type: "InvalidModelRequest",
		message: "status 400",
	})
})

test("a rate limit and a provider's 5xx keep their retries", async () => {
	for (const transientError of [toApiCallError(429, "rate limited"), toApiCallError(503, "overloaded")]) {
		expect(await readScriptCallFailure(transientError)).toBe(transientError)
	}
})
