// topic action menu tests: the order of the topic page's editing options, who sees each, and their icons
import { expect, test } from "bun:test"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { toEditTopicTitle, toTopicEditAction } from "@carlnotes/core/lib/inspectionTopicPage"
import { toEditOptions, toTopicActionLayout, toTopicActionOptions } from "./TopicActions"

// whether the user may edit the topic, whether its latest podcast episode has a ready film, whether it has one, and
// whether the topic is an inspection Topic with its repository
type ToTopicOptions = { canEdit: boolean; hasFilm: boolean; hasPodcastEpisode: boolean; isInspection?: boolean }

// a topic as its editor or a follower reads it, with its latest podcast episode and that podcast episode's film
function toTopic({ canEdit, hasFilm, hasPodcastEpisode, isInspection = false }: ToTopicOptions): TopicResponse {
	const video = { videoUrl: "/api/episodes/episode-1/video.mp4", captionsUrl: "/api/episodes/episode-1/captions.vtt" }
	const podcastEpisode = toPodcastEpisodeFixture({ video: hasFilm ? video : null })
	const podcast = { topicPodcastEpisodeVideoSection: { podcastEpisode } }
	return toTestTopicResponse({
		canEdit,
		podcast: (hasFilm ? podcast : null) as TopicResponse["podcast"],
		latestPodcastEpisode: hasPodcastEpisode ? podcastEpisode : null,
		...(isInspection && {
			inspectionKind: "performance",
			inspectionRepository: {
				githubOwner: "acme",
				githubName: "clinic",
				commitSha: null,
				modulePaths: null,
				inspectionStatus: null,
				pauseReason: null,
				failureReason: null,
			},
		}),
	})
}

// the labels of the options the topic page gives the actions menu, and the dialogs its editing options open
function toTopicOptions(
	topic: TopicResponse,
	{ canPublish = false, isAdminUser = false }: { canPublish?: boolean; isAdminUser?: boolean } = {},
): { optionLabels: string[]; openedDialogs: string[] } {
	const topicActionLayout = toTopicActionLayout({ topic, isSignedIn: true, isBookmarkedView: false, isJoinable: false })
	const noop = (): void => {}
	const openedDialogs: string[] = []
	const topicActionOptions = toTopicActionOptions({
		topic: { ...topic, topicPosts: { topicPosts: [], canPublish } },
		isAdminUser,
		topicActionLayout,
		onAddTopicToTeam: noop,
		onShareTopic: noop,
		onNewTopicPost: noop,
		onToggleFollowTopic: noop,
		onRankHomeTopic: noop,
		onRankProfileTopic: noop,
		onEditTopic: () => openedDialogs.push("topic"),
		onEditTopicVideo: () => openedDialogs.push("film"),
		onEditPodcastEpisode: () => openedDialogs.push("podcast"),
		onTransferTopic: () => openedDialogs.push("transfer"),
		onDeleteTopic: noop,
	})

	// select each option that opens a form, then read the labels
	for (const topicActionOption of topicActionOptions) {
		if (/^(Edit|Transfer)/.test(topicActionOption.label)) {
			topicActionOption.onSelect()
		}
	}
	return { optionLabels: topicActionOptions.map((topicActionOption) => topicActionOption.label), openedDialogs }
}

test("a topic's editor gets Edit topic, Edit film, then Edit podcast between Share topic and Delete topic", () => {
	const { optionLabels, openedDialogs } = toTopicOptions(
		toTopic({ canEdit: true, hasFilm: true, hasPodcastEpisode: true }),
	)
	const shareIndex = optionLabels.indexOf("Share topic")
	expect(optionLabels.slice(shareIndex)).toEqual([
		"Share topic",
		"Edit topic",
		"Edit film",
		"Edit podcast",
		"Delete topic",
	])
	expect(openedDialogs).toEqual(["topic", "film", "podcast"])
})

test("an inspection Topic's editor gets Edit inspection in place of Edit topic, opening its form, and a follower does not", () => {
	const { optionLabels, openedDialogs } = toTopicOptions(
		toTopic({ canEdit: true, hasFilm: false, hasPodcastEpisode: false, isInspection: true }),
	)
	expect(optionLabels.filter((optionLabel) => optionLabel.startsWith("Edit"))).toEqual(["Edit inspection"])
	expect(openedDialogs).toEqual(["topic"])
	const followerLabels = toTopicOptions(
		toTopic({ canEdit: false, hasFilm: false, hasPodcastEpisode: false, isInspection: true }),
	).optionLabels
	expect(followerLabels).not.toContain("Edit inspection")
})

