// the list that orders featured rows: a topic joining the home's list, the first featured item of all, a podcast episode already
// featured, a featured row removed after a confirmation, a person's own featured items with the picker that adds a row, and a Topic
// Post's page offering its post a place
import { toHomeRankDialogLabels, toProfileRankDialogLabels } from "@carlnotes/core/lib/rankDialog"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fireEvent, fn, screen, waitFor, within } from "storybook/test"
import { findLoadedDialog } from "../../../.storybook/play"
import { RankDialog } from "./RankDialog"

// three home topics, and the page's topic, not among them
const HOME_TOPICS = [
	{ id: "topic-llm-tooling", label: "LLM tooling" },
	{ id: "topic-home-espresso", label: "Home espresso" },
	{ id: "topic-city-cycling", label: "City cycling" },
]
const PAGE_TOPIC = { id: "topic-sourdough", label: "Sourdough" }

const meta = {
	title: "Common/RankDialog",
	component: RankDialog,
	args: {
		labels: toHomeRankDialogLabels("topics"),
		pageItem: PAGE_TOPIC,
		featuredItems: HOME_TOPICS,
		isPageItemFeatured: false,
		onSave: fn(async () => {}),
		onClose: fn(),
	},
	argTypes: { pageItem: { control: false }, featuredItems: { control: false }, labels: { control: false } },
	parameters: { session: "admin" },
} satisfies Meta<typeof RankDialog>

export default meta
type Story = StoryObj<typeof meta>

// the page's topic appended at the end, with the check on its row, and Save sends the order as it stands
export const Default: Story = {
	play: async ({ userEvent, args }) => {
		const dialog = within(await findLoadedDialog())
		await expect(dialog.getByRole("button", { name: "4 Sourdough" })).toHaveAttribute("aria-pressed", "true")
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([
			{ id: "topic-llm-tooling", position: 1 },
			{ id: "topic-home-espresso", position: 2 },
			{ id: "topic-city-cycling", position: 3 },
			{ id: "topic-sourdough", position: 4 },
		])
	},
}

