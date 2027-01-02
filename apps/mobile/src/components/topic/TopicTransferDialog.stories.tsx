// the sheet that offers an admin's Inspections to another person, before an offer and while an offer is open
import { TopicTransferDialog as SharedTopicTransferDialog } from "@carlnotes/core/components/TopicTransferDialog"
import { TRANSFER_STORY_STATES, TRANSFER_STORY_TOPIC_ID } from "@carlnotes/core/lib/topicTransferStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { TOPIC_TRANSFER_DIALOG_ELEMENTS } from "./TopicTransferDialog"

// the app's elements with a fixed transfer state, so no story reaches the api
const meta: Meta<typeof SharedTopicTransferDialog> = {
	title: "Topic/TopicTransferDialog",
	component: SharedTopicTransferDialog,
	decorators: [
		(Story) => (
			<QueryClientProvider client={STORY_QUERY_CLIENT}>
				<Story />
			</QueryClientProvider>
		),
	],
	args: {
		topicId: TRANSFER_STORY_TOPIC_ID,
		signedInUserId: "user-laura",
		topicTransferState: TRANSFER_STORY_STATES.nobodyPicked,
		onClose: () => {},
		elements: TOPIC_TRANSFER_DIALOG_ELEMENTS,
	},
	parameters: { webReference: "apps/web/src/components/topic/TopicTransferDialog.tsx, as a native sheet" },
}
export default meta
type Story = StoryObj<typeof meta>
export const NobodyPicked: Story = {}
export const PersonPicked: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.userPicked } }
export const EmailAddressPicked: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.emailPicked } }
export const OpenOffer: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.offered } }
export const OfferToUnverifiedUser: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.unverifiedEmail } }
export const PartlyOfferedInspections: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.partlyOffered } }
export const FailedEmail: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.emailFailed } }
export const UnfinishedInspection: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.unfinishedInspection } }
export const Loading: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.loading } }
export const LoadFailed: Story = { args: { topicTransferState: TRANSFER_STORY_STATES.loadFailed } }

// the search inside the sheet needs a query client
const STORY_QUERY_CLIENT = new QueryClient()
