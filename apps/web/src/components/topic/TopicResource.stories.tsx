import { fetchLeaderTeams } from "@carlnotes/client/teamClient"
import { sendMakeSkill } from "@carlnotes/client/topicClient"
import { fetchTopicFindingLinkPreview } from "@carlnotes/client/topicFindingClient"
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import {
	RELEASES_STORY_ADMIN_TOPIC,
	STORY_SKILL_WITHOUT_TEAM,
	VITE_STORY_SKILL,
} from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent, waitFor, within } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { mockUserTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { findLoadedDialog, findVisibleByRole } from "../../../.storybook/play"
import { PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { TopicResource } from "./TopicResource"

// the row of a new major version as an admin sees it
const meta = {
	title: "Topic/TopicResource",
	component: TopicResource,
	// the Skill form reads the signed-in user's topic feed for the known tags
	render: (args) => (
		<TopicFeedProvider>
			<TopicResource {...args} />
		</TopicFeedProvider>
	),
	args: {
		resource: toTestTopicFinding({ findingId: "release-eslint", title: "eslint 10.0.0", canMakeSkill: true }),
		rank: 2,
		topic: RELEASES_STORY_ADMIN_TOPIC,
		isRatable: true,
		isBookmarkable: true,
		topicFeedHandlers: {
			openTopicFinding: fn(),
			consumeTopicFinding: fn(),
			rateTopicFinding: fn(),
			bookmarkTopicFinding: fn(),
			keepTopicFindingReactions: fn(),
		},
	},
	beforeEach: () => {
		mockUserTopicFeed()
		mocked(fetchTopicFindingLinkPreview).mockResolvedValue(null)
		mocked(fetchLeaderTeams).mockResolvedValue([])
		mocked(sendMakeSkill).mockResolvedValue(STORY_SKILL_WITHOUT_TEAM)
	},
	parameters: { session: "admin" },
} satisfies Meta<typeof TopicResource>
export default meta
type Story = StoryObj<typeof meta>

// returns whether an action is to the right of a one-line title, with both middles at the same height
function isActionBesideTitle(actionElement: HTMLElement, titleElement: HTMLElement): boolean {
	const actionBox = actionElement.getBoundingClientRect()
	const titleBox = titleElement.getBoundingClientRect()
	const middleDistance = Math.abs(actionBox.top + actionBox.bottom - titleBox.top - titleBox.bottom) / 2
	return actionBox.left > titleBox.right && middleDistance <= 1
}

// a press on the row opens the finding's popup, where the Make a Skill button is at the far right of the title
export const Default: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByText("eslint 10.0.0"))
		await expect(await findVisibleByRole("heading", { name: "New release" })).toBeVisible()
		const findingPopup = within(screen.getByRole("dialog"))
		const makeSkillButton = findingPopup.getByRole("button", { name: "Make a Skill" })
		await expect(makeSkillButton).toBeVisible()
		await expect(isActionBesideTitle(makeSkillButton, findingPopup.getByRole("link", { name: "eslint 10.0.0" }))).toBe(
			true,
		)
	},
}

// the source is under the title of a finding without an action too
export const WithoutAction: Story = {
	args: { resource: toTestTopicFinding({ findingId: "release-eslint", title: "eslint 10.0.0" }) },
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByText("eslint 10.0.0"))
		await expect(await findVisibleByRole("heading", { name: "New release" })).toBeVisible()
		const findingPopup = within(screen.getByRole("dialog"))
		const titleBox = findingPopup.getByRole("link", { name: "eslint 10.0.0" }).getBoundingClientRect()
		await expect(findingPopup.getByText("Coffee Journal").getBoundingClientRect().top).toBeGreaterThanOrEqual(
			titleBox.bottom,
		)
	},
}

// on a phone a long name wraps beside the button, in the row and in the popup
export const LongPackageNameOnPhone: Story = {
	args: {
		resource: toTestTopicFinding({
			findingId: "release-dependency-injection",
			title: "Microsoft.Extensions.DependencyInjection 11.0.0",
			canMakeSkill: true,
		}),
	},
	globals: PHONE_VIEWPORT_GLOBALS,
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByText("Microsoft.Extensions.DependencyInjection 11.0.0"))
		await expect(await findVisibleByRole("heading", { name: "New release" })).toBeVisible()
		const findingPopupElement = screen.getByRole("dialog")
		await expect(within(findingPopupElement).getByRole("button", { name: "Make a Skill" })).toBeVisible()
		await expect(findingPopupElement.scrollWidth).toBeLessThanOrEqual(findingPopupElement.clientWidth)
	},
}

// a Finding whose package has a Skill links the Skill, and has no Make a Skill button
export const PackageWithSkill: Story = {
	args: {
		resource: toTestTopicFinding({ findingId: "release-vite", title: "vite 8.0.0", skill: VITE_STORY_SKILL }),
	},
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("link", { name: "View Skill" })).toHaveAttribute("target", "_blank")
		await expect(canvas.queryByRole("button", { name: "Make a Skill" })).toBeNull()

		// the popup links the Skill at the far right of the title
		await userEvent.click(canvas.getByText("vite 8.0.0"))
		await expect(await findVisibleByRole("heading", { name: "New release" })).toBeVisible()
		const findingPopup = within(screen.getByRole("dialog"))
		const skillLink = findingPopup.getByRole("link", { name: "View Skill" })
		await expect(skillLink).toBeVisible()
		await expect(isActionBesideTitle(skillLink, findingPopup.getByRole("link", { name: "vite 8.0.0" }))).toBe(true)
	},
}

// a press on Make a Skill opens the confirm dialog, and then the Skill form if a value is missing. neither the press
// nor a click in the dialogs opens the finding's popup
export const MakeSkillDialogs: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Make a Skill" }))
		const confirmDialog = within(await findLoadedDialog())
		await userEvent.click(confirmDialog.getByRole("heading", { name: "Make a Skill from eslint 10.0.0?" }))
		await expect(screen.queryByText("New release")).toBeNull()
		await userEvent.click(confirmDialog.getByRole("button", { name: "Make a Skill" }))
		await expect(sendMakeSkill).toHaveBeenCalledWith("release-eslint", { scheduledTimeZone: expect.any(String) })

		// a click in the form stays in the form
		await userEvent.click(await findVisibleByRole("heading", { name: "New skill" }))
		await expect(screen.queryByText("New release")).toBeNull()

		// close the form without a save
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }))
		await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
	},
}
