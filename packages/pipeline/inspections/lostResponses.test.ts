// how the finder of the subject sessions and the Skill review ask again after the provider lost a response
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import {
	ARCHITECTURE_TEXT,
	hasReadFile,
	readInspectionSubjects,
	restoreInspectionFindingModel,
	stubInspectionFindingModel,
	toReadFileTurn,
} from "./findInspectionFindingsTestFixtures"
import { createMemoryCheckpointStore } from "./inspectionCheckpoint"
import { stubInspectModel, toLostResponseError, toStubTextTurn } from "./inspectionModelTestStub"
import { InspectionOutage, sendAgainAfterLostResponse, toTurnFailureKind } from "./inspectionPassEnding"
import { reviewFixtureSkill } from "./inspectionSkillTestFixtures"

beforeEach(() => {
	stubInspectionFindingModel()
	spyOn(Bun, "sleep").mockImplementation(async () => {})
})
afterEach(restoreInspectionFindingModel)

test("a lost response is asked for twice more with a longer wait, and any other failure at once ends the request", async () => {
	spyOn(Math, "random").mockReturnValue(1)
	// Answer after two losses.
	const { sendRequest, countRequests } = toRequestWithLosses(2)
	expect(await sendAgainAfterLostResponse(sendRequest)).toBe("answer")
	expect(countRequests()).toBe(3)
	expect((Bun.sleep as ReturnType<typeof spyOn>).mock.calls.flat()).toEqual([15_000, 30_000])

	// Leave the pass as an outage does after the third loss.
	const lostRequest = toRequestWithLosses(3)
	const providerError = await sendAgainAfterLostResponse(lostRequest.sendRequest).catch((error: unknown) => error)
	expect(lostRequest.countRequests()).toBe(3)
	expect(toTurnFailureKind(providerError)).toBe("refused")

	// Pass every other failure on.
	const otherError = new Error("Inspection outcome unconfirmed")
	const rejectRequest = (): Promise<never> => Promise.reject(otherError)
	await expect(sendAgainAfterLostResponse(rejectRequest)).rejects.toBe(otherError)
})

test("a worker that stops during a wait sends nothing more", async () => {
	const workerStop = new AbortController()
	const stopReason = new Error("the worker is stopping")
	spyOn(Bun, "sleep").mockImplementation(() => {
		workerStop.abort(stopReason)
		return new Promise(() => {})
	})
	// Lose the first response.
	const { sendRequest, countRequests } = toRequestWithLosses(2)
	await expect(sendAgainAfterLostResponse(sendRequest, workerStop.signal)).rejects.toBe(stopReason)
	expect(countRequests()).toBe(1)
})

test("a subject session goes on after two lost responses and pauses at the third in a row", async () => {
	const checkpointStore = createMemoryCheckpointStore()
	const readAfterLosses = (lostResponseCount: number): ReturnType<typeof readInspectionSubjects> => {
		const answerSession = toModelWithLosses(lostResponseCount, (request) =>
			hasReadFile(request) ? toStubTextTurn('{"riskPlaces": []}') : toReadFileTurn(),
		)
		stubInspectModel(async (request) => (request.tools ? answerSession(request) : toStubTextTurn(ARCHITECTURE_TEXT)))
		return inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
			readInspectionSubjects("performance", checkpointStore),
		)
	}
	// Pause before any subject is read.
	await expect(readAfterLosses(3)).rejects.toBeInstanceOf(InspectionOutage)
	expect((await checkpointStore.read())?.pass.outagePausedAt).toBeGreaterThan(0)

	// Go on after two more losses and read every subject.
	const { passEnding } = await readAfterLosses(2)
	expect(passEnding).toBe("finished")
	expect((await checkpointStore.read())?.pass.unfinishedSubjects ?? []).toEqual([])
})

test("a Skill review sends its lost request again under the same step", async () => {
	stubInspectModel(
		toModelWithLosses(2, (request) =>
			hasReadFile(request) ? toStubTextTurn('{"answers":["N"],"affected":[]}') : toReadFileTurn("package.json"),
		),
	)
	const pass = await reviewFixtureSkill()
	expect(pass.step).toBe(2)
	expect(Object.keys(pass.skillReview?.answers ?? {})).toHaveLength(1)
	expect(pass.skillReview?.used.incomplete).toBeFalsy()
})

// a request whose first responses are lost, as the model client reports them
function toRequestWithLosses(lostResponseCount: number): {
	sendRequest: () => Promise<string>
	countRequests: () => number
} {
	let requestCount = 0
	return {
		sendRequest: async () => {
			if (++requestCount <= lostResponseCount) {
				throw toLostResponseError()
			}
			return "answer"
		},
		countRequests: () => requestCount,
	}
}

// a model that loses its first responses
function toModelWithLosses(
	lostResponseCount: number,
	answer: (request: Record<string, unknown>) => unknown,
): (request: Record<string, unknown>) => Promise<unknown> {
	const { sendRequest } = toRequestWithLosses(lostResponseCount)
	return async (request) => {
		await sendRequest()
		return answer(request)
	}
}
