// an Inspection Finding read by its id, as a podcast chapter that narrates it shows it: the popup the chapter's row
// opens, and the thumbs in the row
import type { ComponentType, ReactNode } from "react"
import { useInspectionFinding } from "../hooks/useInspectionFinding"
import { useInspectionFindingActions } from "../hooks/useInspectionFindingActions"
import { useVisitAction } from "../lib/visitActions"
import {
	InspectionFindingInfo,
	type InspectionFindingInfoElements,
	type RenderFixPrompt,
} from "./InspectionFindingInfo"
import type { RatingThumbsProps } from "./RatingThumbs"

// what the popup says if the finding did not load
const FINDING_NOT_LOADED_LINE = "Carl couldn't load this issue. Try again."

// the Topic and the finding, what the reader may do, the chapter's pills, and each app's Fix Prompt
type InspectionFindingPopupProps = {
	topicId: string
	inspectionFindingId: string
	canRate: boolean
	canReadFixPrompts: boolean
	canUpdateInspectionFindings: boolean
	chapterPill?: ReactNode
	renderFixPrompt?: RenderFixPrompt

	elements: InspectionFindingInfoElements & { Loading: ComponentType }
}

/**
 * One Inspection Finding's popup from the podcast chapter that narrates it: the same popup its row in the findings
 * list opens, once the finding loads.
 */
export function InspectionFindingPopup({
	topicId,
	inspectionFindingId,
	elements,
	...infoOptions
}: InspectionFindingPopupProps) {
	// the finding, and its updates and thumbs
	const { data: finding, isPending } = useInspectionFinding({ topicId, inspectionFindingId })
	const { updatingFindingId, errorLine, updateFinding, rateFinding } = useInspectionFindingActions({ topicId })
	useVisitAction("visit_inspection_detail_opened", finding?.id)
	if (isPending) {
		return <elements.Loading />
	}

	// a finding that did not load says so
	if (!finding) {
		return <elements.Text tone="error" text={FINDING_NOT_LOADED_LINE} />
	}
	return (
		<InspectionFindingInfo
			finding={finding}
			isUpdating={updatingFindingId === finding.id}
			errorLine={errorLine}
			onUpdate={(findingUpdate) => void updateFinding(finding.id, findingUpdate)}
			onRate={(rating, note) => void rateFinding(finding, rating, note)}
			elements={elements}
			{...infoOptions}
		/>
	)
}

/**
 * The thumbs a podcast chapter's row shows for the Inspection Finding it narrates, once the finding loads.
 */
export function InspectionFindingThumbs({
	topicId,
	inspectionFindingId,
	ariaLabelSuffix,
	Thumbs,
}: {
	topicId: string
	inspectionFindingId: string
	ariaLabelSuffix?: string
	Thumbs: ComponentType<RatingThumbsProps>
}) {
	const { data: finding } = useInspectionFinding({ topicId, inspectionFindingId })
	const { rateFinding } = useInspectionFindingActions({ topicId })
	return finding ? (
		<Thumbs
			rating={finding.rating ?? null}
			onRate={(rating) => void rateFinding(finding, rating)}
			ariaLabelSuffix={ariaLabelSuffix}
		/>
	) : null
}