// a touch on the grip moves the row without selecting the page topic or saving early
export const TouchOrder: Story = {
	play: async ({ userEvent, args }) => {
		// the dialog's opening zoom has ended before the drop target is measured
		const dialog = await findLoadedDialog()
		const rows = within(dialog)
		const grip = rows.getByRole("button", { name: "Move City cycling" })
		const destination = rows.getByRole("button", { name: "Move LLM tooling" }).getBoundingClientRect()

		// desktop browsers do not all expose a Touch constructor
		async function dragToFirst(): Promise<void> {
			// dispatch both touches to the grip where the gesture started
			const start = { clientY: grip.getBoundingClientRect().top }
			const finish = { clientY: destination.top + destination.height / 2 }
			await fireEvent(grip, Object.assign(new Event("touchstart", { bubbles: true }), { touches: [start] }))
			await fireEvent(grip, Object.assign(new Event("touchmove", { bubbles: true }), { touches: [finish] }))
		}

		// an interrupted drag restores the order
		await dragToFirst()
		await waitFor(() => expect(rows.getByRole("button", { name: "1 City cycling" })).toBeVisible())
		await fireEvent.touchCancel(grip)
		await waitFor(() => expect(rows.getByRole("button", { name: "3 City cycling" })).toBeVisible())

		// drag the third topic to the first position and lift the finger
		await dragToFirst()
		await waitFor(() => expect(rows.getByRole("button", { name: "1 City cycling" })).toBeVisible())
		await fireEvent.touchEnd(grip)
		await expect(args.onSave).not.toHaveBeenCalled()

		// save the new order once
		await userEvent.click(rows.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([
			{ id: "topic-city-cycling", position: 1 },
			{ id: "topic-llm-tooling", position: 2 },
			{ id: "topic-home-espresso", position: 3 },
			{ id: "topic-sourdough", position: 4 },
		])
	},
}

// a full list needs scrolling on a short phone
export const FullList: Story = {
	args: {
		featuredItems: Array.from({ length: 11 }, (_, index) => ({ id: `topic-${index}`, label: `Topic ${index + 1}` })),
	},
}

// the first featured item of all: the page's podcast episode is the only row, and Save features it at position one
export const First: Story = {
	args: {
		labels: toHomeRankDialogLabels("podcasts"),
		pageItem: { id: "episode-1", label: "E4 · Grinders, scales, and the pour" },
		featuredItems: [],
	},
	play: async ({ userEvent, args }) => {
		const dialog = within(await findLoadedDialog())
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([{ id: "episode-1", position: 1 }])
	},
}

// a podcast episode already featured, so the list is the featured items as they stand
export const Episodes: Story = {
	args: {
		labels: toHomeRankDialogLabels("podcasts"),
		pageItem: { id: "episode-1", label: "E4 · Grinders, scales, and the pour" },
		featuredItems: [{ id: "episode-1", label: "Grinders, scales, and the pour · Home espresso" }],
		isPageItemFeatured: true,
	},
}

// the X on a featured row asks for confirmation, then clears that row alone and keeps the dialog open
export const Dropped: Story = {
	play: async ({ userEvent, args }) => {
		const dialog = within(await findLoadedDialog())
		await userEvent.click(dialog.getByRole("button", { name: "Remove City cycling from the home topics" }))
		// the removal asks for confirmation before the save goes out
		const confirmDialog = within(await screen.findByRole("dialog", { name: "Remove from home topics?" }))
		await userEvent.click(confirmDialog.getByRole("button", { name: "Remove" }))
		await expect(args.onSave).toHaveBeenCalledWith([{ id: "topic-city-cycling", position: 0 }])
		await expect(dialog.queryByRole("button", { name: "Remove City cycling from the home topics" })).toBeNull()
		await expect(args.onClose).not.toHaveBeenCalled()
	},
}

// a person's own featured items: no page item, two featured topics, and the picker that offers their other public topics
export const Profile: Story = {
	args: {
		labels: toProfileRankDialogLabels("topics"),
		pageItem: undefined,
		featuredItems: HOME_TOPICS.slice(0, 2),
		candidateItems: [...HOME_TOPICS, PAGE_TOPIC],
		limit: 12,
	},
	parameters: { session: "user" },
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Featured topics" }))
		await expect(dialog.getByRole("combobox", { name: "Add a topic" })).toBeInTheDocument()
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([
			{ id: "topic-llm-tooling", position: 1 },
			{ id: "topic-home-espresso", position: 2 },
		])
	},
}

// a person with more topics than one page, whose picker loads the next page once its list ends in view
export const ProfileMoreChoices: Story = {
	args: {
		labels: toProfileRankDialogLabels("topics"),
		pageItem: undefined,
		featuredItems: HOME_TOPICS.slice(0, 1),
		candidateItems: HOME_TOPICS,
		limit: 12,
		onLoadMoreCandidates: fn(),
	},
	parameters: { session: "user" },
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Featured topics" }))
		await expect(args.onLoadMoreCandidates).not.toHaveBeenCalled()
		await userEvent.click(dialog.getByRole("combobox", { name: "Add a topic" }))
		await waitFor(() => expect(args.onLoadMoreCandidates).toHaveBeenCalled())
	},
}

// a person with nothing featured yet reads the empty line above the picker
export const ProfileEmpty: Story = {
	args: {
		labels: toProfileRankDialogLabels("podcasts"),
		pageItem: undefined,
		featuredItems: [],
		candidateItems: [{ id: "episode-1", label: "Grinders, scales, and the pour · Home espresso" }],
		limit: 12,
	},
	parameters: { session: "user" },
	play: async () => {
		const dialog = within(await screen.findByRole("dialog", { name: "Featured podcasts" }))
		await expect(dialog.getByText("No featured podcasts yet.")).toBeInTheDocument()
	},
}

