import { fetchLeaderTeams } from "@carlnotes/client/teamClient"
import { SECURITY_MODEL_UNAVAILABLE_LINE } from "@carlnotes/contracts/inspectionProviders"
import { toInspectionSizeText } from "@carlnotes/contracts/inspections"
import {
	NEW_INSPECTION_SECURITY_STORY_REQUESTS,
	NEW_INSPECTION_STORY_REQUESTS,
	NEW_INSPECTION_STORY_STATES,
	NEW_INSPECTION_STORY_TEAM,
	NEW_INSPECTION_WITHOUT_OPUS_STORY_REQUESTS,
} from "@carlnotes/core/lib/newInspectionStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, userEvent, waitFor, within } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { mockUserTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { findLoadedDialog, showMouseFocus } from "../../../.storybook/play"
import { NewInspectionDialog } from "./NewInspectionDialog"

// the dialog empty, over the limit with its workspaces table, with workspaces picked and their estimate, the schedule,
// and the visibility, a Security inspection with its flag on, on the platform's model and on an own key, an own key
// without Claude Opus turning Security off, each refusal shown in place, from a team page's chooser, and Right Arrow
// filling the empty url field. its requests answer at once and reach no api, list the kinds as the live flags do, and
// its tags field reads the signed-in user's topic feed
const meta = {
	title: "Inspection/NewInspectionDialog",
	component: NewInspectionDialog,
	// the provider reads the route, so it renders here, inside the story's router, instead of in a decorator
	render: (args) => (
		<TopicFeedProvider>
			<NewInspectionDialog {...args} />
		</TopicFeedProvider>
	),
	args: { requests: NEW_INSPECTION_STORY_REQUESTS, onCreated: fn(), onClose: fn() },
	// the user's topic feed, with no connected repositories or teams the user leads
	beforeEach: () => {
		mockUserTopicFeed()
		mocked(fetchLeaderTeams).mockResolvedValue([])
	},
} satisfies Meta<typeof NewInspectionDialog>
export default meta
type Story = StoryObj<typeof meta>
export const Empty: Story = {}

// A connected repository gets a visible focus ring even when the browser hides keyboard focus cues.
export const ConnectedRepositories: Story = {
	args: {
		requests: {
			...NEW_INSPECTION_STORY_REQUESTS,
			readInstalledRepositories: async () => ({
				repositories: [
					{ id: "76729fe7-cd67-4267-b09e-354388cde931", fullName: "roastery-labs/bean-market", isPrivate: false },
				],
			}),
		},
	},
	play: async ({ canvasElement }) => {
		// Check the default focus without opening the picker or the phone keyboard.
		const page = within(canvasElement.ownerDocument.body)
		const picker = await page.findByRole("button", { name: "Connected repositories" })
		await expect(picker).toHaveTextContent("Choose a repository")
		if (document.hasFocus()) {
			await waitFor(() => expect(picker).toHaveFocus())
			await showMouseFocus()
			await expect(picker).toHaveFocus()
			await expect(getComputedStyle(picker).boxShadow).toContain("3px")
		}
	},
}

export const OverSizeLimit: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.overSizeLimit } }
export const PrivateRepository: Story = {
	args: { initialState: NEW_INSPECTION_STORY_STATES.privateRepository },
	play: async ({ canvasElement }) => {
		// Keep the default visible for manual review.
		await findLoadedDialog()
		const page = within(canvasElement.ownerDocument.body)
		const visibility = await page.findByRole("combobox", { name: "Visibility" })
		await expect(visibility).toHaveTextContent("invite")
		await expect(page.getByText("Private repos can’t have public inspections.")).toBeVisible()
	},
}
export const ModulesPicked: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.modulesPicked } }
export const EstimateRange: Story = {
	args: { initialState: NEW_INSPECTION_STORY_STATES.estimateRange },
	play: async ({ canvasElement }) => {
		// Keep the quoted range visible without a second point estimate.
		await findLoadedDialog()
		const dialog = within(canvasElement.ownerDocument.body)
		await expect(await dialog.findByText("between $266 and $467")).toBeVisible()
		await expect(dialog.queryByText("$361")).not.toBeInTheDocument()
	},
}

