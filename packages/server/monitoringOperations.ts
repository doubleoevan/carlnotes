import * as Sentry from "@sentry/bun"

export function safeLogAttributes(rawLogFields: Record<string, unknown>): Record<string, string | number> {
	// retain only the operation name, outcome and duration
	const logAttributes: Record<string, string | number> = {}
	for (const [attributeName, attributeValue] of Object.entries(rawLogFields)) {
		// restrict operation names to simple identifiers
		if (
			attributeName === "operation" &&
			typeof attributeValue === "string" &&
			/^[a-zA-Z_][a-zA-Z0-9_-]{0,79}$/.test(attributeValue)
		) {
			logAttributes[attributeName] = attributeValue
		}

		// restrict outcomes to the values emitted by requests and jobs
		if (
			attributeName === "outcome" &&
			(attributeValue === "succeeded" ||
				attributeValue === "failed" ||
				attributeValue === "rejected" ||
				attributeValue === "stopped" ||
				// include skipped, partial and continued workflow runs
				attributeValue === "skipped" ||
				attributeValue === "partial" ||
				attributeValue === "continued")
		) {
			logAttributes[attributeName] = attributeValue
		}

		// keep elapsed milliseconds only when finite
		if (attributeName === "durationMs" && typeof attributeValue === "number" && Number.isFinite(attributeValue)) {
			logAttributes[attributeName] = attributeValue
		}
	}
	return logAttributes
}

export function recordOperation(operationName: string, operationOutcome: string, operationDurationMs: number): void {
	if (!Sentry.isInitialized()) {
		return
	}
	try {
		// validate tags before the metrics transport bypasses the log filter
		const operationAttributes = safeLogAttributes({ operation: operationName, outcome: operationOutcome })
		// drop incomplete or invalid measurements
		if (
			!operationAttributes.operation ||
			!operationAttributes.outcome ||
			!Number.isFinite(operationDurationMs) ||
			operationDurationMs < 0
		) {
			return
		}

		// count valid operations even when tracing is disabled
		Sentry.metrics.count("operation.count", 1, { attributes: operationAttributes })
		Sentry.metrics.distribution("operation.duration", operationDurationMs, {
			unit: "millisecond",
			attributes: operationAttributes,
		})
		Sentry.logger.info("operation", { ...operationAttributes, durationMs: operationDurationMs })
	} catch {
		// leave the underlying result intact
	}
}
