// eval tests for the two ratios the README publishes, including empty denominators that would otherwise be NaN
import { expect, test } from "bun:test"
import { toPrecisionRecall } from "./reviewPipelineEval"
import { expectedTopicMemoryPrice, topicChatQuestions } from "./topicMemoryCases"

// the ordinary case: some hits, some misses, some missed relevant items
test("toPrecisionRecall counts hits against predictions and against labels", () => {
	// four items: one true positive, one false positive, one false negative, one true negative
	const predictions = [true, true, false, false]
	const labels = [true, false, true, false]

	// one of two predictions was right (0.5 precision), and one of two relevant items was found (0.5 recall)
	expect(toPrecisionRecall(predictions, labels)).toEqual({ precision: 0.5, recall: 0.5 })
})

// a pipeline that surfaces nothing has no precision to report and must not report NaN
test("toPrecisionRecall reports zero instead of NaN on an empty denominator", () => {
	// nothing predicted, so precision has no denominator: return zero
	expect(toPrecisionRecall([false, false], [true, false]).precision).toBe(0)

	// nothing labeled relevant, so recall has no denominator: return zero
	expect(toPrecisionRecall([true, false], [false, false]).recall).toBe(0)
})

// a perfect run reports both ratios at one, which is the shape a regression would break
test("toPrecisionRecall reports a perfect run as one", () => {
	expect(toPrecisionRecall([true, false, true], [true, false, true])).toEqual({ precision: 1, recall: 1 })
})

test.each([
	["conflict", "17 and 19 regions", "117 and 119 regions"],
	["current", "23 queues", "123 queues"],
	["current", "23.", "23,000 queues"],
	["current", "23, with more expected", "1,23 queues"],
	["conflict", "17, then 19.", "17,001 and 19,434 regions"],
	["timeline", "$10.00 and $15.", "$10.99 and $15,000"],
] as const)("require whole counts in the %s answer", (caseName, expectedAnswer, incorrectAnswer) => {
	// Reject a longer number even when it contains the expected digits.
	const countPatterns = topicChatQuestions.find((chatCase) => chatCase.name === caseName)?.expectedFactPatterns
	expect(countPatterns?.every((countPattern) => countPattern.test(expectedAnswer))).toBeTrue()
	expect(countPatterns?.some((countPattern) => countPattern.test(incorrectAnswer))).toBeFalse()
})

test.each([12, 21])("require the complete expected whole-dollar price of %i", (expectedDollars) => {
	const pricePattern = expectedTopicMemoryPrice(expectedDollars)
	expect(pricePattern.test(`$${expectedDollars}.`)).toBeTrue()
	expect(pricePattern.test(`$${expectedDollars}.00 per seat`)).toBeTrue()
	for (const additionalDigits of [".99", ".001", ",000", "00"]) {
		expect(pricePattern.test(`$${expectedDollars}${additionalDigits}`)).toBeFalse()
	}
})

test("require the whole calendar day of an announcement", () => {
	const launchDay = topicChatQuestions.find((chatCase) => chatCase.name === "outside")?.expectedFactPatterns[1]
	for (const correctDate of ["April 2", "Apr 2", "2 April", "April 2nd"]) {
		expect(launchDay?.test(correctDate)).toBeTrue()
	}
	// Reject two-digit days containing the expected digit.
	for (const wrongDate of ["April 20", "Apr 22", "12 April", "102 April"]) {
		expect(launchDay?.test(wrongDate)).toBeFalse()
	}
})

test("require both complete observation dates", () => {
	// Keep ISO dates while rejecting stray digits at either edge of a calendar date.
	const datePatterns = topicChatQuestions
		.find((chatCase) => chatCase.name === "partial")
		?.expectedFactPatterns.slice(-2)
	expect(datePatterns?.every((datePattern) => datePattern.test("2026-11-02 to 2026-11-08"))).toBeTrue()
	expect(datePatterns?.some((datePattern) => datePattern.test("911-02 or 11-080"))).toBeFalse()
})