// Security with its flag on: invite only by default, Claude Opus 5.6 the one model, and Start inspection enabled
export const Security: Story = {
	args: { initialState: NEW_INSPECTION_STORY_STATES.security, requests: NEW_INSPECTION_SECURITY_STORY_REQUESTS },
	play: async ({ canvasElement }) => {
		// Leave the restriction notes and selected model in view for review.
		await findLoadedDialog()
		const dialog = within(canvasElement.ownerDocument.body)
		await expect(await dialog.findByRole("combobox", { name: "Inspection kind" })).toHaveTextContent("Security")
		await expect(dialog.getByRole("combobox", { name: "Visibility" })).toHaveTextContent("invite")
		await expect(dialog.getByText("Security inspections can't be public.")).toBeVisible()
		await expect(dialog.getByRole("combobox", { name: "AI model" })).toHaveTextContent("Claude Opus 5.6")
		await expect(dialog.getByText("Security models are restricted.")).toBeVisible()
		await expect(dialog.getByRole("button", { name: "Start inspection" })).toBeEnabled()
	},
}

// Security on an own key names the account's Claude Opus model and offers no model choice
export const SecurityOwnKey: Story = {
	args: {
		initialState: NEW_INSPECTION_STORY_STATES.securityCustomerModel,
		requests: NEW_INSPECTION_SECURITY_STORY_REQUESTS,
	},
	play: async ({ canvasElement }) => {
		// the model line in place of the model choice
		await findLoadedDialog()
		const dialog = within(canvasElement.ownerDocument.body)
		await expect(
			await dialog.findByText("Carl reads with anthropic.claude-opus-5-5-v1:0 on your account."),
		).toBeVisible()
		await expect(dialog.queryByRole("combobox", { name: "AI model" })).toBeNull()
	},
}

// an own key without Claude Opus, where picking Security toasts why, turns Security off under its own name, and
// previews Performance again
export const OwnKeyWithoutOpus: Story = {
	args: {
		initialState: NEW_INSPECTION_STORY_STATES.customerModelWithoutOpus,
		requests: NEW_INSPECTION_WITHOUT_OPUS_STORY_REQUESTS,
	},
	play: async ({ canvasElement }) => {
		// pick Security, which the own key can't run
		const dialog = within(canvasElement.ownerDocument.body)
		const inspectionKind = await dialog.findByRole("combobox", { name: "Inspection kind" })
		await userEvent.click(inspectionKind)
		await userEvent.click(await dialog.findByRole("option", { name: "Security" }))

		// the toast once it fades in, and Performance back in the kind line
		await waitFor(() => expect(dialog.getByText(SECURITY_MODEL_UNAVAILABLE_LINE)).toBeVisible())
		await waitFor(() => expect(inspectionKind).toHaveTextContent("Performance"))
		await expect(await dialog.findByRole("button", { name: "Start inspection" })).toBeEnabled()

		// Security stays listed under its own name but can't be picked
		await waitFor(() => expect(getComputedStyle(inspectionKind).pointerEvents).not.toBe("none"))
		await userEvent.click(inspectionKind)
		await expect(await dialog.findByRole("option", { name: "Security" })).toHaveAttribute("aria-disabled", "true")
	},
}

export const Paused: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.paused } }
export const OverRepositoryLimit: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.overRepositoryLimit } }
export const Short: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.short } }
export const FromTeam: Story = { args: { initialTeam: NEW_INSPECTION_STORY_TEAM } }

// Right Arrow in the empty url field fills in https://github.com/, and Performance is the kind picked
export const RightArrowFill: Story = {
	play: async ({ canvasElement }) => {
		const dialog = within(canvasElement.ownerDocument.body)
		await expect(dialog.getByRole("combobox", { name: "Inspection kind" })).toHaveTextContent("Performance")
		await userEvent.click(dialog.getByLabelText("Enter a GitHub repository"))
		await userEvent.keyboard("{ArrowRight}")
		await expect(dialog.getByLabelText("Enter a GitHub repository")).toHaveValue("https://github.com/")
	},
}

