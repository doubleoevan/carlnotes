// the Scan Calendar's Filters menu: the Scans and Inspections kinds and the followed Topics, which reads the followed
// Topics' entries too, each with its icon, then the Daily, Weekly and Monthly frequencies and the Topics in name order,
// each under a divider
import type { ScanCalendarResponse } from "@carlnotes/contracts/scanCalendar"
import { toFrequencyLabel } from "@carlnotes/contracts/scheduleLabels"
import { SCAN_CALENDAR_FILTER_LABELS } from "../lib/scanCalendarCopy"
import { SCAN_CALENDAR_FILTER_FREQUENCIES, type ScanCalendarFilters } from "../lib/scanCalendarView"
import { visitAction } from "../lib/visitActions"
import type { FilterChoiceIcon } from "./InspectionFilter"
import type { ScanCalendarElements } from "./ScanCalendar"

// the kinds of entry a choice shows or hides
const ENTRY_KINDS_BY_FILTER_CHOICE = ["scan", "inspection", "skill"] as const

// each kind's, the followed Topics', and each frequency's icon
const FILTER_ICONS = {
	scan: "brews",
	inspection: "inspection",
	skill: "skill",
	followed: "followed",
	daily: "clock",
	weekly: "calendarDays",
	monthly: "calendarClock",
} as const satisfies Record<string, FilterChoiceIcon>

/**
 * Shows the Scan Calendar's Filters menu, whose choices each show or hide their entries.
 */
export function ScanCalendarFilterMenu({
	scanCalendar,
	filters,
	onFiltersChange,
	isFollowedShown,
	onFollowedShownChange,
	elements: {
		FilterMenu: { Menu, Group, Choice },
	},
}: {
	scanCalendar: ScanCalendarResponse | null
	filters: ScanCalendarFilters
	onFiltersChange: (filters: ScanCalendarFilters) => void
	isFollowedShown: boolean
	onFollowedShownChange: (isFollowedShown: boolean) => void
	elements: ScanCalendarElements
}) {
	// the kinds and the followed Topics, the frequencies, then each Topic in name order, with whether it shows
	const choices = [
		...ENTRY_KINDS_BY_FILTER_CHOICE.map((kind) => ({
			key: kind,
			icon: FILTER_ICONS[kind],
			label: SCAN_CALENDAR_FILTER_LABELS[kind],
			isSelected: filters.kinds[kind] ?? true,
			onSelect: () => {
				if (kind === "skill") {
					visitAction("visit_skill_action", { action: "filter" })
				}
				onFiltersChange({ ...filters, kinds: { ...filters.kinds, [kind]: !(filters.kinds[kind] ?? true) } })
			},
		})),
		{
			key: "followed",
			icon: FILTER_ICONS.followed,
			label: SCAN_CALENDAR_FILTER_LABELS.followed,
			isSelected: isFollowedShown,
			onSelect: () => onFollowedShownChange(!isFollowedShown),
		},
	]
	const frequencyChoices = SCAN_CALENDAR_FILTER_FREQUENCIES.map((frequency) => ({
		key: frequency,
		icon: FILTER_ICONS[frequency],
		label: toFrequencyLabel(frequency),
		isSelected: filters.frequencies[frequency],
		onSelect: () =>
			onFiltersChange({
				...filters,
				frequencies: { ...filters.frequencies, [frequency]: !filters.frequencies[frequency] },
			}),
	}))
	const topicChoices = [...(scanCalendar?.topics ?? [])]
		.sort((first, second) => first.name.localeCompare(second.name, undefined, { sensitivity: "base" }))
		.map((topic) => ({
			key: topic.id,
			label: topic.name,
			isSelected: !filters.hiddenTopicIds.includes(topic.id),
			onSelect: () =>
				onFiltersChange({ ...filters, hiddenTopicIds: toToggledClearedTopicIds(filters.hiddenTopicIds, topic.id) }),
		}))

	// the menu's value for a screen reader: every checked choice
	const valueLabel = [...choices, ...frequencyChoices, ...topicChoices]
		.filter((choice) => choice.isSelected)
		.map((choice) => choice.label)
		.join(", ")
	return (
		<Menu
			label={SCAN_CALENDAR_FILTER_LABELS.menu}
			buttonLabel={SCAN_CALENDAR_FILTER_LABELS.menu}
			valueLabel={valueLabel}
			triggerVariant="plain"
		>
			{choices.map(({ key, ...choice }) => (
				<Choice key={key} {...choice} />
			))}
			<Group label={SCAN_CALENDAR_FILTER_LABELS.frequency}>
				{frequencyChoices.map(({ key, ...choice }) => (
					<Choice key={key} {...choice} />
				))}
			</Group>
			{topicChoices.length > 0 && (
				<Group label={SCAN_CALENDAR_FILTER_LABELS.topics}>
					{topicChoices.map(({ key, ...choice }) => (
						<Choice key={key} {...choice} />
					))}
				</Group>
			)}
		</Menu>
	)
}

// the cleared Topics with the Topic added, or taken out if it was cleared
function toToggledClearedTopicIds(hiddenTopicIds: string[], topicId: string): string[] {
	return hiddenTopicIds.includes(topicId)
		? hiddenTopicIds.filter((hiddenTopicId) => hiddenTopicId !== topicId)
		: [...hiddenTopicIds, topicId]
}
