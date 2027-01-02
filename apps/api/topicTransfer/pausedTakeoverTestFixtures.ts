// pause a takeover or the start of an Inspection while it has its locks, so that a test can send a request meanwhile
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import * as topicFeaturedOrders from "@carlnotes/db/topicFeaturedOrders"
import { sql } from "drizzle-orm"
import { sendOfferAnswer } from "./topicTransferTestFixtures"

// how long a test waits until its second request reaches the locked rows
const LOCK_WAIT_LIMIT_MS = 3_000

/**
 * Returns once a request waits for a lock of the database. Throws an error if none does, because the test would then
 * prove nothing about that moment.
 */
export async function waitForLockedRequest(): Promise<void> {
	const waitEnd = Date.now() + LOCK_WAIT_LIMIT_MS
	while (Date.now() < waitEnd) {
		const { rows } = await db.execute(
			sql`select pid from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
		)
		if (rows.length) {
			return
		}
		await Bun.sleep(10)
	}
	throw new Error("No request waits for a lock")
}

/**
 * Pauses a function of another module at its first call.
 * Returns a promise of that call, and a function that resumes it.
 */
export function pauseFirstCall<Arguments extends unknown[], Result>(
	replaceFunction: (pausedFunction: (...functionArguments: Arguments) => Promise<Result>) => void,
	originalFunction: (...functionArguments: Arguments) => Promise<Result>,
): { firstCallStarted: Promise<void>; resumeFirstCall: () => void } {
	const firstCallStarted = Promise.withResolvers<void>()
	const firstCallResumed = Promise.withResolvers<void>()

	// report the first call, and wait until the test resumes it
	replaceFunction(async (...functionArguments) => {
		firstCallStarted.resolve()
		await firstCallResumed.promise
		return originalFunction(...functionArguments)
	})
	return { firstCallStarted: firstCallStarted.promise, resumeFirstCall: () => firstCallResumed.resolve() }
}

/**
 * Sends a request while a takeover has its Topic and the Topic's repository locked, then lets the takeover finish.
 * Returns the request's result. The takeover has to go through with its first try.
 */
export async function sendRequestDuringTakeover<Result>({
	offerToken,
	nextOwnerId,
	sendRequest,
}: {
	offerToken: string
	nextOwnerId: string
	sendRequest: () => Promise<Result>
}): Promise<Result> {
	// the takeover releases the featured places right after its locks and its checks
	const { releaseTopicFeaturedOrders } = topicFeaturedOrders
	const releaseSpy = spyOn(topicFeaturedOrders, "releaseTopicFeaturedOrders")
	const pausedTakeover = pauseFirstCall(
		(pausedFunction) => releaseSpy.mockImplementation(pausedFunction),
		releaseTopicFeaturedOrders,
	)
	const acceptOfferRequest = sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
	await pausedTakeover.firstCallStarted

	// the request passes its own checks and waits for a lock
	const sendRequestResult = sendRequest()
	await waitForLockedRequest().finally(pausedTakeover.resumeFirstCall)
	expect(await acceptOfferRequest).toMatchObject({ status: 200 })

	// a second call would come from another try, after Postgres ended two transactions that waited for each other
	expect(releaseSpy).toHaveBeenCalledTimes(1)
	return sendRequestResult
}
