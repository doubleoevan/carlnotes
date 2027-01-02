// report a failure that stops a Source or a part of a Source

import { reportError } from "@carlnotes/server/monitoring"
import { isHostRejection } from "@carlnotes/server/publicFetch"

type ReportIngestFailureOptions = {
	failureMessage: string
	error: unknown
	failureDetails: Record<string, string>
}

/**
 * Logs a failure, and reports it unless a host rejected the request.
 */
export function reportIngestFailure({ failureMessage, error, failureDetails }: ReportIngestFailureOptions): void {
	console.error(failureMessage, error)
	if (!isHostRejection(error)) {
		reportError(error, "ingest", failureDetails)
	}
}
