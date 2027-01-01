import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { type ComponentProps, type ComponentRef, useRef, useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { InspectionReportButton, InspectionReportCardDialog } from "./InspectionReportCard"

// the report card sheet as a member reads it with Fix all and as a visitor reads it without, each opened from a
// trigger, and the Inspection report button. no story reads the api
const meta = {
	title: "Inspection/InspectionReportCard",
	component: ReportCardExample,
	parameters: { webReference: "apps/web/src/components/inspection/InspectionReportCard.tsx, as a native bottom sheet" },
} satisfies Meta<typeof ReportCardExample>
export default meta
type Story = StoryObj<typeof meta>

// the sheet as each reader reads it
export const Member: Story = { args: INSPECTION_REPORT_CARD_STORY_READS.member }
export const Visitor: Story = { args: INSPECTION_REPORT_CARD_STORY_READS.visitor }

// the Inspection report button in the highlight color, as the issues card's top right corner shows it, which opens the
// report card
export const OpenButton: Story = {
	args: INSPECTION_REPORT_CARD_STORY_READS.member,
	render: (args) => (
		<View className="items-end">
			<InspectionReportButton topic={INSPECTION_REPORT_CARD_STORY_TOPIC} {...args} onOpenSubject={() => undefined} />
		</View>
	),
}

// mount the sheet from a persistent trigger, so closing it returns focus there
function ReportCardExample(
	props: Pick<ComponentProps<typeof InspectionReportCardDialog>, "reportCard" | "canFixAll" | "coverage">,
) {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<View>
			<Button ref={triggerRef} accessibilityLabel="Report" onPress={() => setIsOpen(true)}>
				<Text>Report</Text>
			</Button>
			{isOpen && (
				<InspectionReportCardDialog
					{...props}
					topic={INSPECTION_REPORT_CARD_STORY_TOPIC}
					triggerRef={triggerRef}
					onOpenSubject={() => undefined}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}

export const Partial: Story = { args: INSPECTION_REPORT_CARD_STORY_READS.partial }

// a finished read that missed follow-up checks: each of them by name, and no partial label
export const MissedChecks: Story = { args: INSPECTION_REPORT_CARD_STORY_READS.missedChecks }

export const Ungraded: Story = { args: INSPECTION_REPORT_CARD_STORY_READS.ungraded }
