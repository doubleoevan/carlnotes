// edit topic modal tests: what the podcast switch says for each state of the podcast, and what a retried Save does
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as teamClient from "@carlnotes/client/teamClient"
import * as topicClient from "@carlnotes/client/topicClient"
import { maxTopicFindingsOptions, type TopicKind } from "@carlnotes/contracts/enums"
import type { TopicPodcast } from "@carlnotes/contracts/podcast"
import { toTopicPodcastFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import type { UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { newTopicChoices } from "@carlnotes/core/hooks/useNewTopicChoice"
import { toUpdateTopicPayload, useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import {
	RELEASES_STORY_TOPIC,
	STORY_SKILL_WITH_UNCONFIRMED_PACKAGE,
	STORY_SKILL_WITHOUT_TEAM,
} from "@carlnotes/core/lib/releasesTopicStories"
import { act } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { PodcastSwitch } from "./PodcastSwitch"
import { saveTopic } from "./saveTopic"
import { type TopicTeamField, useTopicTeamChoice } from "./TopicTeamSelect"
import type { TopicFields } from "./useTopicFields"

// a topic's podcast that is on and gets full episodes, with nothing published
const topicPodcast = toTopicPodcastFixture({ canRemovePodcastEpisodes: true, seasons: [] })

// the topic's podcast, whether the switch is on, and the topic's kind, an ordinary Topic by default
type ToPodcastSwitchHtmlOptions = { topicPodcast: TopicPodcast; isPodcastEnabled: boolean; topicKind?: TopicKind }

// the switch's markup for a topic's podcast, with the switch on or off
function toPodcastSwitchHtml({
	topicPodcast,
	isPodcastEnabled,
	topicKind = "topic",
}: ToPodcastSwitchHtmlOptions): string {
	return renderToStaticMarkup(
		<PodcastSwitch
			podcastSwitchId="podcast-switch"
			topic={{ topicKind }}
			topicPodcast={topicPodcast}
			isPodcastEnabled={isPodcastEnabled}
			isTopicOwner={false}
			onPodcastChange={() => {}}
		/>,
	)
}

// the switch says whether the podcast is on, and shows the free plan's short episode if the topic lacks full ones
test("the podcast switch says whether the podcast is on and shows the free plan's short episode", () => {
	// say whether the podcast is on
	expect(toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled: true })).toContain(
		"Coffee Break episode after every brew",
	)
	expect(toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled: false })).toContain("Coffee Break podcast is off")

	// name the podcast of the topic's own kind
	const releasesPodcastOptions = { topicPodcast, topicKind: "releases" } as const
	expect(toPodcastSwitchHtml({ ...releasesPodcastOptions, isPodcastEnabled: true })).toContain(
		"Releases episode after every update",
	)
	expect(toPodcastSwitchHtml({ ...releasesPodcastOptions, isPodcastEnabled: false })).toContain(
		"Releases podcast is off",
	)

	// show the free plan's short episode only if the topic lacks full episodes
	expect(toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled: true })).not.toContain(
		"latest 10-minute podcast episode",
	)
	expect(
		toPodcastSwitchHtml({ topicPodcast: { ...topicPodcast, hasFullPodcastEpisodes: false }, isPodcastEnabled: true }),
	).toContain("latest 10-minute podcast episode")
})

// the switch takes the id its Podcast field label names it by
test("the podcast switch takes the id of its field label", () => {
	expect(toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled: true })).toContain('id="podcast-switch"')
})

// put the topic client's spies back after each save test
afterEach(() => {
	mock.restore()
})

// the fields of a new private topic with one file staged to upload. the setters do nothing here
function toNewTopicFields(): TopicFields {
	const fields: Partial<TopicFields> = {
		name: "Coffee",
		prompt: "Coffee news",
		tags: [],
		frequency: "weekly",
		scheduledTime: "07:00",
		scheduledDayOfWeek: "monday",
		visibility: "private",
		maxTopicFindings: 5,
		isPodcastEnabled: false,
		emailInvites: [],
		usernameInvites: [],
		defaultSourceKeys: [],
		keptSources: [],
		addedSources: [],
		keptAttachments: [],
		pendingFiles: [new File(["notes"], "notes.txt", { type: "text/plain" })],
		setPendingFiles: () => {},
		promptSourceUrls: [],
	}
	return fields as TopicFields
}

