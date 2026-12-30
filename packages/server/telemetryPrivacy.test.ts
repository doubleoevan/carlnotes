import { expect, test } from "bun:test"
import { safeProperties, safeReport } from "@carlnotes/contracts/telemetryPrivacy"
import { safeLogAttributes } from "./monitoringOperations"
import { resolveTraceSampleRate } from "./monitoringTracing"

test("nested SDK context, error content and console lines cannot escape", () => {
	const unsafeEvent = {
		message: "secret",
		exception: {
			values: [
				{ value: "secret", stacktrace: { frames: [{ filename: "/secret.ts", function: "secret", lineno: 2 }] } },
			],
		},
		spans: [{ description: "SELECT secret", data: { code: "secret" } }],
		request: { headers: { authorization: "secret" } },
		extra: { unknown: "secret" },
	}
	expect(JSON.stringify(safeReport(unsafeEvent))).not.toContain("secret")
	expect(safeLogAttributes({ ...unsafeEvent, operation: "search_run", durationMs: 12 })).toEqual({
		operation: "search_run",
		durationMs: 12,
	})
	expect(safeProperties({ query: "secret", kind: "a@b.com", file: "/secret", count: 0 })).toEqual({ count: 0 })
})

test("Topic Memory measurements keep numeric usage and drop chat content", () => {
	// pass the measurements through the actual product event filter
	const chatMeasurements = {
		topicMemoryCount: 2,
		topicMemorySearchCount: 1,
		topicMemoryReadMs: 7,
		isTopicMemoryReadUnavailable: false,
		embeddingTokens: 11,
	}
	expect(
		safeProperties({
			...chatMeasurements,
			query: "private",
			notes: "private",
			reference: "private",
			tokens: "private",
		}),
	).toEqual(chatMeasurements)
	// refuse free text and invalid measurements under the same field name
	for (const invalidEmbeddingTokenCount of ["private", -1, Infinity, NaN]) {
		expect(safeProperties({ embeddingTokens: invalidEmbeddingTokenCount })).toEqual({})
	}
})

test("attempts on another queue use the same opaque trace and sampling bit", async () => {
	const { workflowContext } = await import("./monitoringTracing")
	const inspectionTraceContext = workflowContext("secret", "runInspectionWorkflow")
	expect(inspectionTraceContext.sentryTrace).toMatch(/^[0-9a-f]{32}-[0-9a-f]{16}-1$/)
	expect(workflowContext("secret", "runInspectionWorkflow")).toEqual(inspectionTraceContext)
	expect(workflowContext("other", "runInspectionWorkflow")).not.toEqual(inspectionTraceContext)
})

test("the safe report preserves stage names, native bundles and performance grouping", () => {
	// keep only worker-owned identifiers, never database text
	const sanitizedEvent = safeReport({
		transaction: "processAttachment",
		tags: { alert: "performance", condition: "queue-depth" },
		extra: { count: 2, details: "private" },
		spans: [
			{ op: "workflow.stage", description: "readInspectionCommit" },
			{ op: "db", description: "private" },
		],
		exception: { values: [{ stacktrace: { frames: [{ filename: "app:///main.jsbundle", function: "private" }] } }] },
	})
	expect(sanitizedEvent).toMatchObject({
		transaction: "processAttachment",
		fingerprint: ["performance", "queue-depth"],
		extra: { count: 2 },
		spans: [{ description: "readInspectionCommit" }, { description: "operation" }],
	})
	expect(JSON.stringify(sanitizedEvent)).toContain("app:///main.jsbundle")
	expect(JSON.stringify(sanitizedEvent)).not.toContain("private")
})

test("native context keeps known model codes and OS names with and without a trace", () => {
	// reject personal names and arbitrary device fields at the final send boundary
	const traceContext = { trace_id: "0123456789abcdef0123456789abcdef" }
	const deviceContext = { model: "iPhone 18 Pro", os: "iOS", id: "private", name: "private" }
	const sanitizedDeviceEvent = safeReport({ contexts: { trace: traceContext, device: deviceContext } })
	expect<unknown>(sanitizedDeviceEvent.contexts).toEqual({
		trace: { ...traceContext, data: {} },
		device: { model: "iPhone 18 Pro", os: "iOS" },
	})

	// retain the safe fields alone on a standalone crash
	const androidDevice = { model: "Pixel 9 Pro", os: "Android" }
	expect(safeReport({ contexts: { device: androidDevice } })).toEqual({ contexts: { device: androidDevice } })
	expect<unknown>(safeReport({ contexts: { device: { model: "private phone", os: "private" } } })).toEqual({})
})

