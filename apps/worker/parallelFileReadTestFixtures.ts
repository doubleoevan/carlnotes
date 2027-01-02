// the shared file read's integration test fixtures. they seed a full Inspection, reserve every request on a disposable
// database and stand in for the provider. a test holds, fails or reorders the provider's replies
import { expect, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { db } from "@carlnotes/db"
import { inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as prices from "@carlnotes/models/litellmProxy"
import * as reservations from "@carlnotes/models/spendReservations"
import {
	createStoredCheckpointStore,
	type InspectionCheckpoint,
	type StoredCheckpointOptions,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { saveInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { isIsolatedInspectionDatabase } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { withInspectionFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as installedReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { MAX_PARALLEL_FILE_REQUESTS } from "@carlnotes/pipeline/inspections/parallelFileRequests"
import {
	type FileReply,
	type FileRequest,
	type FileRequestKind,
	toFileReply,
	toFileRequest,
	toOrderFiles,
} from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { loadPinnedInspection } from "@carlnotes/pipeline/inspections/pinnedInspection"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { MockActivityEnvironment } from "@temporalio/testing"
import { DefaultLogger } from "@temporalio/worker"
import { and, eq, isNotNull } from "drizzle-orm"
import { findInspectionFindingsActivity } from "./inspectionFindingActivity"
import * as temporalWorkers from "./temporalWorkers"
import { recheckInspectionFindingsActivity } from "./workflows/runInspectionActivities"

// ten files, so one request still waits while eight are in flight after the first
export const ORDER_FILE_COUNT = 10
export const ORDER_FILES = toOrderFiles(ORDER_FILE_COUNT)
// one architecture read, ten file reads, ten judgments, and a follow-up and two session turns for three files
export const WHOLE_READ_REQUEST_COUNT = 30
// the kinds of requests that a file read keeps open side by side
export const OPEN_REQUEST_KINDS = ["fileRead", "judgment"] as const
// the model behind every alias, at one price for each kind of token
const FIXTURE_MODEL_ID = "claude-opus-5-6"
const TOKEN_PRICES = {
	inputCostPerToken: 0.000005,
	cacheReadInputTokenCost: 0.0000005,
	cacheCreationInputTokenCost: 0.00000625,
	outputCostPerToken: 0.000025,
}
// what each reply costs: 1,000 input and 100 output tokens
export const REPLY_DOLLARS = 1000 * TOKEN_PRICES.inputCostPerToken + 100 * TOKEN_PRICES.outputCostPerToken

// runs before each reply. a promise that stays open holds the reply, an error loses it and a response replaces it
export type BeforeReply = (request: FileRequest) => Promise<Response | undefined> | Response | undefined

/**
 * Pins a full read of the given files on a seeded Inspection.
 */
export async function seedSharedRead(
	{ topicId, charge: { inspectionId } }: StoredCheckpointOptions,
	snapshotFiles: Map<string, string>,
	findingBudgetCents = 3000,
): Promise<void> {
	// choose the model that shares its reads and authorize the pass
	await db
		.update(inspectionRepositories)
		.set({ inspectionModel: "anthropicStandard" })
		.where(eq(inspectionRepositories.topicId, topicId))
	await db
		.update(inspections)
		.set({
			stage: "finding",
			readMode: "full",
			readAlias: "fixture",
			readEstimateCents: 2000,
			findingBudgetCents,
			pinnedInspectionModel: "anthropicStandard",
		})
		.where(eq(inspections.id, inspectionId))

	// store the commit that every attempt reads
	const treeEntries = [...snapshotFiles].map(([path, text]) => ({ path, size: text.length }))
	await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), { snapshotFiles, treeEntries })
}

/**
 * Keeps storage, reservations and GitHub offline and answers each model request after beforeReply. Returns the
 * requests in the order that they were sent and the most that were open at once.
 */
export function stubSharedReadServices(
	snapshotFiles: Map<string, string>,
	beforeReply: BeforeReply = () => undefined,
): { requests: FileRequest[]; mostOpenRequests: () => number } {
	Bun.env.LITELLM_BASE_URL = "http://test.invalid"
	Bun.env.LITELLM_MASTER_KEY = "fixture"
	spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
	spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("checkpoint lost"))
	spyOn(store, "listStoredObjectPage").mockImplementation(async (key) => ({
		objects: [{ key, lastModified: new Date() }],
	}))
	spyOn(reservations, "replaceUserSpendReservation").mockResolvedValue(undefined)
	spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
	spyOn(prices, "configuredModelId").mockReturnValue(FIXTURE_MODEL_ID)
	spyOn(prices, "readLiteLLMModelPrices").mockResolvedValue(TOKEN_PRICES)
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue({
		compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
		listTree: async () => [...snapshotFiles].map(([path, text]) => ({ path, size: text.length })),
	} as unknown as RepositoryReader)

	// record each request and count the ones that wait for a reply
	const requests: FileRequest[] = []
	let openRequestCount = 0
	let mostOpenRequests = 0
	const sendRequest = async (_input: unknown, init?: RequestInit): Promise<Response> => {
		// read what the request asks for
		const request = toFileRequest(JSON.parse(String(init?.body)))
		requests.push(request)
		openRequestCount++
		mostOpenRequests = Math.max(mostOpenRequests, openRequestCount)

		// lose the reply if the caller aborts first
		const requestAbort = Promise.withResolvers<never>()
		const abortRequest = (): void => requestAbort.reject(new DOMException("The operation was aborted.", "AbortError"))
		init?.signal?.addEventListener("abort", abortRequest, { once: true })
		// reply once beforeReply returns, with its own response if it has one
		try {
			const replacementReply = await Promise.race([beforeReply(request), requestAbort.promise])
			return replacementReply ?? toMessageResponse(toFileReply(request))
		} finally {
			init?.signal?.removeEventListener("abort", abortRequest)
			openRequestCount--
		}
	}
	// let the model client keep its preconnect call
	spyOn(globalThis, "fetch").mockImplementation(Object.assign(sendRequest, { preconnect: fetch.preconnect }))
	return { requests, mostOpenRequests: () => mostOpenRequests }
}

/**
 * Starts the finding activity on the file notes path, as a worker of its own. stopWorker tells that worker to stop, and
 * endShutdownGrace cancels every request that is still open.
 */
export function startFindingActivity(
	inspectionId: string,
	attempt = 1,
): { passEnding: Promise<string>; stopWorker: () => void; endShutdownGrace: () => void } {
	const workerStopController = new AbortController()
	spyOn(temporalWorkers, "workerStopSignal").mockReturnValue(workerStopController.signal)
	const activityEnvironment = new MockActivityEnvironment({ attempt }, { logger: new DefaultLogger("ERROR") })
	const activityInput = {
		inspectionId,
		reservedCents: 6000,
		isDurable: true,
		useFileNotes: true,
		context: { releases: [], pages: [], costDollars: 0 },
	}
	// run with the context that the worker gives each Inspection activity
	const attemptContext = {
		metrics: {},
		rates: {},
		deadline: Infinity,
		signal: activityEnvironment.context.cancellationSignal,
	}
	const passEnding = inspectionAttempt.run(attemptContext, async () => {
		const activityResult = (await activityEnvironment.run(findInspectionFindingsActivity, activityInput)) as Awaited<
			ReturnType<typeof findInspectionFindingsActivity>
		>
		return typeof activityResult === "string" ? activityResult : activityResult.ending
	})
	return {
		passEnding,
		stopWorker: () => workerStopController.abort(new Error("the worker is stopping")),
		endShutdownGrace: () => {
			workerStopController.abort(new Error("the worker is stopping"))
			activityEnvironment.cancel("WORKER_SHUTDOWN", { workerShutdown: true } as Parameters<
				typeof activityEnvironment.cancel
			>[1])
		},
	}
}

type ChecksEnding = "done" | "outage" | "failed"

/**
 * Starts the check step as a worker does. endTime passes its deadline, and cancel stops its open requests too.
 */
export function startChecks(
	inspectionId: string,
	attempt = 1,
): { ending: Promise<ChecksEnding>; endTime: () => void; cancel: MockActivityEnvironment["cancel"] } {
	const activityEnvironment = new MockActivityEnvironment({ attempt }, { logger: new DefaultLogger("ERROR") })
	const attemptContext = {
		metrics: {},
		rates: {},
		deadline: Infinity,
		signal: activityEnvironment.context.cancellationSignal,
	}
	const activityInput = { inspectionId, reservedCents: 60000, isDurable: true }
	const ending = inspectionAttempt.run(attemptContext, () =>
		activityEnvironment.run(recheckInspectionFindingsActivity, activityInput).then(
			(result): ChecksEnding => (result === "outage" ? "outage" : "done"),
			(): ChecksEnding => "failed",
		),
	)
	const endTime = (): void => {
		attemptContext.deadline = Date.now()
	}
	return { ending, endTime, cancel: activityEnvironment.cancel }
}

// what the database recorded about one request
export type ModelCall = Pick<
	InspectionModelAttempt,
	"role" | "step" | "status" | "costDollars" | "isResponseLost" | "unbilledHoldCents"
> & { pendingCents: number }

/**
 * Returns the Inspection's finding pass requests as the database recorded them, in dispatch order.
 */
export async function loadModelCalls(inspectionId: string): Promise<ModelCall[]> {
	// read the rows in the order that they were reserved
	const modelCallRows = await db
		.select({ measurement: inspectionModelCalls.measurement, pendingCents: inspectionModelCalls.pendingCents })
		.from(inspectionModelCalls)
		.where(eq(inspectionModelCalls.inspectionId, inspectionId))
		.orderBy(inspectionModelCalls.startedAt)

	// keep what tells whether a request was paid, open or lost
	return modelCallRows.map(({ measurement, pendingCents }) => ({
		role: measurement.role,
		step: measurement.step,
		status: measurement.status,
		pendingCents,
		costDollars: measurement.costDollars,
		isResponseLost: measurement.isResponseLost,
		unbilledHoldCents: measurement.unbilledHoldCents,
	}))
}

type OpenRequests = {
	kind: FileRequestKind
	untilAllOpen: Promise<void>
	answerAll: () => void
	answerOne: () => void
	countSentBesideFirstRequest: () => number
	beforeReply: (request: FileRequest) => Promise<undefined>
}

/**
 * Answers the first worker's first request of one kind after a moment and holds its later ones until their release.
 */
export function keepRequestsOpen(kind: FileRequestKind): OpenRequests {
	const allRequestsOpen = Promise.withResolvers<void>()
	const allRepliesAllowed = Promise.withResolvers<void>()
	const oneReplyAllowed = Promise.withResolvers<void>()
	let sentRequestCount = 0
	let sentBesideFirstRequestCount = 0
	let firstWorkerContext: unknown
	return {
		kind,
		untilAllOpen: allRequestsOpen.promise,
		answerAll: () => {
			oneReplyAllowed.resolve()
			allRepliesAllowed.resolve()
		},
		answerOne: oneReplyAllowed.resolve,
		countSentBesideFirstRequest: () => sentBesideFirstRequestCount,
		beforeReply: async (request) => {
			// answer another kind and another worker at once
			firstWorkerContext ??= inspectionAttempt.getStore()
			if (request.kind !== kind || inspectionAttempt.getStore() !== firstWorkerContext) {
				return
			}
			// count the requests that do not wait for the first reply
			if (++sentRequestCount === 1) {
				await Bun.sleep(50)
				sentBesideFirstRequestCount = sentRequestCount - 1
				return
			}
			// tell the test once eight requests wait beside each other
			if (sentRequestCount === MAX_PARALLEL_FILE_REQUESTS + 1) {
				allRequestsOpen.resolve()
			}
			await (sentRequestCount === 2 ? oneReplyAllowed : allRepliesAllowed).promise
		},
	}
}

/**
 * Returns what the Inspection has cost, in dollars.
 */
export async function loadInspectionCost(inspectionId: string): Promise<number> {
	const [inspectionRow] = await db
		.select({ cost: inspections.cost })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	return Number(inspectionRow?.cost)
}

/**
 * Counts the file notes that the Inspection has written.
 */
export async function countSavedFileNotes(inspectionId: string): Promise<number> {
	return db.$count(
		inspectionFileNotes,
		and(eq(inspectionFileNotes.writer, inspectionId), isNotNull(inspectionFileNotes.payload)),
	)
}

/**
 * Counts the leads with a verdict in the stored checkpoint. Each file has one lead.
 */
export async function countLeadVerdicts(options: StoredCheckpointOptions): Promise<number> {
	const { pass } = await loadStoredCheckpoint(options)
	return Object.values(pass.leadDecisions ?? {}).filter((decision) => decision.outcome !== "unresolved").length
}

/**
 * Continues the stored revision, as a new worker does.
 */
export async function withStoredRevision(options: StoredCheckpointOptions): Promise<StoredCheckpointOptions> {
	const [inspectionRow] = await db
		.select({ progressRevision: inspections.progressRevision })
		.from(inspections)
		.where(eq(inspections.id, options.charge.inspectionId))
	return { ...options, progressRevision: inspectionRow?.progressRevision ?? 0 }
}

/**
 * Reads the Inspection's stored checkpoint.
 */
export async function loadStoredCheckpoint(options: StoredCheckpointOptions): Promise<InspectionCheckpoint> {
	const checkpoint = await createStoredCheckpointStore(options).read()
	if (!checkpoint) {
		throw new Error("Missing checkpoint")
	}
	return checkpoint
}

/**
 * Refuses a request as the model proxy does for an Anthropic account without credit.
 */
export function toOutOfCreditResponse(): Response {
	const refusalMessage =
		"litellm.BadRequestError: AnthropicException - Your credit balance is too low to access the Anthropic API."
	return Response.json({ error: { message: refusalMessage, type: "invalid_request_error" } }, { status: 400 })
}

/**
 * Returns the provider's response with this reply.
 */
export function toMessageResponse(reply: FileReply): Response {
	return Response.json({
		id: crypto.randomUUID(),
		model: FIXTURE_MODEL_ID,
		type: "message",
		role: "assistant",
		stop_reason: typeof reply === "string" ? "end_turn" : "tool_use",
		content: typeof reply === "string" ? [{ type: "text", text: reply }] : reply,
		usage: { input_tokens: 1000, output_tokens: 100 },
	})
}

/**
 * Runs a test on a Performance Inspection of its own if the disposable database is there.
 */
export function testOnDatabase(testName: string, runTest: (options: StoredCheckpointOptions) => Promise<void>): void {
	test.skipIf(!isIsolatedInspectionDatabase)(testName, () => withInspectionFixture("performance", runTest), 30000)
}

/**
 * Expects one paid row for each request, a step number of its own for each finding request and one charge for each reply.
 */
export async function expectPaidOnce(inspectionId: string, requests: FileRequest[]): Promise<void> {
	const modelCalls = await loadModelCalls(inspectionId)
	expect(modelCalls).toHaveLength(requests.length)
	expect(modelCalls.every((call) => call.status === "succeeded" && call.pendingCents === 0)).toBe(true)
	// leave out the architecture read, which has no step
	const stepNumbers = modelCalls.filter((call) => call.role !== "architecture").map((call) => call.step)
	expect(new Set(stepNumbers).size).toBe(stepNumbers.length)
	expect(await loadInspectionCost(inspectionId)).toBeCloseTo(requests.length * REPLY_DOLLARS, 5)
}