test("an admin who owns an inspection gets Transfer inspection right above Delete inspection, and nobody else does", () => {
	// the option of an admin who owns the inspection opens the transfer dialog
	const inspectionTopic = {
		...toTopic({ canEdit: true, hasFilm: false, hasPodcastEpisode: false, isInspection: true }),
		isTopicOwner: true,
	}
	const { optionLabels, openedDialogs } = toTopicOptions(inspectionTopic, { isAdminUser: true })
	expect(optionLabels.slice(-3)).toEqual(["Edit inspection", "Transfer inspection", "Delete inspection"])
	expect(openedDialogs).toEqual(["topic", "transfer"])

	// an owner who is no admin, an admin who doesn't own the Inspection, and every other kind of Topic get no option
	const ordinaryTopic = { ...toTopic({ canEdit: true, hasFilm: false, hasPodcastEpisode: false }), isTopicOwner: true }
	for (const { topic, isAdminUser } of [
		{ topic: inspectionTopic, isAdminUser: false },
		{ topic: { ...inspectionTopic, isTopicOwner: false }, isAdminUser: true },
		{ topic: ordinaryTopic, isAdminUser: true },
		{ topic: { ...ordinaryTopic, packageSkill: { registry: "npm" as const, name: "zod" } }, isAdminUser: true },
		{ topic: { ...ordinaryTopic, topicKind: "releases" as const }, isAdminUser: true },
	]) {
		expect(toTopicOptions(topic, { isAdminUser }).optionLabels).not.toContain("Transfer inspection")
	}
})

test("Edit film needs a ready film, Edit podcast needs a podcast episode, and a follower gets neither", () => {
	const audioOnlyLabels = toTopicOptions(
		toTopic({ canEdit: true, hasFilm: false, hasPodcastEpisode: true }),
	).optionLabels
	expect(audioOnlyLabels).toContain("Edit podcast")
	expect(audioOnlyLabels).not.toContain("Edit film")
	const noPodcastLabels = toTopicOptions(
		toTopic({ canEdit: true, hasFilm: false, hasPodcastEpisode: false }),
	).optionLabels
	expect(noPodcastLabels).not.toContain("Edit podcast")
	const followerLabels = toTopicOptions(
		toTopic({ canEdit: false, hasFilm: true, hasPodcastEpisode: true }),
	).optionLabels
	expect(followerLabels.filter((optionLabel) => optionLabel.startsWith("Edit"))).toEqual([])
})

test("the editing options have the pencil, the clapperboard, and the mic on both pages", () => {
	const noop = (): void => {}
	const editOptions = toEditOptions({
		editTopic: toTopicEditAction({}, noop),
		onEditTopicVideo: noop,
		onEditPodcastEpisode: noop,
	})
	expect(editOptions.map((editOption) => [editOption.label, editOption.Icon.displayName])).toEqual([
		["Edit topic", "Pencil"],
		["Edit film", "Clapperboard"],
		["Edit podcast", "Mic"],
	])
})

test("whoever may publish gets New post right above Share topic, and no one else does", () => {
	const topic = toTopic({ canEdit: false, hasFilm: false, hasPodcastEpisode: false })
	const { optionLabels } = toTopicOptions(topic, { canPublish: true })
	expect(optionLabels.slice(optionLabels.indexOf("New post"), optionLabels.indexOf("New post") + 2)).toEqual([
		"New post",
		"Share topic",
	])
	expect(toTopicOptions(topic).optionLabels).not.toContain("New post")
})

test("Edit skill goes straight to the same titled form before any entries are published", () => {
	// Keep the same permission and order for the Topic and episode menus.
	const packageSkill = { registry: "npm" as const, name: "zod" }
	const skillTopic = { ...toTopic({ canEdit: true, hasFilm: true, hasPodcastEpisode: true }), packageSkill }
	const { optionLabels, openedDialogs } = toTopicOptions(skillTopic)
	expect(optionLabels.filter((label) => label.startsWith("Edit"))).toEqual(["Edit skill", "Edit film", "Edit podcast"])
	expect(openedDialogs).toEqual(["topic", "film", "podcast"])
	expect(toTopicKindDefinition(skillTopic).shouldOpenEditFormDirectly).toBe(true)
	expect(toEditTopicTitle(skillTopic)).toBe("Edit skill")
	expect(toTopicOptions({ ...skillTopic, canEdit: false }).optionLabels).not.toContain("Edit skill")

	// Keep Carl available when an admin removes the package and leave Inspection editing alone.
	const ordinaryTopic = { ...skillTopic, packageSkill: null }
	expect(toTopicKindDefinition(ordinaryTopic).shouldOpenEditFormDirectly).toBe(false)
	expect(toTopicOptions(ordinaryTopic).optionLabels).toContain("Edit topic")
	expect(toEditTopicTitle(ordinaryTopic)).toBe("Edit your topic")
	expect(toEditTopicTitle(undefined)).toBe("Your new topic")
	expect(toTopicKindDefinition({ topicKind: "inspection", inspectionKind: "quality" }).shouldOpenEditFormDirectly).toBe(
		true,
	)
	expect(toEditTopicTitle({ inspectionKind: "quality" })).toBe("Edit your inspection")
})