test("a native crash keeps the fixed app release, display timing and route shape", () => {
	// require a version to resolve a native bundle
	const sanitizedEvent = safeReport({
		transaction: "/teams/private/chat",
		release: "com.carlnotes.app@1.2.3+45",
		measurements: { time_to_initial_display: { value: 340, unit: "millisecond" } },
	})
	expect(sanitizedEvent.transaction).toBe("/teams/:teamId/chat")
	expect(sanitizedEvent.release).toBe("com.carlnotes.app@1.2.3+45")
	expect(sanitizedEvent.measurements.time_to_initial_display.value).toBe(340)
})

// capture both activations on one opaque trace with an in-memory transport
const TRACE_PROBE = `
import * as Sentry from "@sentry/bun"
import {traceWorkflowTimeline,traceActivity,recordInspectionMeasurements,startQuerySpan} from "./monitoringTracing"
import {safeReport} from "@carlnotes/contracts/telemetryPrivacy"
import {recordOperation,safeLogAttributes} from "./monitoringOperations"
const sent=[]
Sentry.init({
 dsn:"https://public@127.0.0.1:9/1",
 transport:()=>({send:async(env)=>{sent.push(...env[1]);return {statusCode:200}},flush:async()=>true}),
 tracesSampler:(ctx)=>ctx.inheritOrSampleWith(0),traceLifecycle:"static",
 beforeSend:safeReport,beforeSendTransaction:safeReport,
 beforeSendLog:log=>log.message==="operation"?{...log,attributes:safeLogAttributes(log.attributes??{})}:null
})

// start the activity with a private run ID
const end=Date.now()
const id="sensitive"
await traceActivity(id,"runInspectionWorkflow","readInspectionCommit",1,88,async()=>{
 // attach measured values and a query with private text
 recordInspectionMeasurements({filesParsed:0,peakResidentBytes:67108864})
 startQuerySpan("select sensitive where id = $1",Sentry.getRootSpan(Sentry.getActiveSpan()))()

 // exercise log filtering and exception redaction together
 Sentry.logger.info("operation",{operation:"work",outcome:"succeeded",durationMs:1,query:id})
 Sentry.logger.info(id)
 Sentry.captureException(new Error(id))
})

// send one bounded operation and reject raw URLs, arbitrary outcomes and invalid durations
recordOperation("page_render","succeeded",12)
recordOperation("/topics/"+id,"failed",12)
recordOperation("api_request",id,1)
recordOperation("invalidDuration","succeeded",NaN)

// count a retry even when the workflow trace is unsampled
await traceActivity("retry","screenSourceWorkflow","screenSource",2,25,async()=>{})

// finish the workflow and flush both traces into the test transport
traceWorkflowTimeline(id,"runInspectionWorkflow",{start:end-500,end,outcome:"failed",parentRunId:id+"-parent",previousRunId:id+"-prior",stages:[{name:"readInspectionCommit",start:end-400,end:end-50,count:1,failed:1}]})
await Sentry.flush(1000)

// return only assertions about the outbound envelopes
const raw=JSON.stringify(sent)
const types=sent.map(([header])=>header.type)
console.log(JSON.stringify({types,links:raw.includes("workflow.parent_trace_id")&&raw.includes("workflow.previous_trace_id")&&raw.includes("workflow.outcome"),retry:raw.includes("activity.retry")&&raw.includes("activity.queue_wait"),hasOperation:raw.includes("operation.count")&&raw.includes("operation.duration")&&raw.includes("page_render"),invalidDuration:raw.includes("invalidDuration"),privateContent:raw.includes(id), memory:raw.includes("67108864"), stage:raw.includes("readInspectionCommit"),query:raw.includes("select"), traces:new Set(sent.flatMap(([,event])=>event.contexts?.trace?.trace_id?[event.contexts.trace.trace_id]:[])).size}))
process.exit(0)
`

