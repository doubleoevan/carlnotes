import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { HomeSkeleton } from "./HomeSkeleton"

const meta = {
	title: "Layout/HomeSkeleton",
	component: HomeSkeleton,
	args: { includeNews: true },
} satisfies Meta<typeof HomeSkeleton>
export default meta

export const Default: StoryObj<typeof meta> = {}
