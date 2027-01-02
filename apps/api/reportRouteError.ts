// the response to an error that no route handles

import { PersonalSourcesConversionError, TopicOwnerChangedError } from "@carlnotes/db/personalSourcesLocks"
import { FetchedSourceLimitError } from "@carlnotes/db/topicSourceCapacity"
import { reportError } from "@carlnotes/server/monitoring"
import type { Context } from "hono"
import { HTTPException } from "hono/http-exception"

/**
 * Logs and reports an error that no route handles, and returns a 500 as Hono's own handler does. An expected conflict
 * returns a 409 with its message and is not reported.
 */
export function reportRouteError(error: Error, context: Context): Response {
	// return a 409 for an expected conflict of privacy, ownership or the Source limit, without a report
	if (
		error instanceof PersonalSourcesConversionError ||
		error instanceof TopicOwnerChangedError ||
		error instanceof FetchedSourceLimitError
	) {
		return context.json({ error: error.message }, 409)
	}
	// return the response that a route chose by throwing an HTTPException
	if (error instanceof HTTPException) {
		const httpExceptionResponse = error.getResponse()
		return context.newResponse(httpExceptionResponse.body, httpExceptionResponse)
	}

	// log and report any other error, and return Hono's plain 500
	console.error("API request failed")
	reportError(error, "api-route")
	return context.text("Internal Server Error", 500)
}
