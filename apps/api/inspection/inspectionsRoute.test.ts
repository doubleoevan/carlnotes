// the manual start and stop route tests cover a visitor, a missing Topic, a Topic that is not an inspection Topic, an
// editor that the gate refuses, each start and stop result's status and body, a preview that ends with no quote, and
// the model, the plan and the price of the person who pays
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_MODEL_HEADER, type InspectionReadPreview } from "@carlnotes/contracts/inspections"
import { PENDING_WAIT_HEADER } from "@carlnotes/contracts/pendingWork"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import { topics } from "@carlnotes/db/schema/topics"
import * as inspectionReadPreview from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as stopInspectionModule from "@carlnotes/pipeline/inspections/stopInspection"
import * as monitoring from "@carlnotes/server/monitoring"
import { toSignedInApp } from "../testSession"
import * as inspectionBudget from "./inspectionBudget"
import { inspectionsRoute } from "./inspectionsRoute"

// the editor, and whether the stubbed Topic and its Inspection Repository exist
const EDITOR_ID = "editor"
let isTopicFound: boolean
let isInspectionTopic: boolean

// the start's and the stop's spies, which each test sets
let startSpy: ReturnType<typeof spyOn<typeof startInspectionModule, "startInspection">>
let stopSpy: ReturnType<typeof spyOn<typeof stopInspectionModule, "stopTopicInspection">>
let gateSpy: ReturnType<typeof spyOn<typeof authorization, "isAllowed">>
// the previews of an estimate and of its start, which stubEstimate sets
let previewOptionsSpy: ReturnType<typeof spyOn<typeof inspectionReadPreview, "previewInspectionReadOptions">>
let previewSpy: ReturnType<typeof spyOn<typeof inspectionReadPreview, "previewInspectionRead">>

// a read on the platform's models
const READ_QUOTE: inspectionReadPreview.InspectionReadQuote = {
	inspectionModel: "openaiStandard",
	topicId: "topic-1",
	ownerId: "owner",
	ownerFull: false,
	mode: "full",
	selection: "all",
	commitSha: "a".repeat(40),
	alias: "fixture",
	estimateCents: 700,
	payer: "platform",
	platformHoldCents: 700,
	customerHoldCents: 0,
	changedBytes: 100,
	totalBytes: 100,
	reasons: ["first"],
	baseline: null,
}

