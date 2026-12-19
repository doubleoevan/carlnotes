// report limit tests. one stage's one error is sent ten times an hour, the next hour's first report says how many
// were skipped, and the windows stop at the key limit
import { expect, test } from "bun:test"
import { HOUR_MS } from "@carlnotes/contracts/time"
import { decideErrorReport, type ErrorReportWindow } from "./monitoringReportLimits"

// one stage's one error is reported ten times an hour, the rest are skipped, and the next hour's first report says how
// many were skipped. another error in the same stage has its own window
test("decideErrorReport sends ten reports an hour, and the next hour's first report sends the skipped count", () => {
	const errorReportWindows = new Map<string, ErrorReportWindow>()
	const errorReportDecisions = Array.from({ length: 12 }, () =>
		decideErrorReport({ errorReportWindowByKey: errorReportWindows, key: "fetch:timed out", nowMs: 1_000 }),
	)
	expect(errorReportDecisions.filter((errorReportDecision) => errorReportDecision.isSent)).toHaveLength(10)
	expect(errorReportDecisions.slice(10).every((errorReportDecision) => !errorReportDecision.isSent)).toBe(true)

	// the tenth report alone reaches the limit
	const limitReachedReportIndexes = errorReportDecisions.flatMap((errorReportDecision, reportIndex) =>
		errorReportDecision.isLimitReached ? [reportIndex] : [],
	)
	expect(limitReachedReportIndexes).toEqual([9])

	// another error has its own window, and the next hour reopens the first with the two it skipped
	expect(
		decideErrorReport({ errorReportWindowByKey: errorReportWindows, key: "fetch:connection reset", nowMs: 1_000 }),
	).toEqual({ isSent: true, skippedCount: 0, isLimitReached: false })
	expect(
		decideErrorReport({ errorReportWindowByKey: errorReportWindows, key: "fetch:timed out", nowMs: 1_000 + HOUR_MS }),
	).toEqual({ isSent: true, skippedCount: 2, isLimitReached: false })
})

// the windows stop at the key limit, and the oldest error's window is dropped first
test("decideErrorReport drops the oldest error's window past the key limit", () => {
	const errorReportWindows = new Map<string, ErrorReportWindow>()
	for (let i = 0; i < 1000; i++) {
		decideErrorReport({ errorReportWindowByKey: errorReportWindows, key: `api-route:error ${i}`, nowMs: 1_000 })
	}

	// the thousand-and-first error drops the first
	decideErrorReport({ errorReportWindowByKey: errorReportWindows, key: "api-route:one more", nowMs: 1_000 })
	expect(errorReportWindows.size).toBe(1000)
	expect(errorReportWindows.has("api-route:error 0")).toBe(false)
	expect(errorReportWindows.has("api-route:one more")).toBe(true)
})
