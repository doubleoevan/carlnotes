import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { DESKTOP_VIEWPORT_GLOBALS, PHONE_VIEWPORT_GLOBALS } from "../../.storybook/viewports"
import { TrustPage } from "./TrustPage"

const meta = {
	title: "Pages/TrustPage",
	component: TrustPage,
	parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TrustPage>

export default meta
type Story = StoryObj<typeof meta>

// Check table overflow at 375 pixels and the centered page at 1280 pixels.
export const PhoneLight: Story = { globals: { ...PHONE_VIEWPORT_GLOBALS, theme: "light" } }
export const PhoneDark: Story = { globals: { ...PHONE_VIEWPORT_GLOBALS, theme: "dark" } }
export const DesktopLight: Story = { globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "light" } }
export const DesktopDark: Story = { globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "dark" } }