// a retried Save after a failed attachment upload updates the topic the first attempt created
test("a retried saveTopic updates the topic the failed Save created", async () => {
	// the create succeeds, the first upload fails, and the retry's upload succeeds
	const sendCreateTopicSpy = spyOn(topicClient, "sendCreateTopic").mockResolvedValue("topic-1")
	const sendUpdateTopicSpy = spyOn(topicClient, "sendUpdateTopic").mockResolvedValue(undefined)
	spyOn(topicClient, "uploadTopicAttachment")
		.mockRejectedValueOnce(new Error("upload failed"))
		.mockResolvedValueOnce(undefined)
	const saveTopicOptions = {
		topic: undefined,
		createdTopicId: { current: null as string | null },
		fields: toNewTopicFields(),
		topicTeam: { assignTopicTeam: async () => {} } as unknown as TopicTeamField,
	}

	// the first Save creates the topic and throws on the upload
	await expect(saveTopic(saveTopicOptions)).rejects.toThrow("upload failed")
	expect(sendCreateTopicSpy).toHaveBeenCalledTimes(1)
	expect(saveTopicOptions.createdTopicId.current).toBe("topic-1")

	// the retry updates that topic and creates nothing
	expect(await saveTopic(saveTopicOptions)).toBe("topic-1")
	expect(sendCreateTopicSpy).toHaveBeenCalledTimes(1)
	expect(sendUpdateTopicSpy).toHaveBeenCalledWith("topic-1", expect.objectContaining({ name: "Coffee" }))
})

test("web and mobile offer Skill only to an admin and preserve the plain Inspection action", () => {
	const chosen = mock(() => {})
	for (const role of [undefined, "user", null]) {
		const choices = newTopicChoices(role, "skill", chosen)
		expect(choices.chosenDialog).toBeNull()
		expect(choices.onChooseSkill).toBeUndefined()
		choices.onChooseInspection()
		expect(chosen).toHaveBeenLastCalledWith("inspection")
	}
	const admin = newTopicChoices("admin", null, chosen)
	admin.onChooseSkill?.()
	expect(chosen).toHaveBeenLastCalledWith("skill")
	admin.onChooseInspection()
	expect(chosen).toHaveBeenLastCalledWith("inspection")
})
test("the shared new Skill form locks visibility and requires Package", () => {
	function Fields() {
		const fields = useTopicFields(undefined, false, { isAdmin: true, isNewSkill: true })
		expect(fields.visibility).toBe("public")
		expect(fields.packageField?.isRequired).toBe(true)
		expect(fields.packageField?.registry).toBe("npm")
		expect(fields.maxTopicFindings).toBe(Math.max(...maxTopicFindingsOptions))
		const ordinary = useTopicFields(undefined, false)
		expect(ordinary.maxTopicFindings).toBe(10)
		const existing = useTopicFields(toTestTopicResponse({ maxTopicFindings: 5 }), false, {
			isAdmin: true,
			isNewSkill: false,
		})
		expect(existing.maxTopicFindings).toBe(5)
		expect(fields.isAlwaysPublic).toBe(true)
		return null
	}
	renderToStaticMarkup(<Fields />)
})
test("the form of an incomplete Skill starts with every value that the server filled in", async () => {
	const skillFormHarness = await renderTestHook(() =>
		useTopicFields(undefined, false, {
			isAdmin: true,
			isNewSkill: true,
			incompleteSkill: STORY_SKILL_WITH_UNCONFIRMED_PACKAGE,
		}),
	)
	try {
		// a save without a change sends every value of the Skill's draft
		const { name, prompt, tags, packageSkill } = STORY_SKILL_WITH_UNCONFIRMED_PACKAGE.skillDraft
		expect(toUpdateTopicPayload(skillFormHarness.read())).toMatchObject({
			name,
			prompt,
			tags,
			packageSkill,
			visibility: "public",
			maxTopicFindings: 20,
			sources: [
				{ sourceKind: "rss", config: { url: "https://github.com/eslint/eslint/releases.atom" } },
				{ sourceKind: "url", config: { url: "https://eslint.org/docs/latest/use/migrate-to-10.0.0" } },
			],
		})

		// the package field has its note until the admin changes the package
		expect(skillFormHarness.read().packageField?.isPackageUnconfirmed).toBe(true)
		await act(async () => skillFormHarness.read().packageField?.setPackageName("@eslint/js"))
		expect(skillFormHarness.read().packageField?.isPackageUnconfirmed).toBe(false)
	} finally {
		await skillFormHarness.close()
	}
})
test("the Team field of an incomplete Skill starts empty and has its note until a team is picked", async () => {
	const defaultTeam = { teamId: "team-coffee", name: "Coffee Break", isDefaultTeam: true }
	const fetchTeamsSpy = spyOn(teamClient, "fetchLeaderTeams").mockResolvedValue([defaultTeam] as never)
	const { team } = STORY_SKILL_WITHOUT_TEAM.skillDraft
	const teamFieldHarness = await renderTestHook(() => useTopicTeamChoice(undefined, team))
	try {
		// the field starts empty, because the default team would hide that the Skill has no team
		await waitForHook(() => !teamFieldHarness.read().isLoading)
		expect(teamFieldHarness.read()).toMatchObject({ selectedTeamIds: [], isTeamMissing: true })
		await act(async () => teamFieldHarness.read().setSelectedTeamIds(["team-coffee"]))
		expect(teamFieldHarness.read()).toMatchObject({ selectedTeamIds: ["team-coffee"], isTeamMissing: false })
		expect(fetchTeamsSpy).toHaveBeenCalledTimes(1)
	} finally {
		await teamFieldHarness.close()
	}

	// a new Skill from the menu starts on the default team, without a note
	const menuTeamFieldHarness = await renderTestHook(() => useTopicTeamChoice(undefined))
	try {
		await waitForHook(() => !menuTeamFieldHarness.read().isLoading)
		expect(menuTeamFieldHarness.read()).toMatchObject({ selectedTeamIds: ["team-coffee"], isTeamMissing: false })
	} finally {
		await menuTeamFieldHarness.close()
	}
})
test("the shared Releases form offers no package and keeps its fixed Source", () => {
	function Fields() {
		const topic = { ...RELEASES_STORY_TOPIC, prompt: "New versions of https://example.com/packages" }
		const fields = useTopicFields(topic, false, { isAdmin: true, isNewSkill: false })
		expect(fields.packageField).toBeUndefined()
		expect(fields.isAlwaysPublic).toBe(true)

		// a url in the prompt doesn't become a Source, and the save keeps the saved Source
		expect(fields.promptSourceUrls).toEqual([])
		expect(toUpdateTopicPayload(fields)).toMatchObject({
			visibility: "public",
			frequency: "weekly",
			maxTopicFindings: 20,
			sources: [{ id: "package-registries" }],
		})
		return null
	}
	renderToStaticMarkup(<Fields />)
})
test("save a public Skill through the normal form, change the mark and clear it", async () => {
	const create = spyOn(topicClient, "sendCreateTopic").mockResolvedValue("skill-1")
	const fields = toNewTopicFields()
	fields.pendingFiles = []
	fields.visibility = "public"
	fields.packageField = {
		registry: "npm",
		savedRegistry: "npm",
		setRegistry: () => {},
		packageName: " hono ",
		savedPackageName: "",
		isRequired: true,
		isPackageUnconfirmed: false,
		skillVersion: 0,
		setPackageName: () => {},
		markPackageSaved: mock(() => {}),
	}
	const options = {
		topic: undefined,
		createdTopicId: { current: null as string | null },
		fields,
		topicTeam: { assignTopicTeam: async () => {} } as unknown as TopicTeamField,
	}
	expect(await saveTopic(options)).toBe("skill-1")
	expect(create).toHaveBeenCalledWith(
		expect.objectContaining({ visibility: "public", packageSkill: { name: "hono", registry: "npm" } }),
	)
	expect(fields.packageField.markPackageSaved).toHaveBeenCalled()
	fields.packageField = { ...fields.packageField, isRequired: false, savedPackageName: "hono", skillVersion: 1 }
	expect(toUpdateTopicPayload(fields).packageSkill).toBeUndefined()
	fields.packageField.registry = "pypi"
	expect(toUpdateTopicPayload(fields).packageSkill).toEqual({ registry: "pypi", name: "hono" })
	fields.packageField.savedRegistry = "pypi"
	fields.packageField.packageName = "HoNo"
	expect(toUpdateTopicPayload(fields).packageSkill).toBeUndefined()
	fields.packageField.savedRegistry = "npm"
	fields.packageField.registry = "npm"
	fields.packageField.packageName = "expo"
	expect(toUpdateTopicPayload(fields).packageSkill?.name).toBe("expo")
	fields.packageField.packageName = ""
	expect(toUpdateTopicPayload(fields)).toMatchObject({ packageSkill: null, expectedSkillVersion: 1 })
})