test("a forced Inspection trace carries linked worker stages, safe logs, database operations, errors and bytes", () => {
	const traceProbeResult = Bun.spawnSync([process.execPath, "-e", TRACE_PROBE], {
		cwd: import.meta.dir,
		env: { PATH: process.env.PATH, SENTRY_TRACES_SAMPLE_RATE: "0" },
	})
	expect(traceProbeResult.exitCode).toBe(0)
	const traceProbeReport = JSON.parse(traceProbeResult.stdout.toString().trim())
	expect(traceProbeReport).toMatchObject({ privateContent: false, memory: true, stage: true, query: true, traces: 1 })

	// check the independent metrics and sanitized relationships
	expect(traceProbeReport).toMatchObject({ links: true, retry: true, hasOperation: true, invalidDuration: false })
	expect(traceProbeReport.types).toContain("log")
	expect(traceProbeReport.types).toContain("event")
	expect(traceProbeReport.types.filter((envelopeType: string) => envelopeType === "transaction")).toHaveLength(2)
})

test("a browser frame keeps the release debug ID and coordinates without the script URL", () => {
	const debugId = "aaec03b2-1dc8-4f29-83f4-99c1649ea78e"
	const scriptFilename = "https://carlnotes.com/assets/private-name-abc12345.js"
	const sanitizedEvent = safeReport({
		debug_meta: {
			images: [
				{ type: "sourcemap", debug_id: debugId, code_file: scriptFilename },
				{ type: "sourcemap", debug_id: "private", code_file: "private" },
			],
		},
		exception: {
			values: [
				{
					stacktrace: {
						frames: [
							{ filename: scriptFilename, function: "private", lineno: 9, colno: 5 },
							{ filename: "https://private/secret-privateName.js" },
						],
					},
				},
			],
		},
	})
	expect(sanitizedEvent.debug_meta.images).toEqual([
		{ type: "sourcemap", debug_id: debugId, code_file: `${debugId}.js` },
	])
	expect<unknown>(sanitizedEvent.exception.values[0]?.stacktrace.frames).toEqual([
		{ filename: `${debugId}.js`, lineno: 9, colno: 5 },
		{},
	])
	expect(JSON.stringify(sanitizedEvent)).not.toContain("private")
})

test("only a same-origin request can inherit a browser decision and the route exclusions still apply", () => {
	const inheritSampleRate = (): number => 1
	const requestHeaders = { "sec-fetch-site": "same-origin" }
	expect(resolveTraceSampleRate("GET /api/topics", 0.2, inheritSampleRate, { headers: requestHeaders })).toBe(1)
	for (const [spanName, sampleRateValue] of [
		["GET /api/health", 0],
		["GET /assets/app.js", 0],
		["GET /api/badges", 0.02],
	] as const) {
		expect(resolveTraceSampleRate(spanName, 0.2, inheritSampleRate, { headers: requestHeaders })).toBe(sampleRateValue)
	}
	expect(resolveTraceSampleRate("GET /api/topics", 0.2, inheritSampleRate)).toBe(0.2)
	expect(
		resolveTraceSampleRate("POST /api/topics", 0.2, inheritSampleRate, {
			headers: { ...requestHeaders, origin: "https://external.example" },
		}),
	).toBe(0.2)
	expect(resolveTraceSampleRate("runInspectionWorkflow", 0.2, () => 0)).toBe(1)
})

