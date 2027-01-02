import { sendMakeSkill } from "@carlnotes/client/topicClient"
import { fetchTopicFindingLinkPreview } from "@carlnotes/client/topicFindingClient"
import { toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TopicLinkedFinding, type TopicLinkedFindingDetailsProps } from "@carlnotes/core/components/TopicLinkedFinding"
import {
	RELEASES_STORY_ADMIN_TOPIC,
	RELEASES_STORY_TOPIC,
	VITE_STORY_SKILL,
} from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent, within } from "storybook/test"
import { Popover, PopoverAnchor } from "@/components/primitives/popover"
import { TopicResourceInfo } from "./TopicResourceInfo"

// resolve the real shared selection against a fictional authorized Topic
const finding = toTestTopicFinding()
const topic = toTestTopicResponse({ findings: [finding] })
const meta = {
	title: "Topic/TopicLinkedFinding",
	component: TopicLinkedFinding,
	parameters: { webReference: "apps/web/src/components/topic/TopicLinkedFinding.stories.tsx at 375px" },
	args: {
		topic,
		findingId: finding.findingId,
		Details: FindingDetails,
		onClose: fn(),
		topicFeedHandlers: {
			openTopicFinding: fn(),
			consumeTopicFinding: fn(),
			rateTopicFinding: fn(),
			bookmarkTopicFinding: fn(),
			keepTopicFindingReactions: fn(),
		},
	},
	beforeEach: () => {
		mocked(fetchTopicFindingLinkPreview).mockResolvedValue(null)
	},
} satisfies Meta<typeof TopicLinkedFinding>
export default meta
type Story = StoryObj<typeof meta>
export const Found: Story = {}
export const Unavailable: Story = { args: { findingId: "unavailable" } }

// a new major version whose package has a Skill. the Skill's row sits above the Topic's row, and has the play button
// and the film button
export const PackageWithSkill: Story = {
	args: { topic: RELEASES_STORY_TOPIC, findingId: "release-vite" },
	play: async () => {
		const findingPopup = within(await screen.findByRole("dialog"))
		const skillLink = findingPopup.getByRole("link", { name: VITE_STORY_SKILL.name })
		const topicLink = findingPopup.getByRole("link", { name: RELEASES_STORY_TOPIC.name })
		await expect(skillLink).toHaveAttribute("href", "/topics/skill-vite/vite-releases-upgrades")
		await expect(skillLink.compareDocumentPosition(topicLink)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
		await expect(findingPopup.getByRole("button", { name: "Play episode 4" })).toBeEnabled()
		await expect(findingPopup.getByRole("button", { name: "E3, Open film" })).toBeEnabled()
	},
}

// a Skill before its first podcast episode and film shows its name alone
export const SkillWithoutPodcastEpisode: Story = {
	args: {
		topic: {
			...RELEASES_STORY_TOPIC,
			findings: RELEASES_STORY_TOPIC.findings.map((topicFinding) => ({
				...topicFinding,
				skill: topicFinding.skill && {
					...topicFinding.skill,
					latestPodcastEpisode: null,
					latestTopicVideoPodcastEpisode: null,
				},
			})),
		},
		findingId: "release-vite",
	},
	play: async () => {
		const findingPopup = within(await screen.findByRole("dialog"))
		await expect(findingPopup.getByRole("link", { name: VITE_STORY_SKILL.name })).toBeInTheDocument()
		await expect(findingPopup.queryByRole("button", { name: /episode|film/ })).toBeNull()
	},
}

// a new major version whose package has no Skill
export const PackageWithoutSkill: Story = {
	args: { topic: RELEASES_STORY_TOPIC, findingId: "release-eslint" },
	play: async () => {
		const findingPopup = within(await screen.findByRole("dialog"))
		await expect(findingPopup.getByRole("link", { name: RELEASES_STORY_TOPIC.name })).toBeInTheDocument()
		await expect(findingPopup.queryByText("Skill")).toBeNull()
		await expect(findingPopup.queryByRole("button", { name: "Make a Skill" })).toBeNull()
	},
}

// the same for an admin, who makes the Skill after a confirmation. the button stays busy until the Skill opens
export const PackageWithoutSkillForAdmin: Story = {
	args: { topic: RELEASES_STORY_ADMIN_TOPIC, findingId: "release-eslint" },
	parameters: { session: "admin" },
	beforeEach: () => {
		mocked(sendMakeSkill).mockReturnValue(new Promise(() => {}))
	},
	play: async () => {
		const findingPopup = within(await screen.findByRole("dialog"))
		for (const buttonName of ["Bookmark", "Mark read"]) {
			await expect(findingPopup.getByRole("button", { name: buttonName })).toBeEnabled()
		}
		await userEvent.click(findingPopup.getByRole("button", { name: "Make a Skill" }))
		const confirmationDialog = within(await screen.findByRole("dialog", { name: /^Make a Skill from/ }))
		await userEvent.click(confirmationDialog.getByRole("button", { name: "Make a Skill" }))
		await expect(await findingPopup.findByRole("button", { name: "Making a Skill…", hidden: true })).toBeDisabled()
		await expect(sendMakeSkill).toHaveBeenCalledWith("release-eslint", { scheduledTimeZone: expect.any(String) })
	},
}
export const NoSelection: Story = { args: { findingId: null } }

// use the existing platform Finding details with local write handlers
function FindingDetails({ topic, resource, onClose, topicFeedHandlers }: TopicLinkedFindingDetailsProps) {
	return (
		<Popover
			open
			onOpenChange={(isOpen) => {
				if (!isOpen) {
					onClose()
				}
			}}
		>
			<PopoverAnchor className="fixed top-1/3 left-1/2" />
			<TopicResourceInfo
				topic={topic}
				resource={resource}
				topicFindingRank={null}
				isRatable={topic.canRate}
				isBookmarkable={topic.canRate}
				topicFeedHandlers={topicFeedHandlers}
			/>
		</Popover>
	)
}
