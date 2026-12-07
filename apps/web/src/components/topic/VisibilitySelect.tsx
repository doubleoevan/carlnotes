import { type Visibility, visibilities } from "@carlnotes/contracts/enums"
import { useId } from "react"
import { FieldLabel } from "@/components/common/FieldLabel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { TopicVisibility } from "@/components/table/OwnerTopicsTable"

/**
 * A Topic's visibility field: its label over a select of every visibility with its icon.
 */
export function VisibilitySelect({
	visibility,
	isDisabled,
	onChange,
}: {
	visibility: Visibility
	isDisabled?: boolean
	onChange: (visibility: Visibility) => void
}) {
	const visibilitySelectId = useId()
	return (
		<div>
			<FieldLabel htmlFor={visibilitySelectId}>Visibility</FieldLabel>
			<Select value={visibility} disabled={isDisabled} onValueChange={(value) => onChange(value as Visibility)}>
				<SelectTrigger id={visibilitySelectId} className="w-full">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{visibilities.map((visibilityOption) => (
						<SelectItem key={visibilityOption} value={visibilityOption}>
							<TopicVisibility visibility={visibilityOption} />
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	)
}
