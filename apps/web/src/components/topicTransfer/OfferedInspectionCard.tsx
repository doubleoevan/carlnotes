// one offered Inspection on the takeover page: its grade, how many issues wait, and for the recipient its first issues
// and what the next inspection costs
import { INSPECTION_FINDING_IMPACT_NAMES } from "@carlnotes/contracts/inspectionFindings"
import type { OfferedInspection, TransferPageReader } from "@carlnotes/contracts/topicTransfers"
import { toInspectionScoreBadge } from "@carlnotes/core/lib/inspectionReportCard"
import { toInspectionKindName } from "@carlnotes/core/lib/topicTransfer"
import { InspectionReportCardRow } from "@/components/inspection/InspectionReportCardRow"
import { Card, CardBody } from "@/components/primitives/card"
import { toOfferedInspectionLine } from "@/lib/topicTransferPage"

/**
 * An offered Inspection's card. The issues and the cost come with the recipient's page alone.
 */
export function OfferedInspectionCard({
	offeredInspection,
	pageReader,
	nextInspectionLines,
}: {
	offeredInspection: OfferedInspection
	pageReader: TransferPageReader
	// what the next inspection reads and costs, empty for everybody but the recipient
	nextInspectionLines: string[]
}) {
	const { inspectionKind, reportCard, issues = [] } = offeredInspection
	return (
		<Card className="h-full">
			<CardBody className="gap-3">
				{/* the grade beside the kind, and how many issues wait */}
				<InspectionReportCardRow
					{...toInspectionScoreBadge(reportCard?.score ?? null)}
					name={toInspectionKindName(inspectionKind)}
					line={toOfferedInspectionLine(offeredInspection, pageReader)}
					isOverall
					className="pb-0"
				/>

				{/* the first issues, each after its impact */}
				{issues.length > 0 && (
					<ul className="flex flex-col gap-2 text-sm">
						{issues.map(({ title, impact }, i) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: two issues can share a title, and a load replaces them all
							<li key={`${i}-${title}`} className="flex gap-2">
								{impact && (
									<span className="text-muted-foreground w-14 shrink-0">{INSPECTION_FINDING_IMPACT_NAMES[impact]}</span>
								)}
								<span className="min-w-0 wrap-anywhere">{title}</span>
							</li>
						))}
					</ul>
				)}

				{/* what comes next, with its cost set apart */}
				{nextInspectionLines.length > 0 && (
					<div className="mt-auto border-t pt-3 text-sm">
						{nextInspectionLines.map((nextInspectionLine) => (
							<p key={nextInspectionLine} className="first:text-muted-foreground">
								{nextInspectionLine}
							</p>
						))}
					</div>
				)}
			</CardBody>
		</Card>
	)
}
