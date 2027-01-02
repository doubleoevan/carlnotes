import { useCombobox } from "@carlnotes/core/hooks/useCombobox"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, ChevronDown, Plus, X } from "lucide-react-native"

import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { SessionTextInput } from "@/components/session/SessionTextInput"
import { Sheet } from "./Sheet"

/**
 * Adapts the web's searchable multiple choice picker to a native sheet.
 */
export function MultiCombobox({
	label,
	options,
	values,
	onUpdateValues,
	isSingleSelect = false,
	isDisabled,
	placeholder,
	emptyLabel,
	onNewOption,
	newOptionLabel = "New topic",
	isLabelHidden = false,
	isChoiceMissing = false,
	onOpenChange,
	onRetry,
}: {
	label: string
	options: { value: string; label: string }[]
	values: string[]
	onUpdateValues: (values: string[]) => void
	isSingleSelect?: boolean
	isDisabled?: boolean
	placeholder: string
	emptyLabel: string
	onNewOption?: () => void
	newOptionLabel?: string
	// the label names the picker for a screen reader alone
	isLabelHidden?: boolean
	// true if the form opened because of this choice. its trigger has a red border
	isChoiceMissing?: boolean
	onOpenChange?: (open: boolean) => void
	onRetry?: () => void
}) {
	// The web popover and native sheet share search, selection and closing behavior.

	const { isOpen, setOpen, filter, setFilter, shownOptions, triggerLabel, chooseOption } = useCombobox({
		options,
		values,
		onUpdateValues,
		placeholder,
		isSingleSelect,
	})
	return (
		<View className="gap-2">
			{!isLabelHidden && <Text className="text-sm font-medium">{label}</Text>}
			<Button
				variant="outline"
				disabled={isDisabled}
				accessibilityLabel={label}
				className={cn("justify-between", isChoiceMissing && "border-destructive")}
				onPress={() => {
					setOpen(true)
					onOpenChange?.(true)
				}}
			>
				<Text numberOfLines={isSingleSelect ? 1 : undefined} className="flex-1 text-left">
					{triggerLabel}
				</Text>
				<Icon as={ChevronDown} className="size-4" />
			</Button>
			{!isSingleSelect && (
				<View className="flex-row flex-wrap gap-1.5">
					{values.map((value) => (
						<Button
							key={value}
							variant="secondary"
							size="sm"
							className="rounded-full"
							accessibilityLabel={`Remove ${options.find((option) => option.value === value)?.label ?? value}`}
							onPress={() => chooseOption(value)}
						>
							<Text>{options.find((option) => option.value === value)?.label ?? value}</Text>
							<Icon as={X} className="size-3" />
						</Button>
					))}
				</View>
			)}
			{isOpen && (
				<Sheet
					title={label}
					onClose={() => {
						setOpen(false)
						onOpenChange?.(false)
					}}
				>
					<SessionTextInput label={`Search ${label.toLowerCase()}`} value={filter} onChangeText={setFilter} />
					{shownOptions.map((option) => (
						<Button
							key={option.value}
							variant="ghost"
							className="min-h-12 justify-start"
							accessibilityLabel={option.label}
							accessibilityState={{ selected: values.includes(option.value) }}
							onPress={() => chooseOption(option.value)}
						>
							<Text className="flex-1 text-left">{option.label}</Text>
							{values.includes(option.value) && <Icon as={Check} className="size-4 text-link" />}
						</Button>
					))}
					{onRetry && (
						<Button variant="ghost" accessibilityLabel="Retry loading options" onPress={onRetry}>
							<Text>Retry loading options</Text>
						</Button>
					)}
					{!onRetry && !shownOptions.length && <Text className="text-sm text-muted-foreground">{emptyLabel}</Text>}
					{onNewOption && (
						<Button
							variant="ghost"
							className="justify-start"
							accessibilityLabel={newOptionLabel}
							onPress={() => {
								setOpen(false)
								onNewOption()
							}}
						>
							<Icon as={Plus} className="size-4" />
							<Text>{newOptionLabel}</Text>
						</Button>
					)}
				</Sheet>
			)}
		</View>
	)
}
