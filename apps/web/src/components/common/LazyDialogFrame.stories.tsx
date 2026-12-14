// the dialog frame a lazily loaded dialog shows while its code loads, and with Cancel and Try again if the load fails
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { fn } from "storybook/test"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { LazyDialogFrame } from "./LazyDialogFrame"

const meta = {
	title: "Common/LazyDialogFrame",
	component: LazyDialogFrame,
	args: { isFailed: false, onClose: fn(), onRetry: fn() },
	// an open modal covers the page, so each story on the docs page gets its own frame
	parameters: { docs: toOwnFrameDocs(320) },
} satisfies Meta<typeof LazyDialogFrame>

export default meta
type Story = StoryObj<typeof meta>

// the dialog's code is still loading
export const Loading: Story = {}

// the dialog's code failed to load, with Cancel and Try again
export const Failed: Story = { args: { isFailed: true } }

// a failed dialog that has no way to close, so only Try again shows
export const FailedWithoutClose: Story = { args: { isFailed: true, onClose: undefined } }
