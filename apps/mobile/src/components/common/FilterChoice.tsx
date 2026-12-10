import { Check, type LucideIcon } from "lucide-react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"

/**
 * One choice of a filters sheet, as the feed's and search's filters show it: its icon, its label, and a check mark while
 * it is selected, which it announces.
 */
export function FilterChoice({
	label,
	count,
	icon,
	isSelected,
	onSelect,
}: {
	label: string
	count?: number
	// a Lucide icon, or an emoji in its place
	icon?: LucideIcon | string
	isSelected: boolean
	onSelect: () => void
}) {
	return (
		<Button
			variant={isSelected ? "secondary" : "ghost"}
			accessibilityLabel={label}
			accessibilityValue={count === undefined ? undefined : { text: `${count} ${count === 1 ? "issue" : "issues"}` }}
			accessibilityState={{ selected: isSelected }}
			onPress={onSelect}
			className="justify-start min-h-12"
		>
			{typeof icon === "string" ? <Text>{icon}</Text> : null}
			{icon && typeof icon !== "string" ? <Icon as={icon} className="text-muted-foreground" /> : null}
			<Text className="flex-1 text-left">{label}</Text>
			{count !== undefined ? <Text className="text-xs text-muted-foreground tabular-nums">{count}</Text> : null}
			{isSelected ? <Icon as={Check} /> : null}
		</Button>
	)
}
