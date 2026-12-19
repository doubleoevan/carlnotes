import { toInspectionBadgeLabel } from "@carlnotes/contracts/inspectionKinds"
import { toInspectionReadmeBadgeLabel, toInspectionReadmeBadgePath } from "@carlnotes/contracts/inspectionReadmeBadges"
import { toInspectionScoreText } from "@carlnotes/contracts/inspectionReportCards"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toInspectionReadmeBadgeSvg } from "@carlnotes/nightshift/inspectionReadmeBadge"
import { type ComponentType, useState } from "react"
import { INSPECTION_README_BADGE_FORMATS, toInspectionReadmeBadgeFormats } from "../lib/inspectionReadmeBadge"
import { CopyFormatsDialog, type CopyFormatsDialogElements } from "./CopyFormatsDialog"

export type InspectionReadmeBadgeElements = CopyFormatsDialogElements & {
	Trigger: ComponentType<{ imageUrl: string; label: string; onPress: () => void }>
}

type InspectionReadmeBadgeProps = {
	topic: Pick<TopicResponse, "id" | "name" | "inspectionKind" | "visibility">
	elements: InspectionReadmeBadgeElements
	partialOpenCount?: number
	score: number | null | undefined
	gradedAt?: string
}

/**
 * Opens the README formats for the inspection badge.
 */
export function InspectionReadmeBadge({
	topic,
	elements,
	score,
	gradedAt,
	partialOpenCount,
}: InspectionReadmeBadgeProps) {
	// offer the same badge formats for every Topic visibility
	const [isOpen, setIsOpen] = useState(false)
	const readmeBadgeLabel = toInspectionReadmeBadgeLabel(topic.inspectionKind)
	const inspectionKindName = toInspectionBadgeLabel(topic.inspectionKind)
	if (!readmeBadgeLabel || !inspectionKindName) {
		return null
	}

	// request an unknown score from the public endpoint and render a known score or pending locally
	const imageUrl =
		score === undefined
			? `${toInspectionReadmeBadgePath(topic.id)}${gradedAt ? `?gradedAt=${encodeURIComponent(gradedAt)}` : ""}`
			: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toInspectionReadmeBadgeSvg(readmeBadgeLabel, score, toInspectionScoreText, partialOpenCount))}`
	const { Trigger } = elements
	return (
		<>
			<Trigger imageUrl={imageUrl} label={`Open ${inspectionKindName} badge options`} onPress={() => setIsOpen(true)} />
			{isOpen && (
				<CopyFormatsDialog
					copyEvent="visit_inspection_badge_copied"
					key={topic.id}
					title="README badge"
					formatLabel="Badge format"
					formatNames={INSPECTION_README_BADGE_FORMATS}
					description={
						topic.visibility === "public"
							? `Add a ${inspectionKindName} badge to your README.`
							: "Anyone with the badge URL can see the inspection type and score. The link includes the topic name. Opening the topic still requires access."
					}
					formats={toInspectionReadmeBadgeFormats(topic, readmeBadgeLabel)}
					elements={elements}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</>
	)
}
