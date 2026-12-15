import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { SignupPage } from "./SignupPage"

// Exercise the same visitor layout and route hooks as the public page.
const meta = {
	title: "Pages/SignupPage",
	component: SignupPage,
	parameters: { session: "visitor", tanstack: { router: { route: { path: "/signup" }, query: {} } } },
} satisfies Meta<typeof SignupPage>
export default meta
export const Default: StoryObj<typeof meta> = {}
