import { expect, test } from "bun:test"
import { SCAN_REPORT_CASES } from "./scanReportCases"
import { findScanCountError, scanCounts } from "./scanReportCounts"

test("match the supplied counts in both directions and catch incorrect repeated totals", () => {
	// Keep each of the three totals independently checkable.
	const input = SCAN_REPORT_CASES[0]
	if (!input) {
		throw Error("Missing normal case")
	}
	const expected = scanCounts(input)
	expect(findScanCountError("**The numbers:** 3 kept, 13 filtered, 16 total.", expected)).toBeUndefined()
	expect(findScanCountError("Kept three out of 16. Filtered 13.", expected)).toBeUndefined()
	for (const claim of [
		"4 kept",
		"kept two",
		"14 filtered",
		"filtered 12",
		"3 out of 17",
		"15 pages reviewed",
		"3 kept. I kept 7.",
		"17 in total",
	]) {
		expect(findScanCountError(claim, expected), claim).toBeDefined()
	}
	// Preserve evidence for reason-specific counts, dates and titles.
	expect(
		findScanCountError("2 filtered as duplicates, 11 filtered below the relevance threshold.", expected),
	).toBeUndefined()
	expect(findScanCountError("4 filtered as duplicates.", expected)).toBeDefined()
	// Check the sum when a shared count covers more than one cause.
	expect(findScanCountError("13 dropped for duplicates and low relevance.", expected)).toBeUndefined()
	expect(findScanCountError("12 dropped for duplicates and low relevance.", expected)).toBeDefined()
	expect(
		findScanCountError(
			"23 dropped for duplicates, near-duplicates, or low relevance.",
			scanCounts({
				...input,
				filteredCounts: { "near-duplicate": 4, "duplicate content": 7, "below relevance threshold": 12 },
			}),
		),
	).toBeUndefined()
	expect(findScanCountError("In May 2026 I kept 3. [9 kept](https://port.example/17)", expected)).toBeUndefined()
})

test("check the quiet and active controls against the same unseen pages", () => {
	// Pair a completely filtered Scan with one that also kept a Finding.
	const [quiet, active] = SCAN_REPORT_CASES.slice(-2).map(scanCounts)
	if (!quiet || !active) {
		throw Error("Missing controls")
	}
	// Compare the two expected totals before checking the notes.
	expect(quiet).toMatchObject({ kept: 0, filtered: 23, total: 23 })
	expect(active).toMatchObject({ kept: 1, filtered: 23, total: 24 })
	expect(findScanCountError("Nothing kept. 23 filtered.", quiet)).toBeUndefined()
	expect(findScanCountError("1 kept, 23 filtered, 25 total.", active)).toBeDefined()
})

test("read the numerator as the category count in either order and ignore unrelated fractions", () => {
	// Keep fractions of the Scan separate from a result's own figures.
	const [counts] = SCAN_REPORT_CASES.slice(-1).map(scanCounts)
	if (!counts) {
		throw Error("Missing active control")
	}
	for (const claim of [
		"1 of 24 pages kept. I found 1 of 2 required notices.",
		"I kept one of twenty-four. I filtered twenty-three pages.",
		"Kept 1 of 24 scanned. 23 filtered.",
		"1 kept of 24. Of the 23 filtered, 7 were duplicates.",
		"I checked 24 pages, kept 1 and filtered out 23.",
		"1 kept, 23 filtered, 24 pages overall.",
		"I filtered 12 pages for low relevance.",
	]) {
		expect(findScanCountError(claim, counts), claim).toBeUndefined()
	}
	// Reject mistakes in each part of the ratio, the total and the reason count.
	for (const claim of [
		"2 of 24 pages kept",
		"1 of 25 kept",
		"1 kept of 25",
		"I filtered twenty-two pages.",
		"I filtered 23 pages for low relevance.",
		"The scan covered 25 pages.",
		"25 pages overall",
		"1 kept, 23 filtered. I kept 2 out of 24.",
	]) {
		expect(findScanCountError(claim, counts), claim).toBeDefined()
	}
})
