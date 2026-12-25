// the end of a scrolling list, which asks for more items once it scrolls into view
import { cn } from "@carlnotes/nightshift/classNames"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useState } from "react"
import { expect, waitFor } from "storybook/test"
import { useScrollRegionTabStop } from "@/hooks/useScrollRegionTabStop"
import { SCROLL_REGION_FOCUS_CLASS } from "@/lib/styleClasses"
import { ListEnd } from "./ListEnd"

const meta = {
	title: "Common/ListEnd",
	component: ListEnd,
	args: { onEndReached: () => {} },
	argTypes: { onEndReached: { control: false } },
} satisfies Meta<typeof ListEnd>

export default meta
type Story = StoryObj<typeof meta>

// a scrolling list that starts with twenty rows and adds five the first time its end shows
export const LoadsOlderRows: Story = {
	render: () => {
		const [rowCount, setRowCount] = useState(20)
		const listTabStop = useScrollRegionTabStop<HTMLUListElement>()
		return (
			<ul {...listTabStop} aria-label="Rows" className={cn("h-48 w-64 overflow-y-auto", SCROLL_REGION_FOCUS_CLASS)}>
				{Array.from({ length: rowCount }, (_, index) => `Row ${index + 1}`).map((rowName) => (
					<li key={rowName} className="p-2 text-sm">
						{rowName}
					</li>
				))}
				{rowCount === 20 && (
					<li>
						<ListEnd onEndReached={() => setRowCount(25)} />
					</li>
				)}
			</ul>
		)
	},
	play: async ({ canvas }) => {
		// the end is below the fold, so the list keeps its first rows until it scrolls
		expect(canvas.queryByText("Row 25")).toBeNull()
		canvas.getByText("Row 20").scrollIntoView()
		await waitFor(() => expect(canvas.getByText("Row 25")).toBeInTheDocument())
	},
}
