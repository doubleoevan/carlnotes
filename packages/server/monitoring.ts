// error monitoring through Sentry: its start, the error reports under their hourly limit, the threshold warnings, and
// the warnings

import type { ClientTelemetry } from "@carlnotes/contracts/clientTelemetry"
import { apiTraceTarget, safeReport } from "@carlnotes/contracts/telemetryPrivacy"
import { HOUR_MS } from "@carlnotes/contracts/time"
import * as Sentry from "@sentry/bun"
import { safeLogAttributes } from "./monitoringOperations"
import { redactEvent, redactTransaction, withoutUrlSecrets } from "./monitoringRedaction"
import {
	clearErrorReportWindows,
	decideErrorReport,
	ERROR_REPORTS_PER_WINDOW,
	finishWaitingReports,
	sendReport,
	toErrorReportKey,
} from "./monitoringReportLimits"
import { resolveTraceSampleRate } from "./monitoringTracing"

export { recordOperation } from "./monitoringOperations"

/**
 * Labels request errors with isolated client telemetry.
 */
export function withRequestTelemetry<Result>(properties: ClientTelemetry, run: () => Result): Result {
	// the SDK installs asynchronous isolation only when monitoring starts
	if (!Sentry.getClient()) {
		return run()
	}
	return Sentry.withIsolationScope((scope) => {
		// keep simultaneous requests from sharing their device tags
		scope.setTags(properties)
		return run()
	})
}

// the fraction of traces sampled when tracing is on. the environment can override it
const DEFAULT_TRACES_SAMPLE_RATE = 0.1

// how long a shutdown waits for pending reports to reach Sentry before giving up
const SHUTDOWN_FLUSH_MS = 2000

// how long a threshold alert stays quiet after it is sent, per condition, however long the condition lasts
const THRESHOLD_ALERT_QUIET_MS = HOUR_MS

// when each condition last sent its alert from this process. each replica sends its own warning for a condition,
// and the condition's fingerprint groups the replicas' warnings in one Sentry issue
const thresholdAlertSentAt = new Map<string, number>()

/**
 * Starts error monitoring in production when `SENTRY_DSN` is set, and no-ops everywhere else.
 */
export function startMonitoring(): void {
	// no dsn means no monitoring, which is the self-hosted default
	if (!Bun.env.SENTRY_DSN) {
		return
	}

	// the sentry quota is shared across environments, so only production reports its errors
	const environment = Bun.env.DOPPLER_ENVIRONMENT ?? "dev"
	if (environment !== "prd") {
		return
	}

	// sample each request by its path, redact content from errors and transactions alike,
	// and keep personal data off by default
	const tracesSampleRate = Number(Bun.env.SENTRY_TRACES_SAMPLE_RATE ?? DEFAULT_TRACES_SAMPLE_RATE)
	Sentry.init({
		dsn: Bun.env.SENTRY_DSN,

		tracePropagationTargets: [apiTraceTarget],
		environment,
		release: toSentryRelease(Bun.env),
		tracesSampler: (samplingContext) =>
			resolveTraceSampleRate(
				samplingContext.name,
				tracesSampleRate,
				samplingContext.inheritOrSampleWith.bind(samplingContext),
				samplingContext.normalizedRequest,
			),
		dataCollection: {
			userInfo: false,
			cookies: false,
			httpHeaders: false,
			httpBodies: [],
			urlQueryParams: false,
			genAI: { inputs: false, outputs: false },
			databaseQueryData: false,
			stackFrameVariables: false,
		},

		// restrict SDK logs to sanitized operation records
		beforeSendLog: (sentryLog) =>
			sentryLog.message === "operation"
				? { ...sentryLog, attributes: safeLogAttributes(sentryLog.attributes ?? {}) }
				: null,
		beforeSend: (monitoringEvent) => safeReport(redactEvent(monitoringEvent)),
		// a streamed trace skips beforeSendTransaction, so traces send whole, as transactions
		traceLifecycle: "static",
		beforeSendTransaction: (monitoringEvent) => safeReport(redactTransaction(monitoringEvent)),
		// model calls are traced in Langfuse alone, so Sentry's AI SDK integration is left out
		integrations: (defaultIntegrations) => defaultIntegrations.filter((integration) => integration.name !== "VercelAI"),
		// a console call is never sent as a breadcrumb, and an outgoing request's breadcrumb loses the secrets in its url
		beforeBreadcrumb: (breadcrumb) =>
			breadcrumb.category === "console" ? null : { ...breadcrumb, data: withoutUrlSecrets(breadcrumb.data) },
	})
}

