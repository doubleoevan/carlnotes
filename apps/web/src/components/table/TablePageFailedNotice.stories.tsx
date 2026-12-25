// the line over a table whose page failed to load, with its Try again button
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, userEvent, within } from "storybook/test"
import { TablePageFailedNotice } from "./TablePageFailedNotice"

const meta = {
	title: "Table/TablePageFailedNotice",
	component: TablePageFailedNotice,
	args: { message: "Couldn't load the invites.", retryLabel: "Try loading the invites again", onRetry: fn() },
	argTypes: {
		message: { control: "text" },
		retryLabel: { control: "text" },
		onRetry: { control: false },
	},
	// the table cards the line sits in
	parameters: { surface: "card" },
} satisfies Meta<typeof TablePageFailedNotice>

export default meta
type Story = StoryObj<typeof meta>

// a failed page whose button loads the page again
export const TryAgain: Story = {
	play: async ({ args, canvasElement }) => {
		await userEvent.click(within(canvasElement).getByRole("button", { name: args.retryLabel }))
		await expect(args.onRetry).toHaveBeenCalledTimes(1)
	},
}
