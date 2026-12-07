import type { RatingWithFeedbackElements } from "@carlnotes/core/components/RatingWithFeedback"
import { cn } from "@carlnotes/nightshift/classNames"
import { FIELD_CLASS } from "@carlnotes/nightshift/field"
import { BottomSheetTextInput, useBottomSheetInternal } from "@gorhom/bottom-sheet"
import type { ComponentProps, ComponentType } from "react"
import { TextInput, type TextInputProps } from "react-native"
import { withUniwind } from "uniwind"
import { toTypeRoleStyle } from "@/typeRoleStyles"

// the text input a bottom sheet lifts above the keyboard, with Nightshift classes
const SheetTextInput = withUniwind(BottomSheetTextInput)

/** Returns the sheet's own text input inside a bottom sheet, which rises above the keyboard, and a plain one outside. */
export function useFieldTextInput(): ComponentType<TextInputProps> {
	return useBottomSheetInternal(true) ? SheetTextInput : TextInput
}

type FeedbackInputProps = ComponentProps<RatingWithFeedbackElements["Input"]> & { className: string }

/** Draws the keyboard-aware feedback field for findings and topic memories. */
export function FeedbackInput({
	label,
	placeholder,
	value,
	maxLength,
	isDisabled,
	onChange,
	className,
}: FeedbackInputProps) {
	return (
		<SheetTextInput
			accessibilityLabel={label}
			placeholder={placeholder}
			value={value}
			maxLength={maxLength}
			editable={!isDisabled}
			onChangeText={onChange}
			style={toTypeRoleStyle("caption")}
			className={cn(FIELD_CLASS, className, "border px-3 text-foreground placeholder:text-muted-foreground")}
			returnKeyType="done"
		/>
	)
}
