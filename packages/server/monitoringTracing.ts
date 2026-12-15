import { createHash } from "node:crypto"
// request tracing through Sentry: the traces sampler, a request's transaction, and the stage and query spans

import type { Span } from "@sentry/bun"
import * as Sentry from "@sentry/bun"

// Sentry's span type, so a caller can type a span without importing Sentry
export type { Span }

// the paths never traced: the health checks, which the platform and a monitor poll all day
const UNTRACED_PATHS = new Set(["/api/health", "/api/health/deep", "/api/health/ready"])

// the path prefixes never traced: the built assets, the docs site, and the screenshots the ui serves as files
const UNTRACED_PATH_PREFIXES = ["/assets/", "/docs", "/screenshots/"]

// the files at the site root that the api builds from the database, which are traced like any other request
const TRACED_ROOT_FILES = new Set(["/sitemap.xml", "/feed.xml", "/llms.txt", "/llms-full.txt"])

// the badge polls every open tab sends, the most frequent requests and the least varied
const BADGE_POLL_PATHS = new Set([
	"/api/badges",
	"/api/rooms/mention-count",
	"/api/note-badges",
	"/api/invites/topics/pending",
])

// how many times less often a badge poll is traced than any other request
const BADGE_POLL_SAMPLE_DIVISOR = 10

// what a sample rate is decided from: the span's name, which starts with a request's method and path, and the rate
type ToTracesSampleRateOptions = { spanName: string; tracesSampleRate: number }

/**
 * Returns the share of spans traced for a span's name. The health checks and the static files are never traced,
 * the badge polls are traced at a tenth of the rate, and every other span at the rate.
 */
export function toTracesSampleRate({ spanName, tracesSampleRate }: ToTracesSampleRateOptions): number {
	// a request's span is named by its method and its path, and any other span's name reads as a path of its own
	const path = spanName.slice(spanName.indexOf(" ") + 1)

	// the health checks, the static prefixes, and a file at the site root the api does not build are never traced
	const isRootFile = path.lastIndexOf("/") === 0 && path.includes(".")
	const isUntraced =
		UNTRACED_PATHS.has(path) ||
		UNTRACED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
		(isRootFile && !TRACED_ROOT_FILES.has(path))
	if (isUntraced) {
		return 0
	}

	// a badge poll is traced at a tenth of the rate, and anything else at the rate
	return BADGE_POLL_PATHS.has(path) ? tracesSampleRate / BADGE_POLL_SAMPLE_DIVISOR : tracesSampleRate
}

/**
 * Returns the span of the request running now, the one Sentry's Bun integration opened, or undefined if nothing is traced.
 */
export function readRequestSpan(): Span | undefined {
	const activeSpan = Sentry.getActiveSpan()
	return activeSpan ? Sentry.getRootSpan(activeSpan) : undefined
}

// the transaction to name, the request's method and route, and the measurements it ends with
type CompleteRequestTransactionOptions = {
	requestSpan: Span
	method: string
	route: string
	measurements: Record<string, { value: number; unit: "none" | "millisecond" }>
}

/**
 * Names a request's transaction by its route and attaches its measurements.
 */
export function completeRequestTransaction({
	requestSpan,
	method,
	route,
	measurements,
}: CompleteRequestTransactionOptions): void {
	// the route replaces the url in the name, so the name includes no id and no query string
	Sentry.updateSpanName(requestSpan, `${method} ${route}`)
	requestSpan.setAttributes({ "http.route": route, "sentry.source": "route" })

	// Sentry can query each measurement and alert on it per route
	for (const [measurementName, { value, unit }] of Object.entries(measurements)) {
		Sentry.setMeasurement(measurementName, value, unit, requestSpan)
	}
}

/**
 * Runs one stage of a traced request inside its own span, or just runs it if no request is traced.
 */
export function traceRequestStage<Result>(stageName: string, runStage: () => Result): Result {
	return Sentry.startSpan({ name: stageName, op: "function", onlyIfParent: true }, runStage)
}

/**
 * Starts the span of one database statement inside a request, under the stage that sent it or the request's own span,
 * and returns the call that ends it. The statement names the span, and its parameter values never reach it.
 */
export function startQuerySpan(statement: string, requestSpan: Span): () => void {
	// the active span is the parent if its root is the request's span, which a stage's span has and a Langfuse span never has
	const activeSpan = Sentry.getActiveSpan()
	const parentSpan = activeSpan && Sentry.getRootSpan(activeSpan) === requestSpan ? activeSpan : requestSpan
	const querySpan = Sentry.startInactiveSpan({
		name:
			statement
				.trim()
				.match(/^(select|insert|update|delete)\b/i)?.[1]
				?.toLowerCase() ?? "query",
		op: "db",
		attributes: { "db.system": "postgresql" },
		parentSpan,
	})
	return () => querySpan.end()
}

/** Attaches measured counts to the active isolated activity. */
export function recordInspectionMeasurements(inspectionMeasurements: Record<string, number>): void {
	// skip measurements outside a trace
	const activitySpan = Sentry.getActiveSpan()
	if (!activitySpan) {
		return
	}

	// attach nonnegative counts and durations without internal offsets
	for (const [measurementName, measurementValue] of Object.entries(inspectionMeasurements)) {
		if (
			measurementName !== "offset" &&
			/^[a-zA-Z_]{1,48}$/.test(measurementName) &&
			Number.isSafeInteger(measurementValue) &&
			measurementValue >= 0
		) {
			// attach the validated measurement to the activity span
			activitySpan.setAttribute(`inspection.${measurementName}`, measurementValue)
		}
	}
}

