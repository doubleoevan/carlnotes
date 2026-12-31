import { publicHostname } from "./publicHostname"
import { toReportedPath } from "./reportedPath"

/** Recognizes the opaque version-four UUIDs used to match browser scripts with private maps. */
export function isBrowserDebugId(debugId: string): boolean {
	return /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(debugId)
}

// exclude redirects, signed media, health checks and authentication from trace propagation
export const apiTraceTarget =
	/^https:\/\/carlnotes\.com\/api\/(?!(?:auth|health|webhooks|avatars|team-avatars|podcast-feeds|inspect-private|github-app\/(?:setup|callback)|recent-updates-video\/media)(?:[/?#]|$)|[^?#]*(?:\.mp3|\.mp4|\.vtt|\/download)(?:[/?#]|$))/

// limit telemetry to fields without free-form content
const dimensionNamePattern =
	/^(?:kind|action|part|format|method|reason|outcome|status|provider|mode|origin|source|platform|browserPlatform|environment|ref|entryPoint|plan|fromPlan|checkoutPlan|interval|channel|cta|rating|row|window|role|face|stage|workflow|operation|trigger|selection|subject|client|clientName|tool|callerKind|botName|subscriptionSource|surface|[a-zA-Z]+(?:Kind|Type|Format|Reason))$/
const measurementNamePattern =
	/^(?:status|rank|total|position|count|page|rows|attempt|bytes|duration|embeddingTokens|[a-zA-Z]+(?:Count|Bytes|Ms|Seconds|Kept|Recorded))$/

export function safeProperties(rawProperties: Record<string, unknown> = {}): Record<string, string | number | boolean> {
	const allowedProperties: Record<string, string | number | boolean> = {}
	for (const [propertyName, propertyValue] of Object.entries(rawProperties)) {
		// limit every property by name and by value
		if (typeof propertyValue === "boolean" && /^(?:is|has|can)[A-Z]|^enabled$/.test(propertyName)) {
			allowedProperties[propertyName] = propertyValue
		}

		// retain finite nonnegative measurements
		if (
			typeof propertyValue === "number" &&
			measurementNamePattern.test(propertyName) &&
			Number.isFinite(propertyValue) &&
			propertyValue >= 0
		) {
			allowedProperties[propertyName] = propertyValue
		}

		// apply the field-specific rules to strings
		if (typeof propertyValue !== "string") {
			continue
		}
		addString(allowedProperties, propertyName, propertyValue)
	}
	return allowedProperties
}

function toTelemetryRecord(unknownRecord: unknown): Record<string, unknown> {
	return typeof unknownRecord === "object" && unknownRecord !== null ? (unknownRecord as Record<string, unknown>) : {}
}

function addTraceDimension(
	safeTraceFields: Record<string, unknown>,
	propertyName: string,
	propertyValue: string,
): void {
	// keep opaque links and the closed workflow outcome vocabulary
	if (/^workflow\.(?:parent|previous)_trace_id$/.test(propertyName) && /^[a-f0-9]{32}$/.test(propertyValue)) {
		safeTraceFields[propertyName] = propertyValue
	}
	// retain only known workflow outcomes
	if (
		propertyName === "workflow.outcome" &&
		/^(?:succeeded|failed|partial|stopped|continued|skipped)$/.test(propertyValue)
	) {
		safeTraceFields[propertyName] = propertyValue
	}

	// retain only the database engine used by the query tracer
	if (propertyName === "db.system" && propertyValue === "postgresql") {
		safeTraceFields[propertyName] = propertyValue
	}
}

function traceFields(traceProperties: Record<string, unknown>): Record<string, unknown> {
	const safeTraceFields: Record<string, unknown> = {}
	for (const [propertyName, propertyValue] of Object.entries(traceProperties)) {
		if (
			typeof propertyValue === "number" &&
			Number.isFinite(propertyValue) &&
			/^(?:timestamp|start_timestamp|lineno|colno|http\.response\.status_code|inspection\.\w+|attempt|durationMs|count|queueWaitMs)$/.test(
				propertyName,
			)
		) {
			safeTraceFields[propertyName] = propertyValue
		}

		// keep only string identifiers with the expected shape
		if (typeof propertyValue !== "string") {
			continue
		}
		// keep identifiers that match the expected trace formats
		if (
			/^(?:trace_id|span_id|parent_span_id|event_id|debug_id)$/.test(propertyName) &&
			/^[\da-f-]{16,36}$/i.test(propertyValue)
		) {
			safeTraceFields[propertyName] = propertyValue
		}

		addTraceDimension(safeTraceFields, propertyName, propertyValue)

		// check the names and lengths of tracing dimensions
		if (
			/^(?:op|status|origin|type|level|environment|platform|release|dist)$/.test(propertyName) &&
			/^[\w.-]{1,80}$/.test(propertyValue)
		) {
			// retain the validated dimension
			safeTraceFields[propertyName] = propertyValue
		}
	}
	return safeTraceFields
}

// keep recognized hardware models and operating systems without device names or identifiers
export function mobileDevice(deviceContext: unknown): Record<string, string> {
	const { model: deviceModel, os: operatingSystem } = toTelemetryRecord(deviceContext)
	const deviceDetails: Record<string, string> = {}
	if (operatingSystem === "iOS" || operatingSystem === "Android" || operatingSystem === "iPadOS") {
		deviceDetails.os = operatingSystem
	}

	// admit fixed device families and their model codes
	if (
		typeof deviceModel === "string" &&
		/^(?:(?:iPhone|iPad)(?:\d{1,2},\d{1,2}| \d{1,2}(?: Pro(?: Max)?| Plus| mini)?)?|Pixel \d{1,2}(?:a| Pro(?: XL)?| XL)?|SM-[A-Z]\d{3}[A-Z]{1,2})$/.test(
			deviceModel,
		)
	) {
		deviceDetails.model = deviceModel
	}
	return deviceDetails
}

// attach only validated SDK contexts to a report
function addContexts(sanitizedEvent: Record<string, unknown>, sdkEvent: Record<string, unknown>): unknown {
	const eventContexts = toTelemetryRecord(sdkEvent.contexts)
	const traceContext = toTelemetryRecord(eventContexts.trace)
	const traceData = toTelemetryRecord(traceContext.data)
	const deviceDetails = mobileDevice(eventContexts.device)

	// preserve the trace relationship independently of native fields
	const safeContexts: Record<string, unknown> = {}
	if (traceContext.trace_id) {
		safeContexts.trace = { ...traceFields(traceContext), data: traceFields(traceData) }
	}
	if (Object.keys(deviceDetails).length) {
		safeContexts.device = deviceDetails
	}

	// omit the container when nothing survives
	if (Object.keys(safeContexts).length) {
		sanitizedEvent.contexts = safeContexts
	}
	return traceData["http.route"]
}

/** Rebuilds the SDK event without user content, messages, headers or source text. */
export function safeReport<ReportEvent extends object>(rawEvent: ReportEvent): ReportEvent {
	// start with the safe fields from the event and its trace
	const sdkEvent = toTelemetryRecord(rawEvent)
	const sanitizedEvent = traceFields(sdkEvent)
	const reportedRoute = addContexts(sanitizedEvent, sdkEvent)
	setReportNames(sdkEvent, sanitizedEvent, reportedRoute)

	// replace the original message with a fixed description
	if (sdkEvent.message) {
		sanitizedEvent.message = safeFailureMessage(sdkEvent.message)
		retainInspectionCost(sdkEvent, sanitizedEvent)
	}

	retainEventTags(sdkEvent, sanitizedEvent)
	retainMeasurements(sdkEvent, sanitizedEvent)
	if (Array.isArray(sdkEvent.spans)) {
		sanitizedEvent.spans = sdkEvent.spans.map((rawSpan) => {
			const traceSpan = toTelemetryRecord(rawSpan)
			const spanDescription =
				typeof traceSpan.description === "string" &&
				(/^(?:select|insert|update|delete|query|(?:visit_|social_|chat_|home_)[a-z_]+|[A-Za-z]+Activity|[a-z_]+\.[a-z_]+)$/.test(
					traceSpan.description,
				) ||
					((traceSpan.op === "activity" || traceSpan.op === "workflow.stage") &&
						/^[a-zA-Z]{1,80}$/.test(traceSpan.description)))
					? traceSpan.description
					: "operation"
			return {
				...traceFields(traceSpan),
				description: spanDescription,
				data: traceFields(toTelemetryRecord(traceSpan.data)),
			}
		})
	}

	// retain an opaque association between browser frames and the private release artifacts
	const debugIdByScript = new Map<string, string>()
	const debugImages = toTelemetryRecord(sdkEvent.debug_meta).images
	if (Array.isArray(debugImages)) {
		for (const debugImage of debugImages) {
			// validate each source map reference against the release ID format
			const { code_file: scriptFilename, debug_id: debugId, type: debugImageType } = toTelemetryRecord(debugImage)
			if (
				debugImageType === "sourcemap" &&
				typeof scriptFilename === "string" &&
				typeof debugId === "string" &&
				isBrowserDebugId(debugId)
			) {
				// match the original script to its opaque release ID
				debugIdByScript.set(scriptFilename, debugId)
			}
		}

		// emit one private file reference for each distinct ID
		if (debugIdByScript.size) {
			sanitizedEvent.debug_meta = {
				images: [...new Set(debugIdByScript.values())].map((debugId) => ({
					type: "sourcemap",
					debug_id: debugId,
					code_file: `${debugId}.js`,
				})),
			}
		}
	}

	// reconstruct storage breadcrumbs from operational fields alone
	if (Array.isArray(sdkEvent.breadcrumbs)) {
		const breadcrumbs = sdkEvent.breadcrumbs.flatMap((item) => {
			const crumb = toTelemetryRecord(item)
			const retryDetails = toTelemetryRecord(crumb.data)
			// accept only the storage operations emitted by the retry helper.
			if (
				crumb.category !== "storage" ||
				typeof retryDetails.operation !== "string" ||
				!["read", "write", "delete", "list", "exists", "stat"].includes(retryDetails.operation)
			) {
				return []
			}
			// Preserve zero without converting a missing observation into a measurement.
			if (
				(retryDetails.status !== "network" && !Number.isFinite(retryDetails.status)) ||
				!Number.isFinite(retryDetails.attempt) ||
				!Number.isFinite(retryDetails.delay)
			) {
				return []
			}
			// discard all fields outside the bounded retry details.
			const { operation, status, attempt, delay } = retryDetails
			return [
				{
					category: "storage",
					message: "storage retry",
					data: { operation, status, attempt, delay },
				},
			]
		})
		if (breadcrumbs.length) {
			sanitizedEvent.breadcrumbs = breadcrumbs
		}
	}

	// rebuild the exception chain from sanitized stack frames
	const exceptions = toTelemetryRecord(sdkEvent.exception).values
	if (Array.isArray(exceptions)) {
		sanitizedEvent.exception = {
			values: exceptions.map((exception) => {
				const stackFrames = toTelemetryRecord(toTelemetryRecord(exception).stacktrace).frames
				return {
					type: "Error",
					value: safeFailureMessage(toTelemetryRecord(exception).value),
					...(Array.isArray(stackFrames)
						? {
								stacktrace: {
									frames: stackFrames.map((rawFrame) => {
										const stackFrame = toTelemetryRecord(rawFrame)
										return safeFrame(stackFrame, debugIdByScript)
									}),
								},
							}
						: {}),
				}
			}),
		}
	}
	return sanitizedEvent as ReportEvent
}

function addString(
	allowedProperties: Record<string, string | number | boolean>,
	propertyName: string,
	propertyValue: string,
): void {
	// allow only known entry tags
	if (propertyName === "ref" && !["topic-widget", "inspection-badge"].includes(propertyValue)) {
		return
	}

	// restrict dimensions and identifiers to their expected formats
	if (dimensionNamePattern.test(propertyName) && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(propertyValue)) {
		allowedProperties[propertyName] = propertyValue
	}
	if (/^[a-z][a-zA-Z]+Id$/.test(propertyName) && /^[a-zA-Z0-9_-]{20,64}$/.test(propertyValue)) {
		allowedProperties[propertyName] = propertyValue
	}

	// validate public hostnames and replace dynamic path segments
	if (
		(propertyName === "hostname" || propertyName === "host" || propertyName === "sourceHost") &&
		publicHostname(`https://${propertyValue}`) === propertyValue
	) {
		allowedProperties[propertyName] = propertyValue
	}
	// replace route parameters before recording the path
	if (propertyName === "routeShape" && propertyValue.startsWith("/")) {
		allowedProperties[propertyName] = toReportedPath(propertyValue)
	}
}

// match fixed native bundle names to a release and distribution
function safeFrame(stackFrame: Record<string, unknown>, debugIdByScript: Map<string, string>): Record<string, unknown> {
	// keep the position even when the frame has no filename
	const sanitizedFrame = traceFields(stackFrame)
	if (typeof stackFrame.filename !== "string") {
		return sanitizedFrame
	}

	// retain known application frames without a local directory or source context
	const file = stackFrame.filename.split("/").at(-1)
	if (
		file &&
		workerFiles.has(file) &&
		/\/(apps\/worker|packages\/(db|models|server|pipeline))\//.test(stackFrame.filename)
	) {
		// retain only known application frame names.
		sanitizedFrame.filename = file
		if (typeof stackFrame.function === "string" && workerFunctions.has(stackFrame.function)) {
			sanitizedFrame.function = stackFrame.function
		}
	}

	// identify a browser script by its debug ID
	const debugId = debugIdByScript.get(stackFrame.filename)
	if (debugId) {
		sanitizedFrame.filename = `${debugId}.js`
	}

	// retain the fixed names of the mobile bundles
	if (/^(?:app:\/\/\/)?(?:main\.jsbundle|index\.android\.bundle)$/.test(stackFrame.filename)) {
		sanitizedFrame.filename = stackFrame.filename
	}
	return sanitizedFrame
}

function preserveThreshold(sdkEvent: Record<string, unknown>, sanitizedEvent: Record<string, unknown>): void {
	// validate the performance alert and its condition
	const { alert: thresholdAlert, condition: thresholdCondition } = toTelemetryRecord(sdkEvent.tags)
	if (
		thresholdAlert !== "performance" ||
		typeof thresholdCondition !== "string" ||
		!/^[-a-z0-9_]{1,64}$/.test(thresholdCondition)
	) {
		return
	}

	// group alerts by condition and keep numeric context
	sanitizedEvent.tags = {
		...toTelemetryRecord(sanitizedEvent.tags),
		alert: thresholdAlert,
		condition: thresholdCondition,
	}
	sanitizedEvent.fingerprint = ["performance", thresholdCondition]
	sanitizedEvent.extra = Object.fromEntries(
		Object.entries(toTelemetryRecord(sdkEvent.extra)).filter(
			([measurementName, measurementValue]) =>
				/^[a-zA-Z]{1,48}$/.test(measurementName) && Number.isFinite(measurementValue),
		),
	)
}

function setReportNames(
	sdkEvent: Record<string, unknown>,
	sanitizedEvent: Record<string, unknown>,
	reportedRoute: unknown,
): void {
	// accept a bundle identifier and version with an optional build number
	if (
		typeof sdkEvent.release === "string" &&
		/^com\.carlnotes\.app@\d+(?:\.\d+){1,3}(?:\+\d+)?$/.test(sdkEvent.release)
	) {
		sanitizedEvent.release = sdkEvent.release
	}

	// prefer a route pattern over the raw transaction name
	if (sdkEvent.transaction) {
		sanitizedEvent.transaction =
			typeof reportedRoute === "string" && reportedRoute.startsWith("/")
				? toReportedPath(reportedRoute)
				: typeof sdkEvent.transaction === "string" &&
						/^(?:[A-Za-z]+(?:Workflow|Activity)|summarizePersonalSourcesContext|distillPersonalSourcesContext|receivePersonalSourcesEmail|processAttachment)$/.test(
							sdkEvent.transaction,
						)
					? sdkEvent.transaction
					: "operation"
	}
	if (typeof sdkEvent.transaction === "string" && sdkEvent.transaction.startsWith("/") && !reportedRoute) {
		sanitizedEvent.transaction = toReportedPath(sdkEvent.transaction)
	}
}

// restrict messages and source symbols to build-owned values
const workerFiles = new Set([
	"store.ts",
	"inspectionCheckpoint.ts",
	"inspectionProgress.ts",
	"inspectionFinder.ts",
	"inspectionFindingActivity.ts",
	"runInspectionActivities.ts",
	"temporalWorkers.ts",
	"inspectionModelCalls.ts",
	"inspectionRetry.ts",
	"inspectionSnapshot.ts",
	"inspectionPublication.ts",
	"runInspection.ts",
	"compareInspectionFindings.ts",
	"inspectionStages.ts",
	"githubRepositoryReader.ts",
	"recheckInspectionFindings.ts",
	"inspectionCost.ts",
	"sendInspectionEmail.ts",
])
const workerFunctions = new Set([
	"uploadAttachment",
	"getAttachmentBytes",
	"getResourceContent",
	"openStoredObject",
	"loadStoredObjectByteSize",
	"listStoredObjectPage",
	"deleteStoredObject",
	"replaceStoredObject",
	"readProgress",
	"commitProgress",
	"runInspectionFindingPass",
	"findInspectionFindingsActivity",
	"runInspectionWorkflow",
	"compareInspectionFindingsActivity",
	"storeInspectionSnapshotActivity",
	"pinInspectionCommitActivity",
	"recheckInspectionFindingsActivity",
	"sendInspectionEmailActivity",
	"saveInspectionAttempt",
	"saveInspectionTools",
	"readInspectionSnapshot",
	"writeInspectionSnapshot",
	"chargeInspection",
	"retryOperation",
	"publishRecoveredInspection",
	"sendInspectionEmail",
	"compareInspectionFindings",
	"runAttempt",
	"execute",
])

// keep approved message templates and discard all interpolated repository data
function safeFailureMessage(message: unknown): string {
	if (typeof message !== "string") {
		return "operation failed"
	}
	const known =
		/^(?:Activity timed out|Activity failed|Object stream unavailable|Inspection outcome unconfirmed|Inspection response lost|Inspection has no reportable evidence|Inspection estimate changed|Inspection checkpoint save failed|Inspection ended with an error|Inspection model unavailable|Inspection provider unavailable|Inspection payer unavailable|Inspection already ended|Inspection progress superseded|Inspection publication pending|Missing private Inspection pages|Transient remote response|Object storage returned HTTP [45]\d\d|Object replacement returned HTTP [45]\d\d|Dependency deadline reached|the worker shut down during the finding pass)\b/.exec(
			message,
		)
	return known?.[0] ?? "operation failed"
}

function retainInspectionCost(sdkEvent: Record<string, unknown>, sanitizedEvent: Record<string, unknown>): void {
	// retain only the numeric total for terminal Inspection alerts.
	if (sdkEvent.message === "Inspection ended with an error") {
		const dollars = toTelemetryRecord(sdkEvent.extra).dollars
		if (typeof dollars === "number" && Number.isFinite(dollars) && dollars >= 0) {
			sanitizedEvent.extra = { dollars }
		}
	}
}

function retainMeasurements(sdkEvent: Record<string, unknown>, sanitizedEvent: Record<string, unknown>): void {
	// restrict measurements to known timing and resource fields
	if (sdkEvent.measurements) {
		sanitizedEvent.measurements = Object.fromEntries(
			Object.entries(toTelemetryRecord(sdkEvent.measurements))
				.filter(([, measurement]) => Number.isFinite(toTelemetryRecord(measurement).value))
				.filter(([measurementName]) =>
					/^(?:time_to_initial_display|time_to_full_display|db\.query_count|pool\.(?:total|idle|waiting)|event_loop\.lag|cache\.\w+)$/.test(
						measurementName,
					),
				)
				.map(([measurementName, measurement]) => [
					measurementName,
					{
						value: toTelemetryRecord(measurement).value,
						unit: toTelemetryRecord(measurement).unit === "millisecond" ? "millisecond" : "none",
					},
				]),
		)
	}
}

function retainEventTags(sdkEvent: Record<string, unknown>, sanitizedEvent: Record<string, unknown>): void {
	// keep approved tags and performance alert grouping
	if (sdkEvent.tags) {
		sanitizedEvent.tags = safeProperties(toTelemetryRecord(sdkEvent.tags))
		preserveThreshold(sdkEvent, sanitizedEvent)
	}
}
