import { fetchLeaderTeams } from "@carlnotes/client/teamClient"
import { toTopicPodcastFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import type { TeamSummary } from "@carlnotes/contracts/teams"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import {
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_WORKSPACE_STORY_REQUESTS,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import {
	RELEASES_STORY_TOPIC,
	STORY_SKILL_WITH_UNCONFIRMED_PACKAGE,
	STORY_SKILL_WITHOUT_TEAM,
} from "@carlnotes/core/lib/releasesTopicStories"
import { MISSING_FIELD_NOTES } from "@carlnotes/core/lib/saveTopic"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent, waitFor } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { STORY_TEAMS, toStoryTeamPage, toStoryTeamRowFields } from "../../../.storybook/fixtures/teams"
import { mockUserTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { findLoadedDialog } from "../../../.storybook/play"
import { DESKTOP_VIEWPORT_GLOBALS, PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { EditTopicModal } from "./EditTopicModal"

// the edit form of a topic, an inspection Topic, a Releases Topic and a new Skill. each kind of Topic shows its own
// fields. the form reads the signed-in user's topic feed for the known tags and the daily slots
const meta = {
	title: "Topic/EditTopicModal",
	component: EditTopicModal,
	// the provider reads the route, so it renders here, inside the story's router, instead of in a decorator
	render: (args) => (
		<TopicFeedProvider>
			<EditTopicModal {...args} />
		</TopicFeedProvider>
	),
	args: {
		workspaceRequests: INSPECTION_WORKSPACE_STORY_REQUESTS,
		topic: toTestTopicResponse({ name: "LLM evals", podcast: toTopicPodcastFixture() }),
		onClose: fn(),
		onTopicSaved: fn(async () => undefined),
	},
	// the user's topic feed, and no team the user leads
	beforeEach: () => {
		mockUserTopicFeed()
		mocked(fetchLeaderTeams).mockResolvedValue([])
	},
	parameters: { session: "user" },
} satisfies Meta<typeof EditTopicModal>
export default meta
type Story = StoryObj<typeof meta>

// the one Team that the admin of the Skill stories leads
const LED_TEAM: TeamSummary = {
	...toStoryTeamRowFields(
		toStoryTeamPage({ ...STORY_TEAMS.designGuild, isPublic: true, role: "leader", members: [], topics: [] }),
		{ scanSpendCents: 0, chatSpendCents: 0 },
	),
	role: "leader",
	isOnlyLeader: true,
	isDefaultTeam: true,
	invitedBy: null,
	chatMentions: [],
}

// a topic's form, with the prompt, the schedule, the Sources, and the podcast switch
export const Topic: Story = {
	play: async () => {
		// the fields an inspection Topic hides show here
		const maxFindingsLabel = await screen.findByText("Max findings")
		await waitFor(() => expect(maxFindingsLabel).toBeVisible())
		await expect(screen.getByText("Podcast")).toBeVisible()
	},
}

// a monthly Topic on the second Wednesday, with the week select beside the day
export const MonthlyTopic: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "LLM evals",
			frequency: "monthly",
			scheduledWeekOfMonth: "second",
			scheduledDayOfWeek: "wednesday",
		}),
	},
	play: async () => {
		// the frequency, the week, and the day read as the Topic holds them
		const weekSelect = await screen.findByRole("combobox", { name: "Scheduled week" })
		await expect(weekSelect).toHaveTextContent("Second")
		await expect(screen.getByRole("combobox", { name: "Scheduled day of week" })).toHaveTextContent("Wednesday")
	},
}

// a Topic every 2 weeks on Monday, with the day select beside the time as a weekly Topic has, at the desktop and the
// phone width, light and dark
export const BiweeklyTopic: Story = {
	args: { topic: toTestTopicResponse({ name: "LLM evals", frequency: "biweekly", scheduledDayOfWeek: "monday" }) },
	globals: DESKTOP_VIEWPORT_GLOBALS,
	play: async () => {
		// the frequency reads Every 2 weeks, beside the day and without the week select
		const frequencySelect = await screen.findByRole("combobox", { name: "Frequency" })
		await expect(frequencySelect).toHaveTextContent("Every 2 weeks")
		await expect(screen.getByRole("combobox", { name: "Scheduled day of week" })).toHaveTextContent("Monday")
		await expect(screen.queryByRole("combobox", { name: "Scheduled week" })).toBeNull()
	},
}
export const BiweeklyTopicDark: Story = { ...BiweeklyTopic, globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "dark" } }
export const BiweeklyTopicPhone: Story = { ...BiweeklyTopic, globals: PHONE_VIEWPORT_GLOBALS }
export const BiweeklyTopicPhoneDark: Story = { ...BiweeklyTopic, globals: { ...PHONE_VIEWPORT_GLOBALS, theme: "dark" } }

