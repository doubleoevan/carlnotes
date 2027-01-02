// an abort signal with a time limit, for work on one request or one package

/**
 * Returns a signal that aborts after the time limit, or earlier if the given signal aborts.
 */
export function toTimeLimitedSignal(timeLimitMs: number, signal?: AbortSignal): AbortSignal {
	const timeLimitSignal = AbortSignal.timeout(timeLimitMs)
	return signal ? AbortSignal.any([signal, timeLimitSignal]) : timeLimitSignal
}
