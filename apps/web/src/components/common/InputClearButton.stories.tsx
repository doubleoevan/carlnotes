// the × that clears a text field, at the right of a filled field as the Topic Post link field and the search bar draw it
import { TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, userEvent } from "storybook/test"
import { InputClearButton } from "./InputClearButton"

const meta = {
	title: "Common/InputClearButton",
	component: InputClearButton,
	args: { label: TOPIC_POST_LABELS.clearLink, onClear: fn() },
	// the field's fill behind the button, as the link field draws it
	render: (args) => (
		<div className="bg-input flex max-w-sm items-center rounded-md border pl-3">
			<span className="flex-1 truncate text-sm">https://example.com/essays/flat-burrs-for-light-roasts</span>
			<InputClearButton {...args} />
		</div>
	),
	parameters: { surface: "card" },
} satisfies Meta<typeof InputClearButton>

export default meta
type Story = StoryObj<typeof meta>

// the link field's ×, named for a screen reader, which clears the field on a click
export const LinkField: Story = {
	play: async ({ args, canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Clear link" }))
		await expect(args.onClear).toHaveBeenCalledTimes(1)
	},
}