// exercise the SDK's Bun server instrumentation with overlapping local requests
const REQUEST_PROBE = `
 import * as Sentry from "@sentry/bun"
 import {safeReport} from "@carlnotes/contracts/telemetryPrivacy"
 import {redactTransaction} from "./monitoringRedaction"
 import {resolveTraceSampleRate} from "./monitoringTracing"
 import {completeRequestTransaction,readRequestSpan,traceRequestStage,startQuerySpan} from "./monitoringTracing"
 const sent=[]
 Sentry.init({dsn:"https://public@127.0.0.1:9/1",
  transport:()=>({send:async(env)=>{sent.push(env);return {statusCode:200}},flush:async()=>true}),
  dataCollection:{httpHeaders:false,cookies:false,urlQueryParams:false},
  traceLifecycle:"static",tracesSampler:ctx=>resolveTraceSampleRate(ctx.name,1,ctx.inheritOrSampleWith.bind(ctx),ctx.normalizedRequest),
  beforeSend:safeReport,beforeSendTransaction:e=>safeReport(redactTransaction(e))})

 // open a loopback server with request tracing
 const server=Bun.serve({hostname:"127.0.0.1",port:0,async fetch(){
  const span=readRequestSpan()
  if(!span)return new Response("none")

  // run one query under each concurrent feed and topic stage
  await Promise.all(["topic_feed.sections","topic_feed.data","topic_feed.assemble","topic_feed.favicons","topic_page.gate","topic_page.reads"].map(stage=>traceRequestStage(stage,async()=>{
   const finish=startQuerySpan("SELECT 'privateMarker'",span)
   await Bun.sleep(2)
   finish()
  })))

  // close the request under a route pattern and return its trace ID
  completeRequestTransaction({requestSpan:span,method:"GET",route:"/api/topics/:id",measurements:{"db.query_count":{value:6,unit:"none"}}})
  return new Response(span.spanContext().traceId)
 }})
 try{
  // send two valid trace headers and a malformed one concurrently
  const requestProcess=Bun.spawn([process.execPath,"-e",'await Promise.all(["a".repeat(32),"b".repeat(32),"invalid"].map(async id=>(await fetch(process.argv[1],{headers:{"sentry-trace":id+"-"+"1".repeat(16)+"-1","baggage":"sentry-transaction=privateMarker","cookie":"privateMarker"}})).text()))', server.url+"api/topics/privateMarker?q=privateMarker"])
  await requestProcess.exited

  // inherit an unsampled first-party parent with header export disabled
  const unsampled=Bun.spawn([process.execPath,"-e",'const reply=await fetch(process.argv[1],{headers:{"sentry-trace":"c".repeat(32)+"-"+"1".repeat(16)+"-0","sec-fetch-site":"same-origin",origin:"https://carlnotes.com"}}); if(!reply.ok || await reply.text()!=="c".repeat(32))throw Error("missing unsampled trace")',server.url+"api/topics/privateMarker"])
  if(await unsampled.exited!==0)throw Error("request failed")

  // flush all envelopes before inspecting their payloads
  await Sentry.flush(1200)
  console.log(JSON.stringify(sent.flatMap(env=>env[1].map(item=>item[1]))))
 }finally{server.stop(true);await Sentry.close(500)}
`
test("concurrent Bun requests retain their own trace, sanitized route and stage parents", () => {
	// run the SDK probe in a separate process
	const requestProbeResult = Bun.spawnSync([process.execPath, "-e", REQUEST_PROBE], {
		cwd: import.meta.dir,
		env: { PATH: process.env.PATH },
	})

	// check the complete output for private input before decoding it
	expect(requestProbeResult.exitCode).toBe(0)
	const serializedEnvelopes = requestProbeResult.stdout.toString()
	expect(serializedEnvelopes).not.toContain("privateMarker")
	// exclude the SDK report of the intentionally unsampled request
	const capturedTransactions = JSON.parse(serializedEnvelopes).filter(
		(capturedEvent: { type?: string }) => capturedEvent.type === "transaction",
	)
	expect(capturedTransactions).toHaveLength(3)

	// collect the trace IDs and verify the route and query count
	const capturedTraceIds = new Set<string>()
	for (const capturedTransaction of capturedTransactions) {
		expect(capturedTransaction.transaction).toBe("/api/topics/:id")
		expect(capturedTransaction.measurements["db.query_count"].value).toBe(6)
		capturedTraceIds.add(capturedTransaction.contexts.trace.trace_id)

		// compare the parent of each query with the surrounding stages
		const stageSpanIds = new Set<string>()
		const queryParentSpanIds = new Set<string>()
		for (const capturedSpan of capturedTransaction.spans) {
			if (capturedSpan.op === "db") {
				// keep the database operation and its parent
				expect(capturedSpan.description).toBe("select")
				expect(capturedSpan.data["db.system"]).toBe("postgresql")
				queryParentSpanIds.add(capturedSpan.parent_span_id)
			} else {
				// collect the named stage spans for this request
				expect(capturedSpan.description).toMatch(/^topic_(feed|page)\./)
				stageSpanIds.add(capturedSpan.span_id)
			}
		}

		// verify a distinct query parent for each parallel stage
		expect(stageSpanIds.size).toBe(6)
		expect(queryParentSpanIds).toEqual(stageSpanIds)
	}

	// retain both valid parents and replace the invalid trace ID
	expect(capturedTraceIds.size).toBe(3)
	expect(capturedTraceIds.has("a".repeat(32))).toBe(true)
	expect(capturedTraceIds.has("b".repeat(32))).toBe(true)
	expect(capturedTraceIds.has("invalid")).toBe(false)
	expect(capturedTraceIds.has("c".repeat(32))).toBe(false)
}, 15000)