// Offer the bounded read before the owner optionally narrows it.
export const PickAndStart: Story = {
	play: async ({ canvasElement, args }) => {
		// Preview a bounded read and allow an immediate start.
		await findLoadedDialog()
		const dialog = within(canvasElement.ownerDocument.body)
		await userEvent.type(
			dialog.getByLabelText("Enter a GitHub repository"),
			"https://github.com/roastery-labs/bean-market",
		)
		await userEvent.click(dialog.getByRole("button", { name: "Estimate cost" }))
		await expect(await dialog.findByText(/Carl reads what fits and lists skipped files/)).toBeVisible()
		await expect(dialog.getByRole("columnheader", { name: "Workspace" })).toBeVisible()
		await expect(dialog.getByRole("button", { name: "Start inspection" })).toBeEnabled()

		// a pick previews again with its estimate under the table and the size at the right, with the title, the tags,
		// the schedule, and the visibility above the table
		await userEvent.click(dialog.getByRole("switch", { name: "apps/checkout-api" }))
		await expect(await dialog.findByText("$369")).toBeVisible()
		await expect(dialog.getByText(toInspectionSizeText(12_400_000))).toBeVisible()
		await expect(dialog.getByRole("combobox", { name: "Frequency" })).toHaveTextContent("Monthly")
		await expect(dialog.getByRole("combobox", { name: "Scheduled week" })).toHaveTextContent("First")
		await expect(dialog.getByRole("combobox", { name: "Scheduled day" })).toHaveTextContent("Monday")
		await expect(dialog.getByRole("combobox", { name: "Visibility" })).toBeVisible()
		await expect(dialog.queryByRole("button", { name: "Estimate cost" })).toBeNull()

		// the title starts on the repository's default title, as the edit form's title field
		await expect(dialog.getByRole("textbox", { name: /Title/ })).toHaveValue("Bean Market Performance inspection")

		// the model picker updates the price without starting another inspection
		const aiModel = dialog.getByRole("combobox", { name: "AI model" })
		await expect(aiModel).toHaveTextContent("Claude Opus 5.6")
		await userEvent.click(aiModel)
		await userEvent.click(await dialog.findByRole("option", { name: "GPT-6.2 Sol" }))
		await expect(await dialog.findByText("$319")).toBeVisible()
		await waitFor(() => expect(dialog.getByRole("combobox", { name: "AI model" })).toHaveTextContent("GPT-6.2 Sol"))

		// Cancel and Start inspection, and nothing is created until the start
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled()
		await expect(args.onCreated).not.toHaveBeenCalled()
		await userEvent.click(dialog.getByRole("button", { name: "Start inspection" }))
		await expect(args.onCreated).toHaveBeenCalledWith("topic-bean-market")
	},
}

// Switching types refreshes the estimate in the same form, including when the user has edited the title.
export const ChangeInspectionKind: Story = {
	args: { initialState: NEW_INSPECTION_STORY_STATES.modulesPicked },
	play: async ({ canvasElement, args }) => {
		// Keep the existing workspace and title controls mounted.
		const dialog = within(canvasElement.ownerDocument.body)
		const title = dialog.getByRole("textbox", { name: /Title/ })
		const inspectionKind = dialog.getByRole("combobox", { name: "Inspection kind" })
		await userEvent.click(inspectionKind)
		await userEvent.click(await dialog.findByRole("option", { name: "Code Quality" }))
		await waitFor(() => expect(title).toHaveValue("Bean Market Code Quality inspection"))
		await expect(await dialog.findByRole("switch", { name: "apps/checkout-api" })).toBeChecked()

		// Only the suggested title follows the selection.
		await userEvent.clear(title)
		await userEvent.type(title, "Storefront")
		await userEvent.click(inspectionKind)
		await userEvent.click(await dialog.findByRole("option", { name: "Tech Stack" }))
		await waitFor(() => expect(dialog.getByRole("combobox", { name: "Frequency" })).toHaveTextContent("Monthly"))

		// the owner can switch to weekly and back without losing the selected workspace or title
		const frequency = dialog.getByRole("combobox", { name: "Frequency" })
		await waitFor(() => expect(getComputedStyle(frequency).pointerEvents).not.toBe("none"))
		await userEvent.click(frequency)
		await userEvent.click(await dialog.findByRole("option", { name: "Weekly" }))
		await waitFor(() => expect(dialog.getByRole("combobox", { name: "Frequency" })).toHaveTextContent("Weekly"))
		await expect(dialog.queryByRole("combobox", { name: "Scheduled week" })).toBeNull()
		await waitFor(() => expect(getComputedStyle(frequency).pointerEvents).not.toBe("none"))
		await userEvent.click(frequency)
		await userEvent.click(await dialog.findByRole("option", { name: "Monthly" }))
		await expect(await dialog.findByRole("combobox", { name: "Scheduled week" })).toBeVisible()
		await expect(title).toHaveValue("Storefront")
		await expect(dialog.getByRole("button", { name: "Start inspection" })).toBeEnabled()
		await expect(args.onCreated).not.toHaveBeenCalled()
	},
}