// a Topic and its Inspection Repository, each found unless a test says otherwise
beforeEach(() => {
	isTopicFound = true
	isInspectionTopic = true
	stubConnectionPool(({ text }) => {
		// the Topic
		if (text.includes('from "topics"')) {
			return isTopicFound ? [toTableRow(topics, { id: "topic-1", ownerId: "owner", visibility: "private" })] : []
		}
		// its Inspection Repository
		return text.includes('from "topic_repositories"') && isInspectionTopic ? [["topic-1"]] : []
	})

	// the gate lets the editor through, the start starts, and the stop stops
	gateSpy = spyOn(authorization, "isAllowed").mockResolvedValue(true)
	startSpy = spyOn(startInspectionModule, "startInspection").mockResolvedValue({
		status: "started",
		inspectionId: "inspection-1",
	})
	stopSpy = spyOn(stopInspectionModule, "stopTopicInspection").mockResolvedValue({ status: "stopped" })
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a start request by the editor
async function postStart(): Promise<Response> {
	return await toSignedInApp(inspectionsRoute, EDITOR_ID).request("/topics/topic-1/inspections", { method: "POST" })
}

// a request with headers of its own, by a caller with a rate limit window of their own
async function postInspectionRequest(
	userId: string,
	inspectionsPath: string,
	headers: HeadersInit = {},
): Promise<Response> {
	const topicPath = `/topics/topic-1${inspectionsPath}`
	return await toSignedInApp(inspectionsRoute, userId).request(topicPath, { method: "POST", headers })
}

// quote every read at the same price, for a person with Budget left
function stubEstimate(): void {
	previewOptionsSpy = spyOn(inspectionReadPreview, "previewInspectionReadOptions").mockResolvedValue({
		quote: READ_QUOTE,
	})
	previewSpy = spyOn(inspectionReadPreview, "previewInspectionRead").mockResolvedValue(READ_QUOTE)
	spyOn(inspectionBudget, "loadRemainingInspectionBudgetCents").mockResolvedValue(10_000)
}

// a stop request by the editor
async function postStop(): Promise<Response> {
	const stopPath = "/topics/topic-1/inspections/stop"
	return await toSignedInApp(inspectionsRoute, EDITOR_ID).request(stopPath, { method: "POST" })
}

test("a visitor, a missing Topic, a Topic that is not an inspection Topic, and a refused editor start nothing", async () => {
	// a visitor is unauthorized
	expect((await inspectionsRoute.request("/topics/topic-1/inspections", { method: "POST" })).status).toBe(401)

	// a missing Topic and a Topic with no Inspection Repository are not found
	isTopicFound = false
	expect((await postStart()).status).toBe(404)
	isTopicFound = true
	isInspectionTopic = false
	expect((await postStart()).status).toBe(404)

	// the gate's refusal is forbidden
	isInspectionTopic = true
	gateSpy.mockResolvedValue(false)
	expect((await postStart()).status).toBe(404)
	gateSpy.mockResolvedValueOnce(true)
	expect((await postStart()).status).toBe(403)
	expect(gateSpy).toHaveBeenCalledWith(EDITOR_ID, "inspection:start", expect.objectContaining({ id: "topic-1" }))
	expect(startSpy).not.toHaveBeenCalled()
})

test("a started Inspection and one already under way return their id", async () => {
	// started by the editor as a manual start
	const startedResponse = await postStart()
	expect(await startedResponse.json()).toEqual({ inspectionId: "inspection-1", isAlreadyUnderWay: false })
	expect(startSpy).toHaveBeenCalledWith({ topicId: "topic-1", trigger: "manual", startedByUserId: EDITOR_ID })

	// already under way
	startSpy.mockResolvedValue({ status: "underWay", inspectionId: "inspection-0" })
	expect(await (await postStart()).json()).toEqual({ inspectionId: "inspection-0", isAlreadyUnderWay: true })
})

test("each refusal returns its status and reason", async () => {
	// the refusals in the order the start asks them, with each status and body
	const refusalCases = [
		{ refusal: "planWithoutInspections", status: 403, body: { refusal: "planWithoutInspections" } },
		{ refusal: "repositoryPaused", status: 409, body: { refusal: "repositoryPaused" } },
		{ refusal: "switchedOff", status: 503, body: { refusal: "paused" } },
		{ refusal: "unchanged", status: 409, body: { refusal: "unchanged" } },
		{ refusal: "budgetSpent", status: 402, body: { refusal: "budgetSpent" } },
		{ refusal: "paused", status: 402, body: { refusal: "paused" } },
	] as const
	for (const refusalCase of refusalCases) {
		startSpy.mockResolvedValue({ status: "refused", refusal: refusalCase.refusal })
		const refusalResponse = await postStart()
		expect([refusalResponse.status, await refusalResponse.json()]).toEqual([refusalCase.status, refusalCase.body])
	}

	// 50 cents short
	startSpy.mockResolvedValue({ status: "refused", refusal: "short", shortCents: 50 })
	const shortResponse = await postStart()
	expect([shortResponse.status, await shortResponse.json()]).toEqual([402, { refusal: "short", shortCents: 50 }])
})

test("an estimate whose preview ends with no quote is unavailable, and nothing starts", async () => {
	// a large selection's preview outlasts the request's wait. the caller has a rate limit window of its own
	const previewSpy = spyOn(inspectionReadPreview, "previewInspectionReadOptions").mockResolvedValue(null)
	const estimateApp = toSignedInApp(inspectionsRoute, "estimate-editor")
	const estimatePath = "/topics/topic-1/inspections/estimate"
	const estimateResponse = await estimateApp.request(estimatePath, { method: "POST" })
	expect([estimateResponse.status, await estimateResponse.json()]).toEqual([
		409,
		{ error: "Inspection estimate unavailable." },
	])

	// a preview that throws an error is unavailable too
	previewSpy.mockRejectedValue(new Error("the preview workflow failed"))
	expect((await estimateApp.request(estimatePath, { method: "POST" })).status).toBe(409)

	// a client that polls is told that the preview still runs
	previewSpy.mockResolvedValue("pending")
	const pollRequestInit = { method: "POST", headers: { [PENDING_WAIT_HEADER]: "poll" } }
	const pendingResponse = await estimateApp.request(estimatePath, pollRequestInit)
	expect([pendingResponse.status, await pendingResponse.json()]).toEqual([202, { status: "pending" }])
	expect(previewSpy.mock.calls.at(-1)?.[2]).toMatchObject({ pendingWait: "poll" })

	// the preview was asked for the caller's next read and a full read. no Inspection started
	const previewOptions = { ownerFull: false, includeFullInspection: true }
	expect(previewSpy).toHaveBeenCalledWith("topic-1", "estimate-editor", previewOptions)
	expect(startSpy).not.toHaveBeenCalled()
})

test("an estimate and its start run on the chosen model, and an unknown model is refused", async () => {
	// estimate a full read on the chosen model
	stubEstimate()
	const chosenModelHeaders = { "X-Inspection-Full": "1", [INSPECTION_MODEL_HEADER]: READ_QUOTE.inspectionModel }
	const estimateResponse = await postInspectionRequest("model-editor", "/inspections/estimate", chosenModelHeaders)
	const inspectionPreview = (await estimateResponse.json()) as InspectionReadPreview
	expect(inspectionPreview).toMatchObject({ inspectionModel: READ_QUOTE.inspectionModel, estimateCents: 700 })
	const chosenRead = { ownerFull: true, chosenInspectionModel: READ_QUOTE.inspectionModel }
	expect(previewOptionsSpy.mock.calls.at(-1)?.[2]).toMatchObject({ ...chosenRead, includeFullInspection: true })

	// start with the estimate's confirmation, and expect the same read
	const confirmedHeaders = { ...chosenModelHeaders, "X-Inspection-Confirmation": inspectionPreview.confirmation }
	expect((await postInspectionRequest("model-editor", "/inspections", confirmedHeaders)).status).toBe(200)
	expect(previewSpy).toHaveBeenCalledWith("topic-1", "model-editor", chosenRead)
	expect(startSpy.mock.calls).toEqual([
		[{ topicId: "topic-1", trigger: "manual", startedByUserId: "model-editor", quote: READ_QUOTE }],
	])

	// refuse a model that no list offers, in both requests
	for (const inspectionsPath of ["/inspections/estimate", "/inspections"]) {
		const unknownModelResponse = await postInspectionRequest("model-editor", inspectionsPath, {
			[INSPECTION_MODEL_HEADER]: "gpt-1",
		})
		expect([unknownModelResponse.status, await unknownModelResponse.json()]).toEqual([
			400,
			{ error: "Choose an AI model from the list." },
		])
	}
	expect(startSpy).toHaveBeenCalledTimes(1)
})

test("an estimate asks for the plan of the person who would pay", async () => {
	// refuse the editor, who would pay on the platform's models, before the estimate's work
	stubEstimate()
	gateSpy.mockImplementation(async (_userId, capability) => capability !== "inspection:create")
	const refusedResponse = await postInspectionRequest("plan-editor", "/inspections/estimate")
	expect([refusedResponse.status, await refusedResponse.json()]).toEqual([403, { refusal: "planWithoutInspections" }])
	expect(gateSpy.mock.calls.at(-1)).toEqual(["plan-editor", "inspection:create"])
	expect(previewOptionsSpy).not.toHaveBeenCalled()

	// ask for the owner's plan if the owner's own key pays, and name no model of ours
	gateSpy.mockClear()
	gateSpy.mockResolvedValue(true)
	spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
	previewOptionsSpy.mockResolvedValue({ quote: { ...READ_QUOTE, payer: "customer" } })
	const ownerKeyResponse = await postInspectionRequest("plan-editor", "/inspections/estimate")
	expect(gateSpy.mock.calls.at(-1)).toEqual(["owner", "inspection:create"])
	expect(await ownerKeyResponse.json()).not.toHaveProperty("inspectionModel")
})

test("a start needs the confirmation of today's price, and a full read or a chosen model always needs one", async () => {
	// confirm the estimate of a teammate, and raise the price after it
	stubEstimate()
	const estimateResponse = await postInspectionRequest("price-editor", "/inspections/estimate")
	const { confirmation } = (await estimateResponse.json()) as InspectionReadPreview
	previewSpy.mockResolvedValue({ ...READ_QUOTE, estimateCents: 900 })
	const raisedPriceResponse = await postInspectionRequest("price-editor", "/inspections", {
		"X-Inspection-Confirmation": confirmation,
	})
	expect([raisedPriceResponse.status, await raisedPriceResponse.json()]).toEqual([
		409,
		{ error: "Inspect again to confirm the current cost estimate." },
	])

	// send another person's confirmation
	previewSpy.mockResolvedValue(READ_QUOTE)
	const otherPersonResponse = await postInspectionRequest("other-editor", "/inspections", {
		"X-Inspection-Confirmation": confirmation,
	})
	expect(otherPersonResponse.status).toBe(409)

	// ask for a full read and for another model without a confirmation
	const chosenReadHeaders: Record<string, string>[] = [
		{ "X-Inspection-Full": "1" },
		{ [INSPECTION_MODEL_HEADER]: READ_QUOTE.inspectionModel },
	]
	for (const headers of chosenReadHeaders) {
		expect((await postInspectionRequest("price-editor", "/inspections", headers)).status).toBe(409)
	}
	expect(startSpy).not.toHaveBeenCalled()
})

test("a workflow that cannot start asks to try again", async () => {
	startSpy.mockResolvedValue({ status: "unavailable" })
	const unavailableResponse = await postStart()
	expect(unavailableResponse.status).toBe(503)
	expect(await unavailableResponse.json()).toEqual({ error: expect.stringContaining("try again") })
})

test("a visitor, a missing Topic, and a refused editor stop nothing", async () => {
	// a visitor is unauthorized, and a missing Topic is not found
	expect((await inspectionsRoute.request("/topics/topic-1/inspections/stop", { method: "POST" })).status).toBe(401)
	isTopicFound = false
	expect((await postStop()).status).toBe(404)

	// the gate's refusal is forbidden
	isTopicFound = true
	gateSpy.mockResolvedValue(false)
	expect((await postStop()).status).toBe(404)
	gateSpy.mockResolvedValueOnce(true)
	expect((await postStop()).status).toBe(403)
	expect(stopSpy).not.toHaveBeenCalled()
})

test("a stop returns stopped, or idle with nothing running, and a failed stop asks to try again", async () => {
	// stopped, then idle
	expect(await (await postStop()).json()).toEqual({ status: "stopped" })
	expect(stopSpy).toHaveBeenCalledWith("topic-1")
	stopSpy.mockResolvedValue({ status: "idle" })
	expect(await (await postStop()).json()).toEqual({ status: "idle" })

	// a cancel that failed is reported
	const reportSpy = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	stopSpy.mockRejectedValue(new Error("temporal down"))
	const failedResponse = await postStop()
	expect(failedResponse.status).toBe(503)
	expect(reportSpy).toHaveBeenCalledWith(expect.any(Error), "inspection", { topicId: "topic-1", userId: EDITOR_ID })
})
