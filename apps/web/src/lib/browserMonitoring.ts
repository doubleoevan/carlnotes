import { toReportedPath } from "@carlnotes/contracts/reportedPath"
import { apiTraceTarget, safeReport } from "@carlnotes/contracts/telemetryPrivacy"
import { isEmbedPath } from "@carlnotes/contracts/topicWidgets"

let pendingRouteFaults: unknown[] | undefined
let recordActionSpan: ((browserActionName: string) => void) | undefined
/** Attaches the control to an active navigation without capturing its label or properties. */
export function recordBrowserAction(browserActionName: string): void {
	if (recordActionSpan && /^(?:visit_|social_|chat_|home_)[a-z_]+$/.test(browserActionName)) {
		try {
			recordActionSpan(browserActionName)
		} catch {
			// keep product actions working when tracing is unavailable
		}
	}
}

// keep the active client callback available after startup
let captureRouteFault: ((routeError: unknown) => void) | undefined
/** Queues route faults during startup and forwards them once the browser client loads. */
export function reportRouteFault(routeError: unknown): void {
	// queue up to ten faults while the browser client loads
	if (pendingRouteFaults && pendingRouteFaults.length < 10) {
		pendingRouteFaults.push(routeError)
	} else {
		captureRouteFault?.(routeError)
	}
}

/** Keeps the browser SDK out of embedded documents and previews. */
export async function startBrowserMonitoring(
	pageUrl: URL,
	sentryDsn: string | undefined,
	isProduction: boolean,
	loadMonitoringSdk: () => Promise<typeof import("@sentry/browser")> = () => import("@sentry/browser"),
): Promise<void> {
	if (!isProduction || !sentryDsn || pageUrl.origin !== "https://carlnotes.com" || isEmbedPath(pageUrl.pathname)) {
		return
	}
	try {
		// limit automatic collection to faults and navigation
		pendingRouteFaults = []
		const monitoringSdk = await loadMonitoringSdk()
		monitoringSdk.init({
			dsn: sentryDsn,
			environment: "prd",
			release: import.meta.env?.VITE_SENTRY_RELEASE,
			tracesSampleRate: Number(import.meta.env?.VITE_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
			tracePropagationTargets: [apiTraceTarget],
			traceLifecycle: "static",
			defaultIntegrations: false,
			integrations: [
				monitoringSdk.globalHandlersIntegration(),
				monitoringSdk.dedupeIntegration(),
				monitoringSdk.browserTracingIntegration({
					beforeStartSpan: (spanOptions) => ({ ...spanOptions, name: toReportedPath(spanOptions.name) }),
					enableLongTask: false,
					enableInp: false,
					shouldCreateSpanForRequest: (requestPath) => apiTraceTarget.test(new URL(requestPath, pageUrl).href),
				}),
			],
			beforeBreadcrumb: () => null,
			beforeSend: (browserErrorEvent) => safeReport(browserErrorEvent),
			beforeSendTransaction: (browserTransactionEvent) => ({
				...safeReport(browserTransactionEvent),
				transaction: toReportedPath(browserTransactionEvent.transaction ?? "/unknown"),
			}),
		})
		recordActionSpan = (browserActionName) =>
			monitoringSdk.startSpan({ name: browserActionName, op: "ui.action", onlyIfParent: true }, () => undefined)
		// isolate each fault so a broken provider cannot interrupt the error page or the next report
		captureRouteFault = (routeError) => {
			try {
				monitoringSdk.captureException(routeError)
			} catch {
				// keep the original route failure visible
			}
		}

		// drain faults in the order they reached the router
		for (const routeError of pendingRouteFaults) {
			captureRouteFault(routeError)
		}
	} catch {
		// let the application continue if the SDK is unavailable
	} finally {
		pendingRouteFaults = undefined
	}
}
