import { type NewInspectionState, withRepositoryUrl } from "../lib/newInspection"
import type { NewInspectionDialogElements } from "./NewInspectionDialog"

/** The free monthly allowance requires a public GitHub URL. */
export function InspectionFundingChoice({
	state,
	onChange,
	canCreatePaidInspection,
	isBusy,
	elements: { Button, Line },
}: {
	state: NewInspectionState
	onChange: (state: NewInspectionState) => void
	canCreatePaidInspection: boolean
	isBusy: boolean
	elements: NewInspectionDialogElements
}) {
	if (state.inspectionKind !== "quality" || state.githubGrantId) {
		return null
	}

	// A funding change invalidates the old estimate and workspace selection.
	const isPaidInspectionSelected = state.usesFreePublicInspectionAllowance === false
	const frequency = state.inspectionPreview?.frequency
	const paidLine =
		frequency === "weekly"
			? "Weekly on your plan."
			: frequency === "monthly"
				? "Monthly on your plan."
				: "Paid inspections follow your plan’s schedule."
	const switchFunding = (): void => {
		const shouldUseFreePublicInspectionAllowance = isPaidInspectionSelected
		onChange({
			...withRepositoryUrl(state.repositoryUrl),
			inspectionKind: "quality",
			usesFreePublicInspectionAllowance: shouldUseFreePublicInspectionAllowance,
		})
	}
	return (
		<>
			<Line
				tone="muted"
				text={isPaidInspectionSelected ? paidLine : "Free monthly Quality inspection for a public repo."}
			/>
			{canCreatePaidInspection && (
				<Button
					variant="outline"
					isDisabled={isBusy}
					label={isPaidInspectionSelected ? "Use free monthly inspection" : "Use paid inspections"}
					onPress={switchFunding}
				/>
			)}
		</>
	)
}
