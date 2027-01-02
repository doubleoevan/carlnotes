// reads and checks what the public checker records for an example
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"

// the observations of an example before the release, after the release and with the correction
type ExampleObservations = Pick<Extract<SkillEntry["check"], { mode: "example" }>, "before" | "after" | "corrected">

// the result of a Go call: whether the call returned an error, the error's text and the value
type GoCallResult = { error: boolean; message?: string; value: unknown }

/**
 * Returns the value and the error of a Go call, or undefined for any other observation.
 */
export function toGoCallResult(exampleObservation: string): GoCallResult | undefined {
	const recordedValue = toRecordedValue(exampleObservation)

	// leave out a value of the package that has a field named error
	const isGoCallResult =
		typeof recordedValue === "object" &&
		recordedValue !== null &&
		"value" in recordedValue &&
		"error" in recordedValue &&
		typeof recordedValue.error === "boolean"
	return isGoCallResult ? (recordedValue as GoCallResult) : undefined
}

/**
 * Returns an observed value as compact JSON with sorted keys, as the checker records a value. Returns any other text
 * unchanged.
 */
export function toRecordedObservation(exampleObservation: string): string {
	const recordedValue = toRecordedValue(exampleObservation)
	return recordedValue === undefined ? exampleObservation : `value:${JSON.stringify(recordedValue, sortObjectKeys)}`
}

// read the JSON of an observed value. return undefined for an error, a diagnostic and any other text
function toRecordedValue(exampleObservation: string): unknown {
	try {
		return exampleObservation.startsWith("value:") ? JSON.parse(exampleObservation.slice("value:".length)) : undefined
	} catch {
		return undefined
	}
}

/**
 * Sorts the keys of an object while `JSON.stringify` writes it.
 */
export function sortObjectKeys(_propertyName: string, jsonValue: unknown): unknown {
	const isJsonObject = typeof jsonValue === "object" && jsonValue !== null && !Array.isArray(jsonValue)
	return isJsonObject
		? Object.fromEntries(
				Object.entries(jsonValue).sort(([firstPropertyName], [secondPropertyName]) =>
					firstPropertyName < secondPropertyName ? -1 : 1,
				),
			)
		: jsonValue
}

/**
 * Throws an error if an observed value of a Go example is not compact JSON, or if the Go call returns an error before
 * the release or with the correction.
 */
export function checkGoObservations({ before, after, corrected }: ExampleObservations): void {
	// require each observed value in the one form that the checker writes
	for (const exampleObservation of [before, after, corrected]) {
		const hasJsonValue = toRecordedValue(exampleObservation) !== undefined

		// an observation of another form, such as an error, is checked elsewhere
		if (
			exampleObservation.startsWith("value:") &&
			(!hasJsonValue || exampleObservation !== toRecordedObservation(exampleObservation))
		) {
			throw Error("Write an observed value as compact JSON")
		}
	}

	// require a Go call without an error before the release and with the correction
	if (toGoCallResult(before)?.error || toGoCallResult(corrected)?.error) {
		throw Error("Expect a change and a working correction")
	}
}
