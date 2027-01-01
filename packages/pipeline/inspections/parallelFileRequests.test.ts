import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { InspectionPassClosed } from "@carlnotes/db/inspectionDispatchLimits"
import * as proxy from "@carlnotes/models/litellmProxy"
import * as concurrency from "@carlnotes/server/concurrency"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { findInspectionFindings } from "./findInspectionFindings"
import { createMemoryCheckpointStore, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { stubInspectModel, toLostResponseError, toStubUsage } from "./inspectionModelTestStub"
import { InspectionOutage } from "./inspectionPassEnding"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { type FileRequests, MAX_PARALLEL_FILE_REQUESTS, runFileRequests } from "./parallelFileRequests"
import {
	type FileRequest,
	LOOP_FILES,
	linkLoopFiles,
	toFileReply,
	toFileRequest,
	toOrderFiles,
	WORKER_FILES,
} from "./parallelFileTestFixtures"
import { readSnapshotSource } from "./readAvailableSource"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test("return the same notes, findings, verdicts and totals in any order of the responses", async () => {
	// Judge one file after another first.
	const oneAtATimeRead = await readOrders(() => 0, 1)
	expect(oneAtATimeRead.mostOpenRequests).toBe(1)
	expect(oneAtATimeRead.findings).toHaveLength(8)
	expect(oneAtATimeRead.reasons).toContain("The worker has 1 report at this line")
	// Expect the first file of a report that two files share.
	const reportingFilePaths = Object.values(oneAtATimeRead.results.reportingFilePaths ?? {})
	expect(reportingFilePaths).toContain("src/page.ts")
	expect(reportingFilePaths).not.toContain("src/prices.ts")

	// Answer in three other orders, with the reports that other files need always last.
	for (const orderSeed of [1, 2, 3]) {
		const sideBySideRead = await readOrders(({ kind, file }) => {
			const isNeededReport = ["src/worker", "src/page"].includes(file) && kind !== "fileRead"
			return isNeededReport ? 40 : Number(Bun.hash(`${orderSeed} ${kind} ${file}`) % 9n)
		})
		expect(sideBySideRead.mostOpenRequests).toBe(MAX_PARALLEL_FILE_REQUESTS)
		expect(sideBySideRead.requests).not.toEqual(oneAtATimeRead.requests)
		// Compare every result, and every request apart from the order in which they were sent.
		expect(sideBySideRead.results).toEqual(oneAtATimeRead.results)
		expect(sideBySideRead.requests.toSorted()).toEqual(oneAtATimeRead.requests.toSorted())
	}
})

test("stop at a failed save without sending an answered request again", async () => {
	// Lose the database once the first answer is saved. Its error looks like a lost connection to the provider.
	const databaseTimeout = Object.assign(new Error("database timeout"), { code: "ETIMEDOUT" })
	const { pass, savedPasses, runItems } = toItemRun((nextPass) => {
		if (nextPass.spentDollars > 1) {
			throw databaseTimeout
		}
	})
	const sentItems: number[] = []
	await expect(runItems(20, (item, requests) => sendUntilSaved(requests, () => sentItems.push(item)))).rejects.toBe(
		databaseTimeout,
	)

	// Expect each open request once, no other request and no pause for a provider outage.
	expect(new Set(sentItems).size).toBe(sentItems.length)
	expect(sentItems.length).toBeLessThanOrEqual(MAX_PARALLEL_FILE_REQUESTS + 1)
	expect(pass.spentDollars).toBe(1)
	expect(savedPasses.some((savedPass) => savedPass.outagePausedAt)).toBe(false)
})

test("end the pass if the time limit comes while the authorized limit refuses a request", async () => {
	const { pass, runItems } = toItemRun()
	await runItems(3, async (item, requests) => {
		// Answer the first item.
		if (item === 0) {
			return sendUntilSaved(requests)
		}
		// Reach the time limit while the third item is refused.
		if (item === 1) {
			pass.passDeadlineAt = 0
			await requests.shouldStop()
			return
		}
		throw new InspectionPassClosed("budget")
	})
	// Expect the time limit as the ending instead of a wait without an end.
	expect(pass.ending).toEqual({ status: "partial", riskPlaces: [] })
})

for (const providerFailure of [
	{ name: "status 429", status: 429, message: "Inspection route rejected", freeRejection: true },
	{ name: "status 503", status: 503, message: "Inspection model unavailable" },
]) {
	test(`pause only after a file meets ${providerFailure.name} three times in a row`, async () => {
		// Wrap the failure as the model client does.
		const clientError = new Error("Connection error.", {
			cause: Object.assign(new Error(providerFailure.message), providerFailure),
		})
		// Refuse the first requests of every item.
		const failFirstRequests = (failureCount: number) => {
			const sentCounts = new Map<number, number>()
			return (item: number, requests: FileRequests): Promise<void> =>
				sendUntilSaved(requests, () => {
					// Count the requests of this item.
					const sentCount = (sentCounts.get(item) ?? 0) + 1
					sentCounts.set(item, sentCount)
					if (sentCount <= failureCount) {
						throw clientError
					}
				})
		}

		// Let all eight open requests fail twice, then answer every item.
		const recoveredRun = toItemRun()
		await recoveredRun.runItems(20, failFirstRequests(2))
		expect(recoveredRun.pass.spentDollars).toBe(20)
		expect(recoveredRun.savedPasses.some((savedPass) => savedPass.outagePausedAt)).toBe(false)

		// Pause at the third failure of one item.
		const pausedRun = toItemRun()
		await expect(pausedRun.runItems(20, failFirstRequests(3))).rejects.toBeInstanceOf(InspectionOutage)
		expect(pausedRun.savedPasses.at(-1)?.outagePausedAt).toBeNumber()
	})
}

test("a provider account without credit pauses the pass at once, and the pass goes on once it is paid", async () => {
	// Wrap the refusal as the model client does.
	const creditRefusal = Object.assign(new Error("Inspection route rejected"), { status: 400, freeRejection: true })
	const { pass, savedPasses, runItems } = toItemRun()
	let sentRequestCount = 0
	const refuseRequests = (_item: number, requests: FileRequests): Promise<void> =>
		sendUntilSaved(requests, () => {
			// Answer five requests before the credit is gone.
			if (++sentRequestCount > 5) {
				throw new Error("Connection error.", { cause: creditRefusal })
			}
		})
	await expect(runItems(20, refuseRequests)).rejects.toBeInstanceOf(InspectionOutage)
	expect(savedPasses.at(-1)?.outagePausedAt).toBeNumber()
	expect(savedPasses.at(-1)?.ending).toBeNull()
	expect(sentRequestCount).toBeLessThanOrEqual(5 + MAX_PARALLEL_FILE_REQUESTS)

	// Answer every request that is still open.
	await runItems(15, (_item, requests) => sendUntilSaved(requests))
	expect(pass.spentDollars).toBe(20)
})

test("a file waits after each lost response and pauses the pass at the third in a row", async () => {
	const sleep = spyOn(Bun, "sleep").mockImplementation(async () => {})
	spyOn(Math, "random").mockReturnValue(1)
	// Lose the first responses of the sixth item.
	const loseFirstResponses = (lostResponseCount: number) => {
		let sentCount = 0
		return (item: number, requests: FileRequests): Promise<void> =>
			sendUntilSaved(requests, () => {
				// Count the requests of this item alone.
				if (item === 5 && ++sentCount <= lostResponseCount) {
					throw toLostResponseError()
				}
			})
	}

	// Answer every item after two losses.
	const recoveredRun = toItemRun()
	await recoveredRun.runItems(20, loseFirstResponses(2))
	expect(recoveredRun.pass.spentDollars).toBe(20)
	expect(sleep.mock.calls.flat()).toEqual([15_000, 30_000])

	// Pause at the third loss.
	const pausedRun = toItemRun()
	await expect(pausedRun.runItems(20, loseFirstResponses(3))).rejects.toBeInstanceOf(InspectionOutage)
	expect(pausedRun.savedPasses.at(-1)?.outagePausedAt).toBeNumber()
})

test("the pass pauses before a second try once all eight open requests lose their responses", async () => {
	const { sleep } = Bun
	spyOn(Bun, "sleep").mockImplementation(() => sleep(20))
	// Answer the first item and lose every later response.
	const { runItems, savedPasses } = toItemRun()
	let lostResponseCount = 0
	const loseLaterResponses = (item: number, requests: FileRequests): Promise<void> =>
		sendUntilSaved(requests, () => {
			// Count the lost ones.
			if (item) {
				lostResponseCount++
				throw toLostResponseError()
			}
		})
	// Expect no request of a waiting item after the pause.
	await expect(runItems(20, loseLaterResponses)).rejects.toBeInstanceOf(InspectionOutage)
	expect(lostResponseCount).toBe(8)
	expect(savedPasses.at(-1)?.outagePausedAt).toBeNumber()
})

type SavedPass = ReturnType<typeof toFreshInspectionFindingPass>
type ItemRun = {
	pass: SavedPass
	savedPasses: SavedPass[]
	runItems: (itemCount: number, runItem: (item: number, requests: FileRequests) => Promise<void>) => Promise<void>
}

// Run numbered items on a fresh pass whose saves a test can refuse.
function toItemRun(onSave: (nextPass: SavedPass) => void = () => {}): ItemRun {
	const pass = toFreshInspectionFindingPass(50)
	const savedPasses: SavedPass[] = []
	const savePass = async (nextPass: SavedPass): Promise<void> => {
		onSave(nextPass)
		savedPasses.push({ ...nextPass })
	}
	// Run as a durable activity, because only such a pass pauses for its provider.
	const options = { inspectionKind: "performance", pass, savePass } as unknown as InspectionFinderOptions
	const attemptContext = { durable: true, metrics: {}, rates: {}, deadline: Infinity }
	return {
		pass,
		savedPasses,
		runItems: (itemCount, runItem) =>
			inspectionAttempt.run(attemptContext, () =>
				runFileRequests(
					options,
					Array.from({ length: itemCount }, (_, i) => i),
					runItem,
				),
			),
	}
}

// Send one item's request again until its response is saved, as a read and a judgment do.
async function sendUntilSaved(requests: FileRequests, onSend: () => void = () => {}): Promise<void> {
	let isResponseSaved = false
	// Stop once the run has ended or failed.
	while (!isResponseSaved && !(await requests.shouldStop())) {
		await requests.send(async () => {
			onSend()
			await requests.saveResponse(1, () => {})
			isResponseSaved = true
		})
	}
}

type OrdersRead = {
	requests: string[]
	mostOpenRequests: number
	findings: string[]
	reasons: (string | undefined)[]
	results: Record<string, unknown>
}

// Read and judge sixteen files with a stub model that answers each request after its own delay.
async function readOrders(toDelayMs: (request: FileRequest) => number, maxOpenRequests?: number): Promise<OrdersRead> {
	// Let the test lower the limit without another code path.
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-fable-5-2")
	const { runWithConcurrency } = concurrency
	const concurrencySpy = spyOn(concurrency, "runWithConcurrency").mockImplementation((items, maxConcurrency, runItem) =>
		runWithConcurrency(items, maxOpenRequests ?? maxConcurrency, runItem),
	)

	// Record each request without the random ids of its tool calls.
	const requests: string[] = []
	let openRequestCount = 0
	let mostOpenRequests = 0
	stubInspectModel(async (body) => {
		// Hold the reply for its own delay.
		const request = toFileRequest(structuredClone(body))
		requests.push(JSON.stringify(request).replaceAll(/[\da-f]{8}-[\da-f-]{27}/g, "id"))
		mostOpenRequests = Math.max(mostOpenRequests, ++openRequestCount)
		await Bun.sleep(toDelayMs(request))
		openRequestCount--
		// Answer with text or with a tool call.
		const reply = toFileReply(request)
		const isTextReply = typeof reply === "string"
		const content = isTextReply ? [{ type: "text", text: reply }] : reply
		return { stop_reason: isTextReply ? "end_turn" : "tool_use", content, usage: toStubUsage() }
	})

	// Run the whole pass on the masked files.
	const snapshotFiles = new Map([...toOrderFiles(12), ...WORKER_FILES, ...LOOP_FILES])
	const fixturePair = { notes: new Map() }
	const checkpointStore = createMemoryCheckpointStore()
	const { inspectionFindings, leadDecisions, passEnding, usage } = await findInspectionFindings({
		useFileNotes: true,
		fixturePair,
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: linkLoopFiles(await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })),
		treeEntries: [...snapshotFiles].map(([path, text]) => ({ path, size: text.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore,
	})
	concurrencySpy.mockRestore()

	// Keep everything that a report or a later Inspection reads.
	const pass = (await checkpointStore.read())?.pass
	return {
		requests,
		mostOpenRequests,
		findings: inspectionFindings.map((finding) => finding.fingerprint),
		reasons: Object.values(leadDecisions ?? {}).map((decision) => decision.reason),
		results: {
			inspectionFindings,
			leadDecisions,
			passEnding,
			usage,
			notes: new Map([...fixturePair.notes].sort()),
			decisions: pass?.decisions?.map((decision) => JSON.stringify(decision)).sort(),
			spentDollars: pass?.spentDollars.toFixed(6),
			step: pass?.step,
			openFileJudgments: pass?.openFileJudgments ?? {},
			reportingFilePaths: pass?.reportingFilePaths,
		},
	}
}