// a Topic whose schedule reads in Tokyo, with the time zone line and the button that moves it to the device's time zone
export const TopicInAnotherZone: Story = {
	args: { topic: toTestTopicResponse({ name: "LLM evals", scheduledTimeZone: "Asia/Tokyo" }) },
	play: async () => {
		// the line names Tokyo's time zone, and the button takes the line away
		const timeZoneLine = await screen.findByText("Times are in Japan Standard Time.")
		await expect(timeZoneLine).toBeVisible()
		await userEvent.click(screen.getByRole("button", { name: /^Use / }))
		await expect(screen.queryByText("Times are in Japan Standard Time.")).toBeNull()
	},
}

// a Topic that a calendar move set to 9:15, off the half hour
export const QuarterPastTime: Story = {
	args: { topic: toTestTopicResponse({ name: "LLM evals", scheduledTime: "09:15" }) },
	play: async () => {
		const timeTrigger = await screen.findByRole("combobox", { name: "Scheduled time" })
		await expect(timeTrigger).toHaveTextContent("9:15 AM")
	},
}

// an inspection Topic's form, which hides what its inspection sets
export const InspectionTopic: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
			podcast: toTopicPodcastFixture(),
		}),
	},
	play: async () => {
		// the form keeps its hidden fields in the page, and renders no podcast switch
		const visibilityLabel = await screen.findByText("Visibility")
		await waitFor(() => expect(visibilityLabel).toBeVisible())
		for (const hiddenLabel of ["Max findings", "Sources", "Attachments"]) {
			await expect(screen.getByText(hiddenLabel)).not.toBeVisible()
		}
		await expect(screen.queryByText("Podcast")).toBeNull()

		// Reprice the next read without submitting the form.
		const model = await screen.findByRole("combobox", { name: "AI model" })
		await expect(model).toHaveTextContent("Claude Fable 5.2")
		await userEvent.click(model)
		await userEvent.click(await screen.findByRole("option", { name: "Claude Opus 5.6" }))
		await expect(await screen.findByText("between $378 and $667")).toBeVisible()
		await expect(model).toHaveTextContent("Claude Opus 5.6")
	},
}

// the form of Releases, which leaves out the frequency, the max findings, the visibility, the Sources and the package
export const ReleasesTopic: Story = {
	args: { topic: { ...RELEASES_STORY_TOPIC, podcast: toTopicPodcastFixture() } },
	parameters: { session: "admin" },
	play: async () => {
		await expect(await screen.findByRole("heading", { name: "Edit releases" })).toBeVisible()
		await expect(screen.getByRole("combobox", { name: "Scheduled day of week" })).toHaveTextContent("Wednesday")

		// the open settings show, and the fixed settings don't
		for (const shownLabel of ["Schedule", "Carl's Prompt", "Attachments", "Podcast"]) {
			await waitFor(() => expect(screen.getByText(shownLabel)).toBeVisible())
		}
		for (const absentLabel of ["Frequency", "Max findings", "Visibility", "Package"]) {
			await expect(screen.queryByText(absentLabel)).not.toBeInTheDocument()
		}
		await expect(screen.getByText("Sources")).not.toBeVisible()
	},
}

