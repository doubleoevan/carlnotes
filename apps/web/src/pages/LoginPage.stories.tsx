import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { LoginPage } from "./LoginPage"

// Exercise the same visitor layout and route hooks as the public page.
const meta = {
	title: "Pages/LoginPage",
	component: LoginPage,
	parameters: { session: "visitor", tanstack: { router: { route: { path: "/login" }, query: {} } } },
} satisfies Meta<typeof LoginPage>
export default meta
export const Default: StoryObj<typeof meta> = {}