test("the shared editor accepts Swift and keeps the owner when switching forks", () => {
	function Fields() {
		const fields = useTopicFields(undefined, false, { isAdmin: true, isNewSkill: true })
		const packageField = fields.packageField
		if (!packageField) {
			throw Error("Missing Package field for a new Skill")
		}
		if (packageField.registry === "npm") {
			// Exercise the same language and package handlers on web and mobile.
			packageField.setRegistry("swift")
			packageField.setPackageName("https://github.com/Apple/Swift-Crypto.git")
			return null
		}
		// Compare equivalent inputs without losing a deliberate change of owner.
		expect(toUpdateTopicPayload(fields).packageSkill).toEqual({
			registry: "swift",
			name: "github.com/apple/swift-crypto",
		})
		const savedPackageField = {
			...packageField,
			savedRegistry: packageField.registry,
			savedPackageName: "github.com/apple/swift-crypto",
		}
		const toPayloadWithPackage = (packageName: string): UpdateTopicPayload =>
			toUpdateTopicPayload({ ...fields, packageField: { ...savedPackageField, packageName } })
		expect(toPayloadWithPackage("apple/swift-crypto").packageSkill).toBeUndefined()
		expect(toPayloadWithPackage("fork/swift-crypto").packageSkill?.name).toBe("github.com/fork/swift-crypto")
		return <span>{packageField.registry}</span>
	}
	expect(renderToStaticMarkup(<Fields />)).toBe("<span>swift</span>")
})
