import { useId } from "react"
import { Switch } from "@/components/primitives/switch"

/**
 * Shows a switch with its label beside it, as tall as the switch so the gaps above and below it match. A press on
 * either turns it.
 */
export function LabeledSwitch({
	label,
	isChecked,
	onChange,
}: {
	label: string
	isChecked: boolean
	onChange: (isChecked: boolean) => void
}) {
	const switchId = useId()
	return (
		<div className="flex items-center gap-2">
			<Switch id={switchId} checked={isChecked} onCheckedChange={onChange} />
			<label htmlFor={switchId} className="text-foreground text-sm">
				{label}
			</label>
		</div>
	)
}