// the form that Make a Skill opens if the admin leads no Team with Skills of the language. the Team field takes the
// focus, and its note goes away with the first picked Team
export const SkillWithoutTeam: Story = {
	args: { topic: undefined, isNewSkill: true, incompleteSkill: STORY_SKILL_WITHOUT_TEAM, initialTeam: null },
	parameters: { session: "admin" },
	beforeEach: () => {
		mocked(fetchLeaderTeams).mockResolvedValue([LED_TEAM])
	},
	play: async () => {
		// every other field is filled in
		await expect(await screen.findByLabelText(/^Title/)).toHaveValue(STORY_SKILL_WITHOUT_TEAM.skillDraft.name)
		await expect(screen.getByLabelText(/^Package/)).toHaveValue("eslint")
		const teamsButton = screen.getByRole("button", { name: "Teams" })
		await waitFor(() => expect(teamsButton).toHaveFocus())

		// the note under the field is inside the form's visible part
		const formBottom = screen.getByRole("dialog").getBoundingClientRect().bottom
		await expect(screen.getByText(MISSING_FIELD_NOTES.team).getBoundingClientRect().bottom).toBeLessThan(formBottom)

		// pick the Team
		await userEvent.click(teamsButton)
		await userEvent.click(await screen.findByRole("button", { name: `${LED_TEAM.name} (default)` }))
		await expect(screen.queryByText(MISSING_FIELD_NOTES.team)).not.toBeInTheDocument()
	},
}
export const SkillWithoutTeamPhone: Story = { ...SkillWithoutTeam, globals: PHONE_VIEWPORT_GLOBALS }

// the form that Make a Skill opens if the registry didn't confirm the package. the package field takes the focus, and
// its note goes away with the first change
export const SkillWithUnconfirmedPackage: Story = {
	args: {
		topic: undefined,
		isNewSkill: true,
		incompleteSkill: STORY_SKILL_WITH_UNCONFIRMED_PACKAGE,
		initialTeam: STORY_SKILL_WITH_UNCONFIRMED_PACKAGE.skillDraft.team,
	},
	parameters: { session: "admin" },
	play: async () => {
		const packageInput = await screen.findByLabelText(/^Package/)
		await waitFor(() => expect(packageInput).toHaveFocus())
		await expect(packageInput).toBeInvalid()
		await expect(screen.getByText(MISSING_FIELD_NOTES.package)).toBeVisible()
		await expect(screen.queryByText(MISSING_FIELD_NOTES.team)).not.toBeInTheDocument()

		// correct the name
		await userEvent.type(packageInput, "-js")
		await expect(packageInput).toBeValid()
		await expect(screen.queryByText(MISSING_FIELD_NOTES.package)).not.toBeInTheDocument()
	},
}

// an inspection Topic on the fourth Monday in Tokyo, with the time zone line under its schedule
export const InspectionTopicInAnotherZone: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, scheduledWeekOfMonth: "fourth" },
			scheduledTimeZone: "Asia/Tokyo",
		}),
	},
	play: async () => {
		// the fourth week and the line that names Tokyo's time zone
		const weekSelect = await screen.findByRole("combobox", { name: "Scheduled week" })
		await expect(weekSelect).toHaveTextContent("Fourth")
		await expect(screen.getByText("Times are in Japan Standard Time.")).toBeVisible()
	},
}

// a paused inspection Topic on Enterprise Scale, whose muted selects offer Monthly, Weekly and On push above the Pause,
// and whose Pause a changed select turns off
export const PausedInspectionTopic: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: {
				...INSPECTION_STORY_REPOSITORY,
				frequency: "weekly",
				canScheduleWeekly: true,
				canStartOnPush: true,
			},
			isSchedulePaused: true,
		}),
	},
	play: async () => {
		// the switch starts on as Paused, and picking On push turns it off as Pause
		const pauseSwitch = await screen.findByRole("switch", { name: "Paused" })
		await expect(pauseSwitch).toBeChecked()
		await userEvent.click(screen.getByRole("combobox", { name: "Frequency" }))
		await userEvent.click(await screen.findByRole("option", { name: "On push" }))
		await waitFor(() => expect(pauseSwitch).not.toBeChecked())
		await expect(pauseSwitch).toHaveAccessibleName("Pause")
	},
}

// The Share action must keep the saved visibility for a private repository.
export const PrivateInspection: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "Mapstore Performance",
			inspectionKind: "performance",
			visibility: "private",
			inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, isPrivateRepository: true },
		}),
		isMakingTopicPublic: true,
	},
	play: async () => {
		await findLoadedDialog()
		const title = await screen.findByDisplayValue("Mapstore Performance")
		await expect(title).toBeEnabled()
		await expect(screen.getByRole("combobox", { name: "Visibility" })).toHaveTextContent("private")
		await expect(screen.getByText("Private repos can’t have public inspections.")).toBeVisible()
		await expect(screen.queryByText("Invite people")).not.toBeInTheDocument()
	},
}
