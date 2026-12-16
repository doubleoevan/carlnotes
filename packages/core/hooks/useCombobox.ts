import { useState } from "react"

type Option = { value: string; label: string }

/** A single choice replaces the selection and closes the list. Multiple choices toggle in place. */
export function useCombobox({
	options,
	values,
	onUpdateValues,
	placeholder,
	isSingleSelect,
	pinnedOption,
}: {
	options: Option[]
	values: string[]
	onUpdateValues: (values: string[]) => void
	placeholder: string
	// control single selection and pinning
	isSingleSelect: boolean
	pinnedOption?: Option
}): {
	// expose the menu and filter controls
	isOpen: boolean
	setOpen: (open: boolean) => void
	filter: string
	setFilter: (value: string) => void
	// list the visible and selected choices
	shownOptions: Option[]
	selectedOptions: Option[]
	triggerLabel: string
	chooseOption: (value: string) => void
} {
	// Keep the selection visible when the search filters out the selected row.
	const [isOpen, setIsOpen] = useState(false)
	const [filter, setFilter] = useState("")
	const query = filter.trim().toLowerCase()
	const shownOptions = options.filter((option) => option.label.toLowerCase().includes(query))
	// match selected values against regular and pinned options
	const allOptions = pinnedOption ? [...options, pinnedOption] : options
	const selectedOptions = allOptions.filter((option) => values.includes(option.value))
	// label the trigger by choice or count
	const triggerLabel = isSingleSelect
		? (selectedOptions[0]?.label ?? placeholder)
		: selectedOptions.length
			? `${selectedOptions.length} selected`
			: placeholder

	// Each new search starts with the complete list.
	function setOpen(open: boolean): void {
		setIsOpen(open)
		if (!open && isSingleSelect) {
			setFilter("")
		}
	}
	// close on a single choice
	function chooseOption(value: string): void {
		if (isSingleSelect) {
			setOpen(false)
			onUpdateValues([value])
			return
		}
		// toggle membership for multiple choices
		onUpdateValues(values.includes(value) ? values.filter((selected) => selected !== value) : [...values, value])
	}
	return { isOpen, setOpen, filter, setFilter, shownOptions, selectedOptions, triggerLabel, chooseOption }
}
