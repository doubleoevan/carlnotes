import type { InspectionModelSelectProps } from "@carlnotes/core/lib/inspectionModelOptions"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"

/**
 * The web's dropdown of the AI models that an Inspection can run on.
 */
export function InspectionModelSelect({
	label,
	description,
	value,
	options,
	isDisabled,
	onChange,
}: InspectionModelSelectProps) {
	return (
		<Select value={value} disabled={isDisabled} onValueChange={onChange}>
			<SelectTrigger size="sm" aria-label={label} aria-description={description}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((inspectionModelOption) => (
					<SelectItem
						key={inspectionModelOption.value}
						value={inspectionModelOption.value}
						disabled={inspectionModelOption.isDisabled}
					>
						{inspectionModelOption.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}
