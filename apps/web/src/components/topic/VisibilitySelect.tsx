import { nonPublicVisibilities, type Visibility, visibilities } from "@carlnotes/contracts/enums"
import { toInspectionVisibilityMessage } from "@carlnotes/core/lib/newInspection"
import { useId } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TopicVisibility } from "@/components/table/OwnerTopicsTable"

/**
 * A Topic's visibility field: its label over a select of each allowed visibility with its icon.
 */
export function VisibilitySelect({
	visibility,
	isDisabled,
	isInspection,
	isPrivateRepository,
	isSecurityInspection,
	onChange,
}: {
	visibility: Visibility
	isDisabled?: boolean
	isInspection?: boolean
	isPrivateRepository?: boolean
	isSecurityInspection?: boolean
	onChange: (visibility: Visibility) => void
}) {
	const visibilitySelectId = useId()
	// Both restrictions exclude public visibility. The selected kind takes precedence in the note.
	const options = isPrivateRepository || isSecurityInspection ? nonPublicVisibilities : visibilities
	const message = toInspectionVisibilityMessage(isPrivateRepository, isSecurityInspection)
	return (
		<div>
			<FieldLabel htmlFor={visibilitySelectId}>Visibility</FieldLabel>
			<div className="flex items-center gap-3">
				<Select value={visibility} disabled={isDisabled} onValueChange={(value) => onChange(value as Visibility)}>
					<SelectTrigger id={visibilitySelectId} className={isInspection ? "w-32 shrink-0" : "w-full"}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{options.map((visibilityOption) => (
							<SelectItem key={visibilityOption} value={visibilityOption}>
								<TopicVisibility visibility={visibilityOption} />
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{isInspection && <span className="text-sm text-link">{message}</span>}
			</div>
		</div>
	)
}