/**
 * Returns whether Sentry started in this process, which it does only in production with a key.
 */
export function isMonitoringStarted(): boolean {
	return Sentry.isInitialized()
}

/**
 * Returns the release a report is tagged with: SENTRY_RELEASE, or the commit SHA Northflank deployed, or none.
 */
export function toSentryRelease(env: Record<string, string | undefined>): string | undefined {
	return env.SENTRY_RELEASE || env.NF_DEPLOYMENT_SHA || undefined
}

// the pipeline stages that report a failure, named so Sentry can group them the way the pipeline reads
const reportedStages = [
	"ingest",
	"embed-filter",
	"fetch",
	"score",
	"object-storage",
	"scan-report",
	"scheduled-scan",
	"manual-scan",
	"first-scan",
	"source-screen",
	"email",
	"push",
	"podcast-episode",
	"topic-video",
	"topic-image",
	"inspection",
	"unchecked-image",
	"chat",
	"updates",
	"prompt-registry",
	"billing",
	"auth",
	"page-render",
	"api-route",
	"database",
	"startup",
	"worker",
	"dashboard",
	"job",
] as const

// one of the stages above
export type ReportedStage = (typeof reportedStages)[number]

/**
 * Returns what a log line may say about a failed call: its name, its message, and the status a model call's error
 * has. A model call's error also holds the request it sent, which is the user's chat text, and that never reaches a log.
 */
export function toLoggableError(error: unknown): string {
	if (!(error instanceof Error)) {
		return String(error)
	}
	// a model call's error names the status the proxy answered
	const { statusCode } = error as { statusCode?: unknown }
	return typeof statusCode === "number"
		? `${error.name}: ${error.message} (${statusCode})`
		: `${error.name}: ${error.message}`
}

/**
 * Reports a handled failure by its error's name alone, for an error whose message may quote private text, such as a
 * line of a repository's code or a link in its README.
 */
export function reportErrorName(error: unknown, stage: ReportedStage, extra?: Record<string, string>): void {
	const errorName = error instanceof Error ? error.name : typeof error
	reportError(new Error(`${errorName} in the ${stage} stage`), stage, extra)
}

/**
 * Reports a failure the caller is already handling, so a failure that never throws an error is still visible.
 */
export function reportError(error: unknown, stage: ReportedStage, extra?: Record<string, string>): void {
	// decide from the error's window, and send the skipped count with the report that reopens a window
	const errorReportKey = toErrorReportKey(stage, error)
	const errorReportDecision = decideErrorReport({ key: errorReportKey })
	if (!errorReportDecision.isSent) {
		return
	}

	// send the report, with the skipped count if the previous hour skipped any
	const reportedExtra =
		errorReportDecision.skippedCount > 0
			? { ...extra, skippedReportCount: String(errorReportDecision.skippedCount) }
			: extra
	sendReport({
		reportKey: `error:${errorReportKey}`,
		send: () => Sentry.captureException(error, { tags: { stage }, extra: reportedExtra }),
	})

	// the report that reaches the hour's limit also warns that the stage's error is looping. the ten reports alone stay
	// under an error rate alert, and the alert on threshold warnings hears this one
	if (errorReportDecision.isLimitReached) {
		reportThresholdCrossing({
			condition: "error-loop",
			message: "one stage's error repeated to the hourly report limit",
			values: { sentReportCount: ERROR_REPORTS_PER_WINDOW },
			stage,
		})
	}
}

/**
 * Forgets what this process has reported: each error's window and when each condition last sent its alert.
 */
export function clearReportHistory(): void {
	clearErrorReportWindows()
	thresholdAlertSentAt.clear()
}

// a gauge that crossed its threshold: the condition that names its issue, the message, the measured values, and, for
// a looping error, the stage that reported it, which has an hour of its own
export type ThresholdCrossing = {
	condition: string
	message: string
	values: Record<string, number | null>
	stage?: ReportedStage
}

/**
 * Sends one Sentry warning for a crossed threshold, grouped as its condition's own issue and tagged for the alert rule,
 * at most once an hour per condition. Returns whether this process's own hour let the warning through, which a process
 * that takes a slot then sends only if the warning takes its condition's slot.
 */