// a person's own featured films, each named by its podcast episode's title and its topic, and the picker that offers
// their other films
export const ProfileFilms: Story = {
	args: {
		labels: toProfileRankDialogLabels("films"),
		pageItem: undefined,
		featuredItems: [{ id: "episode-1", label: "Grinders, scales, and the pour · Home espresso" }],
		candidateItems: [
			{ id: "episode-1", label: "Grinders, scales, and the pour · Home espresso" },
			{ id: "episode-2", label: "The agents that shipped · LLM tooling" },
		],
		limit: 12,
	},
	parameters: { session: "user" },
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Featured films" }))
		await expect(dialog.getByRole("combobox", { name: "Add a film" })).toBeInTheDocument()
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([{ id: "episode-1", position: 1 }])
	},
}

// a person's own featured posts, each named by its title and its topic, with the profile limit, and the picker that offers
// their other posts
export const ProfilePosts: Story = {
	args: {
		labels: toProfileRankDialogLabels("posts"),
		pageItem: undefined,
		featuredItems: [{ id: "post-1", label: "Dialing in a new grinder · Home espresso" }],
		limit: 12,
		candidateItems: [
			{ id: "post-1", label: "Dialing in a new grinder · Home espresso" },
			{ id: "post-2", label: "What a scale changes · Home espresso" },
		],
	},
	parameters: { session: "user" },
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Signature posts" }))
		await expect(dialog.getByRole("combobox", { name: "Add a post" })).toBeInTheDocument()
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([{ id: "post-1", position: 1 }])
	},
}

// the admin's home posts, opened from the home page: no page item, the Home limit, and the picker over the newest posts
export const HomePosts: Story = {
	args: {
		labels: toHomeRankDialogLabels("posts"),
		pageItem: undefined,
		featuredItems: [],
		candidateItems: [{ id: "post-2", label: "What a scale changes · Home espresso" }],
	},
	play: async () => {
		const dialog = within(await screen.findByRole("dialog", { name: "Staff pick posts" }))
		await expect(dialog.getByText("No staff pick posts yet.")).toBeInTheDocument()
		await expect(dialog.getByRole("combobox", { name: "Add a post" })).toBeInTheDocument()
	},
}

// the admin's home posts, opened from a Topic Post's page: the page's post appended at the end with the check on its
// row, and Save sends it the next position
export const HomePostsPage: Story = {
	args: {
		labels: toHomeRankDialogLabels("posts"),
		pageItem: { id: "post-2", label: "What a scale changes · Home espresso" },
		featuredItems: [{ id: "post-1", label: "Dialing in a new grinder · Home espresso" }],
		candidateItems: [
			{ id: "post-1", label: "Dialing in a new grinder · Home espresso" },
			{ id: "post-2", label: "What a scale changes · Home espresso" },
		],
	},
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Staff pick posts" }))
		const pagePostRow = dialog.getByRole("button", { name: "2 What a scale changes · Home espresso" })
		await expect(pagePostRow).toHaveAttribute("aria-pressed", "true")
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([
			{ id: "post-1", position: 1 },
			{ id: "post-2", position: 2 },
		])
	},
}

// an author's own featured posts, opened from one of their Topic Post's pages: the page's post appended at the end, and
// a press on the first row moves it there
export const ProfilePostsPage: Story = {
	args: {
		labels: toProfileRankDialogLabels("posts"),
		pageItem: { id: "post-2", label: "What a scale changes · Home espresso" },
		featuredItems: [{ id: "post-1", label: "Dialing in a new grinder · Home espresso" }],
		limit: 12,
		candidateItems: [
			{ id: "post-1", label: "Dialing in a new grinder · Home espresso" },
			{ id: "post-2", label: "What a scale changes · Home espresso" },
		],
	},
	parameters: { session: "user" },
	play: async ({ userEvent, args }) => {
		const dialog = within(await screen.findByRole("dialog", { name: "Signature posts" }))
		await userEvent.click(dialog.getByRole("button", { name: "1 Dialing in a new grinder · Home espresso" }))
		await userEvent.click(dialog.getByRole("button", { name: "Save" }))
		await expect(args.onSave).toHaveBeenCalledWith([
			{ id: "post-2", position: 1 },
			{ id: "post-1", position: 2 },
		])
	},
}
