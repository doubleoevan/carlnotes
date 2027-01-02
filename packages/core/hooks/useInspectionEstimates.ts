import type { sendInspectionReadPreview } from "@carlnotes/client/inspectionClient"
import type { ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionReadPreview, InspectionReadPreviewResponse } from "@carlnotes/contracts/inspections"
import { useEffect, useRef, useState } from "react"
import { toInspectionEstimateFailedLine, toInspectionStartRefusalLine } from "../lib/inspectionRepositoryActions"
import { useVisitAction } from "../lib/visitActions"

// what the open Inspect window shows, and the AI model and the inspection that the person chose in it
export type InspectionEstimates = {
	topicId: string
	isEstimating: boolean
	// the latest estimates, which stay in place while the ones for another model load
	estimates?: InspectionReadPreviewResponse
	// why the latest estimate failed or was refused
	failedLine?: string
	chosenInspectionModel?: ReleasedInspectionModel
	chosenReadMode?: InspectionReadPreview["mode"]
}

/**
 * Loads the estimates of an inspection Topic's Inspect window, and loads them again if the person chooses another AI
 * model. Closing the window, a newer estimate and leaving the page each end the polls of an earlier estimate.
 */
export function useInspectionEstimates({
	topicId,
	pauseReason,
	sendReadPreview,
}: {
	topicId: string
	pauseReason: string | null | undefined
	sendReadPreview: typeof sendInspectionReadPreview
}): {
	inspectionEstimates: InspectionEstimates | null
	openEstimates: () => void
	closeEstimates: () => void
	chooseInspectionModel: (inspectionModel: ReleasedInspectionModel) => void
	chooseReadMode: (readMode: InspectionReadPreview["mode"]) => void
} {
	// the window's state, which belongs only to the Topic that it was opened on
	const [storedEstimates, setStoredEstimates] = useState<InspectionEstimates | null>(null)
	const inspectionEstimates = storedEstimates?.topicId === topicId ? storedEstimates : null
	const abortController = useRef<AbortController | null>(null)
	useEffect(() => () => abortController.current?.abort(), [])

	// count each price that the person sees
	const { isEstimating, estimates } = inspectionEstimates ?? {}
	useVisitAction("visit_inspection_estimate_shown", isEstimating ? null : estimates?.confirmation)

	// keep the earlier estimates and choices in place while the new estimates load
	const loadEstimates = async (earlierEstimates?: InspectionEstimates): Promise<void> => {
		abortController.current?.abort()
		const estimateController = new AbortController()
		abortController.current = estimateController
		setStoredEstimates({ ...earlierEstimates, topicId, isEstimating: true, failedLine: undefined })

		// ask for the estimates, or say why there are none
		const inspectionModel = earlierEstimates?.chosenInspectionModel
		const loadedEstimates = await sendReadPreview(topicId, { inspectionModel, signal: estimateController.signal })
			.then((response) =>
				"refusal" in response ? { failedLine: toInspectionStartRefusalLine(response) } : { estimates: response },
			)
			.catch(() => ({ failedLine: toInspectionEstimateFailedLine(pauseReason) }))

		// drop a late response, and keep what the person chose meanwhile
		if (!estimateController.signal.aborted) {
			setStoredEstimates(
				(currentEstimates) => currentEstimates && { ...currentEstimates, ...loadedEstimates, isEstimating: false },
			)
		}
	}

	return {
		inspectionEstimates,
		openEstimates: () => void loadEstimates(),
		closeEstimates: () => {
			abortController.current?.abort()
			setStoredEstimates(null)
		},
		chooseInspectionModel: (chosenInspectionModel) =>
			inspectionEstimates && void loadEstimates({ ...inspectionEstimates, chosenInspectionModel }),
		chooseReadMode: (chosenReadMode) =>
			setStoredEstimates((currentEstimates) => currentEstimates && { ...currentEstimates, chosenReadMode }),
	}
}
