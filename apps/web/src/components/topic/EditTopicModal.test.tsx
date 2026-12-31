// edit topic modal tests: what the podcast switch says for each state of the podcast, and what a retried Save does
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as topicClient from "@carlnotes/client/topicClient"
import { maxTopicFindingsOptions } from "@carlnotes/contracts/enums"
import type { TopicPodcast } from "@carlnotes/contracts/podcast"
import { toTopicPodcastFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { newTopicChoices } from "@carlnotes/core/hooks/useNewTopicChoice"
import { toUpdateTopicPayload, useTopicFields } from "@carlnotes/core/hooks/useTopicFields"
import { renderToStaticMarkup } from "react-dom/server"
import { PodcastSwitch } from "./EditTopicModal"
import { SkillTopicSection } from "./SkillTopicSection"
import { saveTopic } from "./saveTopic"
import type { TopicTeamField } from "./TopicTeamSelect"
import type { TopicFields } from "./useTopicFields"

// a topic's podcast that is on and gets full episodes, with nothing published
const topicPodcast = toTopicPodcastFixture({ canRemovePodcastEpisodes: true, seasons: [] })

// the topic's podcast, and whether the switch is on
type ToPodcastSwitchHtmlOptions = { topicPodcast: TopicPodcast; isPodcastEnabled: boolean }

// the switch's markup for a topic's podcast, with the switch on or off
function toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled }: ToPodcastSwitchHtmlOptions): string {
	return renderToStaticMarkup(
		<PodcastSwitch
			podcastSwitchId="podcast-switch"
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
	expect(toPodcastSwitchHtml({ topicPodcast, isPodcastEnabled: false })).toContain("Coffee Break is off")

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
		expect(fields.packageField?.required).toBe(true)
		expect(fields.packageField?.registry).toBe("npm")
		expect(fields.maxTopicFindings).toBe(Math.max(...maxTopicFindingsOptions))
		const ordinary = useTopicFields(undefined, false)
		expect(ordinary.maxTopicFindings).toBe(10)
		const existing = useTopicFields(toTestTopicResponse({ maxTopicFindings: 5 }), false, {
			isAdmin: true,
			isNewSkill: false,
		})
		expect(existing.maxTopicFindings).toBe(5)
		expect(fields.isSkillPublic).toBe(true)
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
		previousRegistry: "npm",
		setRegistry: () => {},
		name: " hono ",
		previous: "",
		required: true,
		version: 0,
		setName: () => {},
		markSaved: mock(() => {}),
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
	expect(fields.packageField.markSaved).toHaveBeenCalled()
	fields.packageField = { ...fields.packageField, required: false, previous: "hono", version: 1 }
	expect(toUpdateTopicPayload(fields).packageSkill).toBeUndefined()
	fields.packageField.registry = "pypi"
	expect(toUpdateTopicPayload(fields).packageSkill).toEqual({ registry: "pypi", name: "hono" })
	fields.packageField.previousRegistry = "pypi"
	fields.packageField.name = "HoNo"
	expect(toUpdateTopicPayload(fields).packageSkill).toBeUndefined()
	fields.packageField.previousRegistry = "npm"
	fields.packageField.registry = "npm"
	fields.packageField.name = "expo"
	expect(toUpdateTopicPayload(fields).packageSkill?.name).toBe("expo")
	fields.packageField.name = ""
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
			packageField.setName("https://github.com/Apple/Swift-Crypto.git")
			return null
		}
		// Compare equivalent inputs without losing a deliberate change of owner.
		expect(toUpdateTopicPayload(fields).packageSkill).toEqual({
			registry: "swift",
			name: "github.com/apple/swift-crypto",
		})
		const saved = {
			...packageField,
			previousRegistry: packageField.registry,
			previous: "github.com/apple/swift-crypto",
		}
		const edit = (name: string) => toUpdateTopicPayload({ ...fields, packageField: { ...saved, name } })
		expect(edit("apple/swift-crypto").packageSkill).toBeUndefined()
		expect(edit("fork/swift-crypto").packageSkill?.name).toBe("github.com/fork/swift-crypto")
		return <span>{packageField.registry}</span>
	}
	expect(renderToStaticMarkup(<Fields />)).toBe("<span>swift</span>")
})

