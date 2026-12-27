import {
	TEST_INSPECTION_OWNER_TOPICS,
	TEST_OWN_PROFILE_TOPICS,
	TEST_OWNER_TOPICS,
} from "@carlnotes/contracts/activityTestFixtures"
import type { Meta, StoryObj } from "@storybook/react-native"
import { OwnerTopicsTable } from "./OwnerTopicsTable"

// a daily topic with this month's scans and a weekly invite topic with emails off, as the web's story shows them
const meta = {
	title: "Table/OwnerTopicsTable",
	component: OwnerTopicsTable,
	parameters: { surface: "card", webReference: "apps/web/src/components/table/OwnerTopicsTable.tsx at 375px" },
	args: { topics: TEST_OWNER_TOPICS, onReloadPage: () => undefined },
} satisfies Meta<typeof OwnerTopicsTable>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Empty: Story = { args: { topics: [] } }

// two scan topics, then two inspection topics, whose Schedule shows how often their inspections run
export const WithInspections: Story = {
	args: { topics: [...TEST_OWNER_TOPICS, ...TEST_INSPECTION_OWNER_TOPICS] },
}

// the user's own profile: each row names its team or owner, and a team topic another member owns shows no owner's
// controls
export const OnProfile: Story = { args: { topics: TEST_OWN_PROFILE_TOPICS, profileUserId: "user-carl" } }
