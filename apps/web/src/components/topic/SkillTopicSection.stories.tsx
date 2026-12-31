import { fetchNotes } from "@carlnotes/client/noteClient"
import { fetchTopicMemories } from "@carlnotes/client/topicMemoriesClient"
import { fetchVoiceChatConfiguration } from "@carlnotes/client/voiceClient"
import { SKILL_STORY_MEMORIES, SKILL_STORY_PAGE, SKILL_STORY_TOPIC } from "@carlnotes/core/lib/skillTopicStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, spyOn, userEvent, waitFor, within } from "storybook/test"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { SkillTopicSection } from "./SkillTopicSection"
import { TopicFindingsSection } from "./TopicFindingsSection"
import { TopicScanButton } from "./TopicScanButton"
import { TopicViews } from "./TopicViews"

const meta: Meta<typeof SkillTopicSection> = {
	title: "Topic/SkillTopicSection",
	component: SkillTopicSection,
	args: { topic: SKILL_STORY_TOPIC },
	decorators: [
		(Story) => (
			<div className="mx-auto max-w-2xl py-4">
				<Story />
			</div>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Published: Story = {
	play: async ({ canvas, userEvent }) => {
		const toggle = canvas.getByRole("button", { name: "Skill" })
		const folder = canvas.getByRole("link", { name: "View on GitHub" })
		await expect(folder).toBeVisible()
		await userEvent.click(toggle)
		await expect(toggle).toHaveAttribute("aria-expanded", "false")
		await expect(folder).not.toBeVisible()
		await expect(canvas.getByRole("button", { name: "Copy install command" })).toBeVisible()
		await userEvent.click(toggle)
		await expect(folder).toBeVisible()
		toggle.blur()
	},
}

export const SkillPage: Story = {
	parameters: { docs: toOwnFrameDocs(1380) },
	beforeEach: () => {
		mocked(fetchVoiceChatConfiguration).mockResolvedValue(false)
		mocked(fetchNotes).mockResolvedValue({ pageName: SKILL_STORY_PAGE.name, creatableVisibilities: [], notes: [] })
		mocked(fetchTopicMemories).mockResolvedValue(SKILL_STORY_MEMORIES)
	},
	render: () => (
		<>
			<div className="mb-4 flex items-center justify-between">
				<h1 className="font-display text-xl">{SKILL_STORY_PAGE.name}</h1>
				<TopicScanButton topic={SKILL_STORY_PAGE} onScanned={fn()} shouldPollTopicPage={false} />
			</div>
			<TopicFindingsSection
				topic={SKILL_STORY_PAGE}
				topicFindings={SKILL_STORY_PAGE.findings}
				hasAnyFindings={false}
				isRatable={false}
				isBookmarkable={false}
				topicFeedHandlers={{
					openTopicFinding: fn(),
					consumeTopicFinding: fn(),
					rateTopicFinding: fn(),
					bookmarkTopicFinding: fn(),
					keepTopicFindingReactions: fn(),
				}}
			/>
			<SkillTopicSection topic={SKILL_STORY_PAGE} />
			<TopicViews topic={SKILL_STORY_PAGE} onMakeTopicPublic={fn()} onReloadTopicPage={fn()} onNoteCountChange={fn()} />
		</>
	),
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("button", { name: "Update" })).toBeVisible()
		const discoveriesHeading = canvas.getByText("Skill discoveries")
		const guideHeading = canvas.getByRole("heading", { name: "Skill" })
		await expect(discoveriesHeading).toBeVisible()
		await expect(guideHeading).toBeVisible()
		await expect(discoveriesHeading.getBoundingClientRect().top).toBeLessThan(guideHeading.getBoundingClientRect().top)

		// Check the actual cards and counts with a published guide and two saved notes.
		for (const label of ["Specs", "Configuration", "Checkpoints", "0 updates · 2 notes", "Skill notes"]) {
			await waitFor(() => expect(canvas.getByText(label)).toBeVisible())
		}
		await expect(canvas.getByRole("button", { name: "Notebook" })).toBeVisible()
	},
}

// Verify the real copy action without changing the clipboard of a reader browsing Nightshift.
export const CopyAndRead: Story = {
	parameters: { docs: toOwnFrameDocs(840) },
	beforeEach: () => {
		const clipboardSpy = navigator.clipboard
			? spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
			: spyOn(document, "execCommand").mockReturnValue(true)
		return () => clipboardSpy.mockRestore()
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const copyButton = canvas.getByRole("button", { name: "Copy install command" })
		await userEvent.click(copyButton)
		if (navigator.clipboard) {
			await expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SKILL_STORY_TOPIC.publishedSkill.install)
		}
		await expect(await canvas.findByRole("button", { name: "Copied install command" })).toBeVisible()
		await expect(canvas.getByRole("link", { name: "View on GitHub" })).toHaveAttribute(
			"href",
			SKILL_STORY_TOPIC.publishedSkill.folder,
		)

		// Keep the heading open while the body expands and returns to its preview.
		await userEvent.click(await canvas.findByRole("button", { name: /read more/i }))
		await userEvent.click(await canvas.findByRole("button", { name: /read less/i }))
		await expect(canvas.getByRole("heading", { name: "Skill" })).toBeVisible()

		// Tabbing to a source below the preview must reveal its focus ring.
		const sourceLinks = canvas.getAllByRole("link", { name: "source" })
		for (const sourceLink of sourceLinks) {
			await expect(sourceLink.querySelector("svg.lucide-external-link")).toHaveAttribute("aria-hidden", "true")
		}
		sourceLinks.at(-1)?.focus()
		await expect(await canvas.findByRole("button", { name: /read less/i })).toBeVisible()
		await expect(await canvas.findByRole("button", { name: "Copy install command" }, { timeout: 3000 })).toBeVisible()
	},
}

export const CopyFailed: Story = {
	beforeEach: () => {
		// Exercise both the modern clipboard and its fallback without touching either clipboard.
		const clipboardSpy =
			navigator.clipboard && spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Copy denied"))
		const fallbackSpy = spyOn(document, "execCommand").mockReturnValue(false)
		return () => {
			clipboardSpy?.mockRestore()
			fallbackSpy.mockRestore()
		}
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const copyButton = canvas.getByRole("button", { name: "Copy install command" })
		await userEvent.click(copyButton)
		await expect(document.execCommand).toHaveBeenCalledWith("copy")
		await expect(copyButton).toHaveAccessibleName("Copy install command")
		await expect(canvas.queryByRole("button", { name: "Copied install command" })).toBeNull()
	},
}

export const Unpublished: Story = { args: { topic: { ...SKILL_STORY_TOPIC, publishedSkill: null } } }
