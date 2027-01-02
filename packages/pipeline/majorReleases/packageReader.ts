// read one package after the other from a service that can fail
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { toTimeLimitedSignal } from "@carlnotes/server/timeLimitedSignal"

// a service that fails for so many packages in a row is down
const MAX_FAILURES_IN_A_ROW = 3

// how long one package can hold up the others. a module with thousands of versions takes longer than this
const PACKAGE_TIME_LIMIT_MS = 2 * MINUTE_MS

/** The error for a page that a package's maker links and that can't be read. The service itself works. */
export class MakerPageError extends Error {
	constructor(pageUrl: string, cause: unknown) {
		super(`the page ${pageUrl} of a package's maker can't be read`, { cause })
	}
}

/**
 * Returns a function that reads something about a package. The function returns undefined if the read fails or is too
 * slow, and it throws the error of the third failure in a row.
 */
export function createPackageReader(
	signal?: AbortSignal,
): <Result>(packageKey: string, readPackage: (signal: AbortSignal) => Promise<Result>) => Promise<Result | undefined> {
	// count the failures since the last read that worked
	let failureCountInARow = 0
	return async (packageKey, readPackage) => {
		try {
			const readPackageResult = await readPackage(toTimeLimitedSignal(PACKAGE_TIME_LIMIT_MS, signal))
			failureCountInARow = 0
			return readPackageResult
		} catch (readError) {
			// a stopped Scan reads no further package
			signal?.throwIfAborted()

			// one failure doesn't stop the other packages, and a maker's dead link doesn't count as a failure of the service
			failureCountInARow += readError instanceof MakerPageError ? 0 : 1
			if (failureCountInARow === MAX_FAILURES_IN_A_ROW) {
				throw readError
			}

			// log the failure, and leave the package to the next Scan
			console.warn(`the package ${packageKey} can't be read`, readError)
			return undefined
		}
	}
}