test("worker transport keeps each attempt, first-party frames and the terminal event without customer input", () => {
	// collect actual SDK envelopes without sending them to a network endpoint.
	const probe = Bun.spawnSync(
		[
			process.execPath,
			"-e",
			`
        import * as Sentry from "@sentry/bun"
        import {safeReport} from "@carlnotes/contracts/telemetryPrivacy"
        import {redactEvent} from "./monitoringRedaction"
        import {captureActivityFailure,captureInspectionEnding} from "./monitoring"
        import {traceActivity} from "./monitoringTracing"
        const events=[]
        Sentry.init({dsn:"https://public@127.0.0.1:9/1",traceLifecycle:"static",tracesSampler:ctx=>ctx.inheritOrSampleWith(0),
            beforeSend:event=>safeReport(redactEvent(event)),beforeSendTransaction:safeReport,
            transport:()=>({send:async envelope=>{events.push(...envelope[1].map(([,payload])=>payload));return {statusCode:200}},flush:async()=>true})})
        const error=new Error("Object storage returned HTTP 503 customerMarker/private.ts sk-secretMarker")
        error.stack=error.message+"\\n    at uploadAttachment (/private/customerMarker/packages/db/store.ts:9:14)\\n    at customerMarker (/customerMarker/src/file.ts:3:10)"
        Sentry.setExtra("prompt","customerMarker source text")
        Sentry.addBreadcrumb({category:"storage",data:{operation:"write",status:503,attempt:1,delay:125,key:"customerMarker"}})
        for (const attempt of [1,2,3]) {
            await traceActivity("run","runInspectionWorkflow","findInspectionFindingsActivity",attempt,0,async()=>{
                if(attempt<3)captureActivityFailure(error,"findInspectionFindingsActivity",attempt)
            })
        }
        captureInspectionEnding({kind:"performance",reason:"outage",dollars:32.07})
        await Sentry.flush(2000)
        console.log(JSON.stringify(events))
        await Sentry.close(500)
    `,
		],
		{ cwd: import.meta.dir, env: { PATH: process.env.PATH } },
	)
	const serialized = probe.stdout.toString()
	expect(probe.exitCode).toBe(0)
	expect(serialized).not.toMatch(/customerMarker|secretMarker|private\.ts|source text/)
	const events = JSON.parse(serialized) as {
		exception?: object
		tags?: { attempt?: number }
		message?: string
		contexts?: { trace?: { trace_id?: string } }
	}[]
	// preserve each failed attempt under the active trace.
	const errorEvents = events.filter((event) => event.exception && event.tags?.attempt)
	expect(errorEvents).toHaveLength(2)
	expect(new Set(errorEvents.map((event) => event.contexts?.trace?.trace_id)).size).toBe(1)
	expect(errorEvents[0]?.contexts?.trace?.trace_id).toBeDefined()
	// Inspect the outbound frames and terminal message.
	expect(serialized).toContain("Object storage returned HTTP 503")
	expect(serialized).toContain("store.ts")
	expect(serialized).toContain("uploadAttachment")
	expect(serialized).toContain("storage retry")
	expect(events.filter((event) => event.message === "Inspection ended with an error")).toMatchObject([
		{ tags: { kind: "performance", reason: "outage" }, extra: { dollars: 32.07 } },
	])
})

test("storage breadcrumbs retain finite numbers and never coerce malformed values", () => {
	const retryDetails = { operation: "read", status: "network", attempt: 1, delay: 0 }
	const valid = { category: "storage", data: retryDetails, message: "storage retry" }
	const invalid = [
		{ attempt: null },
		{ delay: undefined },
		{ attempt: Symbol() },
		{ delay: Infinity },
		{ status: NaN },
		{ operation: { toString: null } },
	]
	const breadcrumbs = [
		valid,
		...invalid.map((fields) => ({ category: "storage", data: { ...retryDetails, ...fields } })),
	]
	expect(safeReport({ breadcrumbs }).breadcrumbs).toEqual([valid])
})

test("Sentry measurements keep zero and drop missing or non-finite observations", () => {
	const measurements = {
		"pool.total": { value: 0, unit: "none" },
		"pool.waiting": { value: null },
		"pool.idle": { value: Symbol() },
		"event_loop.lag": { value: Infinity },
		"db.query_count": { value: "2" },
	}
	expect<unknown>(safeReport({ measurements }).measurements).toEqual({ "pool.total": measurements["pool.total"] })
})