type WorkflowTimeline = {
	start: number
	end: number
	outcome: string

	// associate measured steps with the traces of related executions
	measurements?: Record<string, number>
	parentRunId?: string
	previousRunId?: string
	stages: { name: string; start: number; end: number; count: number; failed: number }[]
}

/** Reconstructs the workflow timeline after eviction, outside workflow code. */
export function traceWorkflowTimeline(runId: string, workflowType: string, workflowTimeline: WorkflowTimeline): void {
	if (!Sentry.isInitialized()) {
		return
	}
	Sentry.continueTrace(workflowContext(runId, workflowType), () => {
		// use the same opaque identifiers as the originating traces
		const workflowSpan = Sentry.startInactiveSpan({
			attributes: {
				"workflow.outcome": workflowTimeline.outcome,
				...(workflowTimeline.parentRunId && {
					"workflow.parent_trace_id": workflowHash(workflowTimeline.parentRunId).slice(0, 32),
				}),
				...(workflowTimeline.previousRunId && {
					"workflow.previous_trace_id": workflowHash(workflowTimeline.previousRunId).slice(0, 32),
				}),
			},
			name: workflowType,
			op: "workflow",
			startTime: workflowTimeline.start / 1000,
			forceTransaction: true,
		})
		// attach the stored inspection steps to the workflow root
		for (const [measurementName, measurementValue] of Object.entries(workflowTimeline.measurements ?? {})) {
			workflowSpan.setAttribute(`inspection.${measurementName}`, measurementValue)
		}

		for (const workflowStage of workflowTimeline.stages) {
			const stageSpan = Sentry.startInactiveSpan({
				parentSpan: workflowSpan,
				name: workflowStage.name,
				op: "workflow.stage",
				startTime: workflowStage.start / 1000,
				attributes: { count: workflowStage.count },
			})
			stageSpan.setStatus({ code: workflowStage.failed ? 2 : 1 })
			stageSpan.end(workflowStage.end / 1000)
		}
		workflowSpan.setStatus({ code: ["failed", "partial", "stopped"].includes(workflowTimeline.outcome) ? 2 : 1 })
		workflowSpan.end(workflowTimeline.end / 1000)
	})
}

export function traceActivity<ActivityResult>(
	runId: string,
	workflowType: string,
	activityType: string,
	attemptNumber: number,
	queueWaitMs: number,
	runActivity: () => Promise<ActivityResult>,
): Promise<ActivityResult> {
	if (!Sentry.isInitialized()) {
		return runActivity()
	}
	// count activity waits and retries even on unsampled traces
	try {
		const activityAttributes = { workflow: workflowType, activity: activityType }
		Sentry.metrics.distribution("activity.queue_wait", queueWaitMs, {
			unit: "millisecond",
			attributes: activityAttributes,
		})
		if (attemptNumber > 1) {
			Sentry.metrics.count("activity.retry", 1, { attributes: activityAttributes })
		}
	} catch {
		// keep activity execution independent of metric delivery
	}

	return Sentry.continueTrace(workflowContext(runId, workflowType), () =>
		Sentry.startSpan(
			{ name: workflowType, op: "workflow.attempt", attributes: { attempt: attemptNumber, queueWaitMs } },
			() => Sentry.startSpan({ name: activityType, op: "activity" }, runActivity),
		),
	)
}

// keep the workflow and activity attempts on one trace across worker eviction
export function workflowContext(runId: string, workflowType: string): { sentryTrace: string; baggage: undefined } {
	const runIdHash = workflowHash(runId)
	const traceSampleRate = Number(Bun.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1)
	const isSampled =
		workflowType === "runInspectionWorkflow" || Number.parseInt(runIdHash.slice(0, 8), 16) / 2 ** 32 < traceSampleRate
	return {
		baggage: undefined,
		sentryTrace: `${runIdHash.slice(0, 32)}-${runIdHash.slice(32, 48)}-${isSampled ? 1 : 0}`,
	}
}

function workflowHash(runId: string): string {
	return createHash("sha256").update(runId).digest("hex")
}

// keep health checks and badge rates independent of inbound context
export function resolveTraceSampleRate(
	spanName: string,
	defaultSampleRate: number,
	inheritSampleRate: (sampleRateValue: number) => number,
	httpRequest?: { method?: string; headers?: Record<string, string | undefined> },
): number {
	if (spanName === "runInspectionWorkflow") {
		return 1
	}
	const localSampleRate = toTracesSampleRate({ spanName: spanName, tracesSampleRate: defaultSampleRate })

	// sample external requests locally and let internal activities inherit the workflow trace
	const isHttpRequest = Boolean(httpRequest?.method) || /^(?:GET|HEAD|POST|PATCH|PUT|DELETE|OPTIONS) /.test(spanName)
	const requestHeaders = httpRequest?.headers
	const isSameOrigin =
		requestHeaders?.["sec-fetch-site"] === "same-origin" &&
		(requestHeaders.origin === undefined || requestHeaders.origin === "https://carlnotes.com")
	// inherit the trace decision only for trusted requests at the default rate
	return localSampleRate === defaultSampleRate && (!isHttpRequest || isSameOrigin)
		? inheritSampleRate(localSampleRate)
		: localSampleRate
}
