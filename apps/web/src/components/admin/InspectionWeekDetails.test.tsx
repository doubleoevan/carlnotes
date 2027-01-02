import { expect, spyOn, test } from "bun:test"
import * as adminClient from "@carlnotes/client/adminClient"
import type { AdminInspectionRow, AdminInspectionWeekRow } from "@carlnotes/contracts/admin"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { InspectionWeekDetails } from "./InspectionWeekDetails"

// one failed Inspection of a deleted Topic, in a week of three
const FAILED_INSPECTION: AdminInspectionRow = {
	id: "inspected",
	topicName: null,
	startedAt: "2026-12-14T01:00:00Z",
	trigger: "manual",
	readMode: "full",
	status: "failed",
	costCents: 0,
}
const PERFORMANCE_WEEK: AdminInspectionWeekRow = {
	weekStart: "2026-12-14",
	inspectionKind: "performance",
	inspectionCount: 3,
	costCents: 0,
	falsePositiveShare: null,
	confirmedFixedShare: null,
	measurements: [],
}

test("Show more inspections adds the week's next page under the first and leaves with the last page", async () => {
	const fetchAdminInspectionsSpy = spyOn(adminClient, "fetchAdminInspections").mockImplementation(
		async (_week, cursor) =>
			cursor
				? { inspections: [{ ...FAILED_INSPECTION, id: "older", topicName: "Older topic" }], nextCursor: null }
				: { inspections: [{ ...FAILED_INSPECTION, topicName: "Newer topic" }], nextCursor: "after-newer" },
	)
	const weekDetailsView = await renderTestHook(
		() => PERFORMANCE_WEEK,
		(currentWeek) => <InspectionWeekDetails week={currentWeek} />,
	)
	try {
		// the first page has the button, which asks for the page after its cursor
		const findShowMoreButton = (): HTMLButtonElement | undefined =>
			Array.from(weekDetailsView.container.querySelectorAll("button")).find(
				(button) => button.textContent === "Show more inspections",
			)
		await waitForHook(() => findShowMoreButton() !== undefined)
		await act(async () => findShowMoreButton()?.click())
		await waitForHook(() => weekDetailsView.container.textContent?.includes("Older topic") ?? false)

		// both pages show, and no page follows the last
		expect(fetchAdminInspectionsSpy.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, "after-newer"])
		expect(weekDetailsView.container.textContent).toContain("Newer topic")
		expect(findShowMoreButton()).toBeUndefined()
	} finally {
		await weekDetailsView.close()
		fetchAdminInspectionsSpy.mockRestore()
	}
})

test("an expanded week shows actual means with independent samples, byte units and a missing value", async () => {
	const fetchAdminInspectionsSpy = spyOn(adminClient, "fetchAdminInspections").mockResolvedValue({
		inspections: [FAILED_INSPECTION],
		nextCursor: null,
	})
	const inspectionWeek: AdminInspectionWeekRow = {
		...PERFORMANCE_WEEK,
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
