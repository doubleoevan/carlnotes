import { expect, spyOn, test } from "bun:test"
import * as billing from "@carlnotes/client/billingClient"
import type { AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { InspectionWeekDetails } from "./InspectionWeekDetails"

test("an expanded week shows actual means with independent samples, byte units and a missing value", async () => {
	// Keep a deleted Topic in a failed Inspection's totals.
	const fetchAdminInspectionsSpy = spyOn(billing, "fetchAdminInspections").mockResolvedValue([
		{
			id: "inspected",
			topicName: null,
			startedAt: "2026-12-14T01:00:00Z",
			trigger: "manual",
			readMode: "full",
			status: "failed",
			costCents: 0,
		},
	])
	const inspectionWeek: AdminInspectionWeekRow = {
		weekStart: "2026-12-14",
		inspectionKind: "performance",
		inspectionCount: 3,
		costCents: 0,
		falsePositiveShare: null,
		confirmedFixedShare: null,
		measurements: [
			{ name: "peakResidentBytes", mean: 67108864, samples: 1 },
			{ name: "filesParsed", mean: 0, samples: 2 },
			{ name: "reading", mean: 12.5, samples: 3 },
			{ name: "partial_parseWallMs", mean: 0, samples: 0 },
		],
	}
	try {
		const weekDetailsView = await renderTestHook(
			() => inspectionWeek,
			(currentWeek) => <InspectionWeekDetails week={currentWeek} />,
		)
		try {
			await waitForHook(() => weekDetailsView.container.textContent?.includes("Measurement") ?? false)
			const measurementRows = Array.from(weekDetailsView.container.querySelectorAll("tr"), (measurementRow) =>
				Array.from(measurementRow.querySelectorAll("td"), (measurementCell) => measurementCell.textContent),
			)
			expect(measurementRows).toContainEqual(["Peak resident memory", "67,108,864", "bytes", "1"])
			expect(measurementRows).toContainEqual(["Files parsed", "0", "count", "2"])
			expect(measurementRows).toContainEqual(["Reading", "12.5", "ms", "3"])
			expect(measurementRows).toContainEqual(["Partial parse wall", "—", "ms", "0"])
			expect(fetchAdminInspectionsSpy).toHaveBeenCalledTimes(1)
			// Old responses have no measurements, but keep their inspection count and drill-down.
			await weekDetailsView.render(() => ({ ...inspectionWeek, measurements: undefined }))
			expect(weekDetailsView.container.textContent).not.toContain("Measurement")
		} finally {
			await weekDetailsView.close()
		}
	} finally {
		fetchAdminInspectionsSpy.mockRestore()
	}
})
