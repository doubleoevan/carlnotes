import { fetchRepositoryTakeaways, fetchTopicMemories, rateTopicMemory } from "@carlnotes/client/topicMemoriesClient"
import { BINDER_COPY, toScanHistoryCopy } from "@carlnotes/core/components/TopicMemoriesDialog"
import {
	TOPIC_MEMORY_STORY_CORRECTION,
	TOPIC_MEMORY_STORY_TEXT,
	toTopicMemoryStoryPage,
} from "@carlnotes/core/lib/topicMemoryStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, waitFor } from "storybook/test"
import { waitForOpenAnimation } from "../../../.storybook/play"
import { PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { TopicJournalButton as TopicMemoriesDialog } from "./TopicJournalButton"
import { TopicScanHistory } from "./TopicScanHistory"

const meta = {
	title: "Topic/TopicMemoriesDialog",
	component: TopicMemoriesDialog,
	args: { topicId: "coffee-journal", entryCount: 3, topicMemoryCount: 6, canRateTopicMemories: true },
	beforeEach: () => {
		mocked(fetchTopicMemories).mockImplementation(async ({ page }) => toTopicMemoryStoryPage({ page }))
		mocked(rateTopicMemory).mockResolvedValue({ status: "saved" })
	},
} satisfies Meta<typeof TopicMemoriesDialog>
export default meta
type Story = StoryObj<typeof meta>

export const SkillNotebook: Story = {
	globals: PHONE_VIEWPORT_GLOBALS,
	args: { entryCount: 0, topicMemoryCount: 0, copy: toScanHistoryCopy(true).journalCopy },
	beforeEach: () => {
		mocked(fetchTopicMemories).mockResolvedValue(toTopicMemoryStoryPage({ isEmpty: true }))
	},
	play: async ({ canvas, userEvent }) => {
		await expect(canvas.getByText("0 updates · 0 notes")).toBeVisible()
		await userEvent.click(canvas.getByRole("button", { name: "Notebook" }))
		await waitForTopicMemoriesDialog("0 Release notes 💻")
		const laptop = screen.getByText("💻")
		await expect(getComputedStyle(laptop).textShadow).not.toBe("none")
		await expect(getComputedStyle(laptop.parentElement as HTMLElement).textShadow).toBe("none")
		await expect(await screen.findByText(/No release notes yet/)).toBeVisible()
	},
}

export const InspectionBinder: Story = {
	globals: PHONE_VIEWPORT_GLOBALS,
	args: { copy: BINDER_COPY, topicMemoryCount: 1 },
	play: async ({ canvas, userEvent }) => {
		// Codebase notes load only when selected and have their own permission to rate.
		mocked(fetchRepositoryTakeaways).mockResolvedValue(toTopicMemoryStoryPage({ isEmpty: true, canRate: false }))
		await expect(canvas.getByText("1 note")).toBeVisible()
		await userEvent.click(canvas.getByRole("button", { name: "Binder" }))
		await waitForTopicMemoriesDialog("Binder")
		const inspectionTab = screen.getByRole("tab", { name: "Inspection checklist", selected: true })
		await expect(await screen.findByText(TOPIC_MEMORY_STORY_TEXT)).toBeVisible()
		await expect(fetchRepositoryTakeaways).not.toHaveBeenCalled()

		// Switching sources clears the rows and returning restores the inspection list.
		await userEvent.click(inspectionTab)
		await userEvent.keyboard("{ArrowRight}")
		await expect(screen.getByRole("tab", { name: "Codebase checklist", selected: true })).toHaveFocus()
		await expect(await screen.findByText("Nothing yet.")).toBeVisible()
		await userEvent.click(screen.getByRole("button", { name: /^Filter: Performance, Product, Tech Stack, Security$/ }))
		await expect(screen.queryByRole("button", { name: "All" })).not.toBeInTheDocument()

		// wait for the filter to appear before toggling it
		const performanceFilterButton = await screen.findByRole("button", { name: "Performance", pressed: true })
		await waitFor(() => expect(performanceFilterButton).toBeVisible())
		await userEvent.click(performanceFilterButton)
		await expect(screen.getByRole("button", { name: "Performance", pressed: false })).toBeVisible()
		await userEvent.keyboard("{Escape}")
		await expect(await screen.findByText(/No codebase notes match these filters/)).toBeVisible()
		await expect(screen.queryByText(TOPIC_MEMORY_STORY_TEXT)).not.toBeInTheDocument()
		await userEvent.click(inspectionTab)
		await expect(await screen.findByText(TOPIC_MEMORY_STORY_TEXT)).toBeVisible()
	},
}

export const OwnerOnPhone: Story = {
	globals: PHONE_VIEWPORT_GLOBALS,
	play: async ({ canvas, userEvent }) => {
		// open lazily, page through the read, and submit a correction under the same dialog
		const journal = canvas.getByRole("button", { name: "Journal" })
		await expect(canvas.getByText("3 entries · 6 takeaways")).toBeVisible()
		await expect(journal).toHaveTextContent(/📙\s*Journal/)
		await expect(fetchTopicMemories).not.toHaveBeenCalled()
		await userEvent.click(journal)
		await waitForTopicMemoriesDialog("6 Topic Takeaways 🧠")
		await waitFor(() => expect(screen.getByText(TOPIC_MEMORY_STORY_TEXT)).toBeVisible())
		await expect(screen.getByText("1", { selector: "span" })).toBeVisible()
		await expect(screen.queryByText("since E3")).not.toBeInTheDocument()

		// hold the second page so the loading state can be checked before it arrives
		const pendingPage = Promise.withResolvers<Awaited<ReturnType<typeof fetchTopicMemories>>>()
		mocked(fetchTopicMemories).mockImplementationOnce(() => pendingPage.promise)
		await userEvent.click(screen.getByRole("button", { name: /next page/i }))
		await expect(await screen.findByRole("list", { busy: true })).toBeVisible()
		await expect(screen.getByRole("navigation", { name: "Takeaways pages" })).toBeVisible()
		await expect(screen.queryByRole("textbox", { name: /feedback for Carl/i })).not.toBeInTheDocument()
		await expect(screen.getByText(TOPIC_MEMORY_STORY_TEXT)).not.toBeVisible()
		pendingPage.resolve(toTopicMemoryStoryPage({ page: 2 }))
		await expect(await screen.findByText("Cafés are using more low-caffeine blends.")).toBeVisible()
		await expect(screen.getByText("6", { selector: "span" })).toBeVisible()
		await userEvent.click(screen.getByRole("button", { name: /previous page/i }))
		const note = await screen.findByRole("textbox", { name: "Feedback for Carl (optional)" })
		await expect(note).toHaveAttribute("placeholder", "Tell Carl why this was good or bad…")
		await userEvent.type(note, TOPIC_MEMORY_STORY_CORRECTION)
		await userEvent.click(screen.getByRole("button", { name: /thumbs down/i }))
		await expect(rateTopicMemory).toHaveBeenCalledWith({
			topicId: "coffee-journal",
			topicMemoryId: "topic-memory-1",
			feedback: { rating: "down", note: TOPIC_MEMORY_STORY_CORRECTION },
		})
	},
}

export const ReadOnly: Story = {
	args: { canRateTopicMemories: false },
	beforeEach: () => {
		mocked(fetchTopicMemories).mockResolvedValue(toTopicMemoryStoryPage({ canRate: false }))
	},
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Journal" }))
		await waitForTopicMemoriesDialog("6 Topic Takeaways 🧠")
		await waitFor(() => expect(screen.getByText(TOPIC_MEMORY_STORY_TEXT)).toBeVisible())
		await expect(screen.queryByRole("button", { name: /thumbs/i })).toBeNull()
	},
}