export function reportThresholdCrossing(thresholdCrossing: ThresholdCrossing, now = Date.now()): boolean {
	// a condition that alerted within the hour stays quiet, so an hour of waiting requests sends one warning, not sixty.
	// a condition with a stage is quiet for that stage alone
	const { condition, stage } = thresholdCrossing
	const alertKey = stage ? `${condition}:${stage}` : condition
	const sentAt = thresholdAlertSentAt.get(alertKey)
	if (sentAt !== undefined && now - sentAt < THRESHOLD_ALERT_QUIET_MS) {
		return false
	}
	thresholdAlertSentAt.set(alertKey, now)
	sendReport({
		reportKey: `condition:${alertKey}`,
		send: () => Sentry.captureMessage(thresholdCrossing.message, toThresholdCaptureContext(thresholdCrossing)),
	})
	return true
}

/**
 * Returns how a threshold warning is sent: its level, the fingerprint that groups it by condition,
 * the tags an alert rule matches, and the measured values.
 */
export function toThresholdCaptureContext({ condition, values, stage }: ThresholdCrossing): {
	level: "warning"
	fingerprint: string[]
	tags: Record<string, string>
	extra: Record<string, number | null>
} {
	return {
		level: "warning",
		fingerprint: ["performance", condition],
		tags: { alert: "performance", condition, ...(stage ? { stage } : {}) },
		extra: values,
	}
}

/**
 * Flushes pending reports before a short-lived process exits. Safe to call whether the monitoring started or not.
 */
export async function shutdownMonitoring(): Promise<void> {
	// a report still waiting on its slot is sent or dropped first, so the flush includes it
	await finishWaitingReports()

	// a flush failure must never flip the outcome the run earned
	try {
		await Sentry.flush(SHUTDOWN_FLUSH_MS)
	} catch {
		console.error("monitoring shutdown failed")
	}
}

// the error that stops the process, the stage it is reported under, and the line logged before it
type ExitOnFatalErrorOptions = { error: unknown; stage: ReportedStage; message: string }

/**
 * Logs and reports an error that stops the process, waits for the report to send, and exits with code 1.
 */
export async function exitOnFatalError({
	error: fatalError,
	stage: failureStage,
	message: fatalErrorMessage,
}: ExitOnFatalErrorOptions): Promise<void> {
	console.error(fatalErrorMessage)
	reportError(fatalError, failureStage)
	await shutdownMonitoring()
	process.exit(1)
}

/** Reports a physical attempt without the general error throttle. */
export function captureActivityFailure(error: unknown, activity: string, attempt?: number): void {
	if (!isMonitoringStarted()) {
		return
	}
	try {
		// give each physical attempt an independent exception identity.
		const event = new Error(error instanceof Error ? error.message : "Activity failed")
		if (error instanceof Error) {
			event.stack = error.stack
		}
		// keep identical attempts distinct through SDK deduplication. The send filter removes the nonce.
		Sentry.captureException(event, {
			fingerprint: [crypto.randomUUID()],
			tags: { stage: "worker", operation: activity, attempt },
		})
	} catch {
		// Monitoring must never replace the original failure.
	}
}

/** Reports a cache miss that leaves the durable result intact. */
export function warnCheckpointFailure(): void {
	reportWarning("Inspection checkpoint save failed")
}

/**
 * Logs a warning with its fields and sends it to Sentry as a warning. A field names an id or a step, never a path.
 */
export function reportWarning(warningMessage: string, warningFields?: Record<string, string>): void {
	// log the warning, and send it to Sentry if monitoring started
	console.warn(warningMessage, ...(warningFields ? [warningFields] : []))
	if (isMonitoringStarted()) {
		try {
			Sentry.captureMessage(warningMessage, { level: "warning", extra: warningFields })
		} catch {
			// leave the caller running
		}
	}
}

/** Sends the terminal signal separately from individual attempt errors. */
export function captureInspectionEnding({
	kind,
	reason,
	dollars,
}: {
	kind: string
	reason: string
	dollars: number
}): void {
	if (!isMonitoringStarted()) {
		return
	}
	try {
		Sentry.captureMessage("Inspection ended with an error", {
			level: "error",
			tags: { stage: "inspection", kind, reason },
			extra: { dollars },
		})
	} catch {
		// preserve publication even if the transport rejects the event.
	}
}
