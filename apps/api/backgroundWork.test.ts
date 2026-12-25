// background work tests: a deploy waits for the work that a request left running, failed or not
import { expect, test } from "bun:test"
import { trackBackgroundWork, waitForBackgroundWork } from "./backgroundWork"

test("the wait lasts until the work under way has ended", async () => {
	// one piece of work that ends later
	const work = Promise.withResolvers<void>()
	trackBackgroundWork(work.promise)

	// the wait is still open while the work runs
	let isDone = false
	const backgroundWait = waitForBackgroundWork().then(() => {
		isDone = true
	})
	await Bun.sleep(5)
	expect(isDone).toBe(false)

	// it ends with the work, and nothing is left to wait for
	work.resolve()
	await backgroundWait
	await waitForBackgroundWork()
})
