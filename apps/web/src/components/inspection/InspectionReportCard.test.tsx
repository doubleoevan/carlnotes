// the coverage that the report on web and mobile shows: each gap under its own name, and a description that calls only an
// unfinished read partial
import { expect, test } from "bun:test"
import {
	InspectionReportCardDialog,
	type InspectionReportCardElements,
	type InspectionReportCardProps,
} from "@carlnotes/core/components/InspectionReportCard"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import { renderTestHook } from "@/lib/hookTestHarness"

// the report's elements with one paragraph for each line that a reader sees
const ELEMENTS: InspectionReportCardElements = {
	Frame: ({ description, children }) => (
		<div>
			<p>{description}</p>
			{children}
		</div>
	),
	InspectionCoverageLine: ({ coverageLabel, coverageReason }) => (
		<p>{[coverageLabel, coverageReason].filter(Boolean).join(" · ")}</p>
	),
	Row: ({ name }) => <p>{name}</p>,
	Link: () => null,
	FixAll: () => null,
}

// the lines of the report for what its read returned
async function readReportLines(
	inspectionReport: Pick<InspectionReportCardProps, "reportCard" | "coverage" | "canFixAll">,
): Promise<string[]> {
	const view = await renderTestHook(
		() => inspectionReport,
		(props) => (
			<InspectionReportCardDialog
				{...props}
				topic={INSPECTION_REPORT_CARD_STORY_TOPIC}
				onOpenSubject={() => {}}
				onClose={() => {}}
				elements={ELEMENTS}
			/>
		),
	)
	try {
		return [...view.container.querySelectorAll("p")].map((paragraph) => paragraph.textContent ?? "")
	} finally {
		await view.close()
	}
}

test("a report with missed checks names each of them once and never says partial", async () => {
	const reportLines = await readReportLines(INSPECTION_REPORT_CARD_STORY_READS.missedChecks)
	expect(reportLines.slice(0, 5)).toEqual([
		"Some checks are still due.",
		"Earlier issues awaiting verification",
		"Some issues weren't double-checked",
		"Fix guidance incomplete",
		"Overall",
	])
	expect(reportLines.join(" ")).not.toMatch(/partial/i)
})

test("a partial report says so in its first row and shows a gap without a file under the gap's own name", async () => {
	const { partial } = INSPECTION_REPORT_CARD_STORY_READS
	const reportLines = await readReportLines(partial)
	expect(reportLines.slice(0, 5)).toEqual([
		"",
		"Areas Carl didn't finish · Worker reliability: 86 of 161 files",
		"Static checks did not finish",
		"src/orders/repository.ts · Files Carl could not read",
		"Partial: 5 of 6 areas",
	])

	// call the read itself partial while no report card says how much of it finished
	const [description] = await readReportLines({ ...partial, reportCard: null })
	expect(description).toBe("This read is partial.")
})