test("render the shared Skill section in the public page with only confirmed advice", () => {
	const packageSkill = { registry: "npm" as const, name: "hono" }
	const ordinaryTopic = toTestTopicResponse()
	expect(renderToStaticMarkup(<SkillTopicSection topic={ordinaryTopic} />)).toBe("")
	const unpublishedTopic = toTestTopicResponse({ packageSkill })
	const unpublishedPage = renderToStaticMarkup(<SkillTopicSection topic={unpublishedTopic} />)
	expect(unpublishedPage).not.toContain("install")
	expect(unpublishedPage).toBe("")
	const range = ">=5.0.0 <6.0.0"
	const folder = "https://github.com/carlnotes/skills/tree/main/skills/hono"
	const installCommand = "bunx --bun skills add carlnotes/skills --skill hono"
	const source = "https://hono.dev/migration"
	const topic = toTestTopicResponse({
		packageSkill,
		publishedSkill: {
			folder,
			install: installCommand,
			ranges: [range],
			commit: "a".repeat(40),
			entries: [
				{
					...packageSkill,
					range,
					source,
					api: "json",
					id: "a",
					lookFor: "An undefined response",
					why: "Throws TypeError",
					fix: "Use null",
					checkedThrough: "5.0.6",
					changedAt: "5.0.0",
					kinds: ["quality"],
				},
			],
		},
	})
	// Hide an empty publication after the last confirmed entry is retired.
	const topicWithNoEntries = toTestTopicResponse({
		packageSkill,
		publishedSkill: { folder, install: installCommand, ranges: [], commit: "a".repeat(40), entries: [] },
	})
	expect(renderToStaticMarkup(<SkillTopicSection topic={topicWithNoEntries} />)).toBe("")
	const skillMarkup = renderToStaticMarkup(<SkillTopicSection topic={topic} />)
	expect(skillMarkup).toContain('aria-expanded="true"')
	expect(skillMarkup).toContain(">hono<")
	expect(skillMarkup).toContain("lucide-cpu-ai")
	expect(skillMarkup).toMatch(/View on GitHub<svg(?=[^>]*lucide-external-link)(?=[^>]*aria-hidden="true")/)
	expect(skillMarkup).toMatch(/source<svg(?=[^>]*lucide-external-link)(?=[^>]*aria-hidden="true")/)
	expect(skillMarkup).toContain(`href="${source}"`)
	expect(skillMarkup).not.toContain("All versions")
	expect(skillMarkup).not.toContain("combobox")
	expect(skillMarkup).toContain(">Copy<")
	expect(skillMarkup).toContain('aria-label="Copy install command"')
	expect(skillMarkup).toContain('aria-live="polite"')
	expect(skillMarkup).toContain(`title="${installCommand}"`)
	expect(skillMarkup).toContain(`href="${folder}"`)
	expect(skillMarkup).toContain("<h3")
	expect(skillMarkup).toContain("<h4")
	expect(skillMarkup).toContain("<strong")
	expect(skillMarkup).toContain("<code")
	expect(skillMarkup).toContain("sentence-link")
	expect(skillMarkup).toContain("accordion-trigger")
	expect(skillMarkup.indexOf(">Skill<")).toBeLessThan(skillMarkup.indexOf("lucide-cpu-ai"))
	expect(skillMarkup.indexOf("lucide-cpu-ai")).toBeLessThan(skillMarkup.indexOf("Copy install command"))
	expect(skillMarkup.indexOf("Copy install command")).toBeLessThan(skillMarkup.indexOf(">hono<"))
	expect(skillMarkup.indexOf(">hono<")).toBeLessThan(skillMarkup.indexOf("View on GitHub"))
	expect(skillMarkup.indexOf("View on GitHub")).toBeLessThan(skillMarkup.indexOf("<h4"))
	for (const part of [
		source,
		folder,
		installCommand,
		"5.0.6",
		"Throws TypeError",
		"Use null",
		"Copy install command",
	]) {
		expect(skillMarkup).toContain(part)
	}
})