export const Empty: Story = {
	globals: PHONE_VIEWPORT_GLOBALS,
	render: ({ topicId }) => (
		<TopicScanHistory
			scans={[]}
			topic={{ id: topicId, name: "Coffee Journal", prompt: "Coffee" }}
			canEdit={false}
			topicSources={[]}
			onReloadTopicPage={fn()}
		/>
	),
	beforeEach: () => {
		mocked(fetchTopicMemories).mockResolvedValue(toTopicMemoryStoryPage({ isEmpty: true }))
	},
	play: async ({ canvas, userEvent }) => {
		// show the Journal in the Brew diary even if the API omits the count
		const journal = canvas.getByRole("button", { name: "Journal" })
		await expect(canvas.getByText("0 entries · 0 takeaways")).toBeVisible()
		await userEvent.click(journal)
		await waitForTopicMemoriesDialog("0 Topic Takeaways 🧠")
		await waitFor(() => expect(screen.getByText(/Carl hasn’t written any takeaways yet/)).toBeVisible())
	},
}

// visibility assertions run after the dialog's open animation in every story
async function waitForTopicMemoriesDialog(title: string): Promise<void> {
	const dialog = await screen.findByRole("dialog", { name: title })
	await waitForOpenAnimation(dialog)
	await expect(dialog).toBeVisible()
}
