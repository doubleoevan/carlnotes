import { useCombobox } from "@carlnotes/core/hooks/useCombobox"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, ChevronsUpDown, Plus, X } from "lucide-react"
import { useId } from "react"
import { Badge } from "@/components/primitives/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import {
	FIELD_TRIGGER_CLASS,
	MENU_OPTION_CLASS,
	MENU_OPTION_SELECTED_CLASS,
	MENU_SEARCH_FIELD_CLASS,
} from "@/lib/styleClasses"
import { focusSearchField } from "@/lib/utils"

// one choice the combobox offers
export type ComboboxOption = { value: string; label: string }

/**
 * A multi-select combobox: the selected options are removable pills, and the filtered options list is a popover dropdown.
 */
export function MultiCombobox({
	id,
	triggerClassName,
	options,
	values,
	onUpdateValues,
	isSingleSelect = false,
	isDisabled,
	placeholder = "Select a few…",
	emptyLabel = "Nothing to select.",
	newOptionLabel,
	onNewOption,
	pinnedOption,
	isRequired,
	isChoiceMissing,
}: {
	// the trigger's id, which a field label names it by
	id?: string
	triggerClassName?: string
	options: ComboboxOption[]
	values: string[]
	onUpdateValues: (values: string[]) => void
	isSingleSelect?: boolean
	isDisabled?: boolean
	placeholder?: string
	emptyLabel?: string
	// the row under the list that makes an option instead of picking one, left out when nothing handles it
	newOptionLabel?: string
	onNewOption?: () => void
	// an option that sits under the scrolling list instead of in it, so a long list never hides it
	pinnedOption?: ComboboxOption
	// a required field. a button takes no aria-required, so the trigger's description says it
	isRequired?: boolean
	// true if the form opened because this choice is missing. the trigger takes the focus and a red border
	isChoiceMissing?: boolean
}) {
	// The web popover and native sheet share search, selection and closing behavior.
	const triggerTextId = useId()
	const { isOpen, setOpen, filter, setFilter, shownOptions, selectedOptions, triggerLabel, chooseOption } = useCombobox(
		{ options, values, onUpdateValues, placeholder, isSingleSelect, pinnedOption },
	)
	return (
		<div className="min-w-0">
			{/* the selected options as pills, each removable without opening the list */}
			{!isSingleSelect && selectedOptions.length > 0 && (
				<div className="mb-1.5 flex flex-wrap gap-1.5">
					{selectedOptions.map((option) => (
						<Badge key={option.value} variant="secondary" className="gap-1">
							{option.label}
							<button type="button" aria-label={`Remove ${option.label}`} onClick={() => chooseOption(option.value)}>
								<X className="size-3" />
							</button>
						</Badge>
					))}
				</div>
			)}
			{/* modal so the popover brings its own scroll lock. inside a dialog, the dialog's lock blocks touchmove
		        on everything portalled outside it, which leaves the list unscrollable on a phone */}
			<Popover open={isOpen} onOpenChange={setOpen} modal>
				<PopoverTrigger asChild>
					<button
						id={id}
						// biome-ignore lint/a11y/noAutofocus: the form opened because of this choice
						autoFocus={isChoiceMissing}
						disabled={isDisabled}
						aria-describedby={id ? triggerTextId : undefined}
						type="button"
						className={cn(
							FIELD_TRIGGER_CLASS,
							"disabled:cursor-not-allowed disabled:opacity-50",
							"min-w-0 gap-2",
							isChoiceMissing && "border-destructive",
							triggerClassName,
						)}
					>
						<span
							id={triggerTextId}
							className={cn("min-w-0 truncate", selectedOptions.length === 0 && "text-muted-foreground")}
						>
							{triggerLabel}
							{isRequired && <span className="sr-only">, required</span>}
						</span>
						<ChevronsUpDown className="size-4 shrink-0 opacity-50" />
					</button>
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className="w-(--radix-popover-trigger-width)"
					bodyClassName="p-1"
					onOpenAutoFocus={focusSearchField}
				>
					{/* the filter input, then the rows it leaves */}
					<input
						value={filter}
						onChange={(event) => setFilter(event.target.value)}
						placeholder="Search…"
						aria-label="Filter the list"
						className={MENU_SEARCH_FIELD_CLASS}
					/>
					<div className="max-h-56 overflow-y-auto">
						{/* a selected row is highlighted, with its check on the right */}
						{shownOptions.map((option) => (
							<button
								key={option.value}
								type="button"
								onClick={() => chooseOption(option.value)}
								className={cn(MENU_OPTION_CLASS, values.includes(option.value) && MENU_OPTION_SELECTED_CLASS)}
							>
								<span className="min-w-0 flex-1 truncate">{option.label}</span>
								{values.includes(option.value) && <Check className="text-primary size-4 shrink-0" />}
							</button>
						))}
					</div>
					{/* the empty label if there is nothing to offer, or the no-match line if the filter left no option */}
					{shownOptions.length === 0 && (
						<p className="text-muted-foreground px-2 py-2 text-sm">
							{options.length === 0 ? emptyLabel : "Nothing matches."}
						</p>
					)}
					{/* the pinned option toggles like any other row, from under the list where it always shows */}
					{pinnedOption && (
						<button
							type="button"
							onClick={() => chooseOption(pinnedOption.value)}
							className={cn(
								MENU_OPTION_CLASS,
								"text-link",
								values.includes(pinnedOption.value) && MENU_OPTION_SELECTED_CLASS,
							)}
						>
							<Plus className="size-4 shrink-0" />
							<span className="min-w-0 flex-1 truncate">{pinnedOption.label}</span>
							{values.includes(pinnedOption.value) && <Check className="text-primary size-4 shrink-0" />}
						</button>
					)}
					{/* the new-option row completes the list, allowing the caller to click it */}
					{onNewOption && (
						<button
							type="button"
							onClick={() => {
								setOpen(false)
								onNewOption()
							}}
							className={cn(MENU_OPTION_CLASS, "text-link")}
						>
							<Plus className="size-4 shrink-0" />
							{newOptionLabel ?? "New"}
						</button>
					)}
				</PopoverContent>
			</Popover>
		</div>
	)
}
