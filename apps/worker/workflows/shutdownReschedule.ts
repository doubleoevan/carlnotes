// an activity scheduled again each time a worker's shutdown cut its attempt short, which a film's render and an
// Inspection's finding pass share. the attempts that failed before the shutdown still count, and the attempt that the
// shutdown ended does not
import { toActivityApplicationFailure, WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"

// how many times an activity is scheduled again after a worker's shutdown. a deploy and a scale-down each end one
// attempt, and no activity meets this many, so past it the worker is failing to stay up
const SHUTDOWN_RESCHEDULE_LIMIT = 20

/**
 * Runs an activity with the attempts it has left, and again after each run that a worker's shutdown ended, up to 20
 * times. runAttempts takes the attempts left and whether a shutdown ended an earlier run, whose stored work the next run
 * reuses.
 */
export async function runThroughShutdowns<Result>(
	maximumAttempts: number,
	runAttempts: (attemptsLeft: number, isRestart: boolean) => Promise<Result>,
): Promise<Result> {
	let attemptsLeft = maximumAttempts
	for (let rescheduleCount = 0; ; rescheduleCount += 1) {
		try {
			return await runAttempts(attemptsLeft, rescheduleCount > 0)
		} catch (error) {
			// any other failure used the activity's last attempt
			const shutdownFailure = toActivityApplicationFailure(error)
			if (shutdownFailure?.type !== WORKER_SHUTDOWN_FAILURE_TYPE || rescheduleCount >= SHUTDOWN_RESCHEDULE_LIMIT) {
				throw error
			}

			// the attempts before the one that the shutdown ended are spent
			const shutdownAttempt = Number(shutdownFailure.details[0]) || 1
			attemptsLeft = Math.max(1, attemptsLeft - (shutdownAttempt - 1))
		}
	}
}
