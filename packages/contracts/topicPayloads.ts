// the topic request payloads: the draft, the create, the prompt and field updates, the proposed edit, the sources,
// the attachments, the podcast switch, and the home order
import { z } from "zod"
import {
	daysOfWeek,
	frequencies,
	maxTopicFindingsOptions,
	scheduledInspectionFrequencies,
	topicKinds,
	visibilities,
	weeksOfMonth,
} from "./enums"
import { inviteEmailAddress } from "./invites"
import { packageSkill } from "./packageSkills"
import { socialId } from "./social"
import { customSourceKeys, defaultSourceKeys } from "./sources"
import { scheduledTimePayload, timeZonePayload } from "./time"
import { displayEnum } from "./tolerantReads"
import {
	MAX_ATTACHMENT_CONTEXT_CHARS,
	MAX_DRAFT_INVITES,
	MAX_TOPIC_DRAFT_TAGS,
	MAX_TOPIC_INVITES,
	MAX_TOPIC_SOURCES,
	TOPIC_DRAFT_TAG_CHARS,
	TOPIC_NAME_CHARS,
	TOPIC_PROMPT_CHARS,
	topicCreateResponse,
	updateTopicSource,
} from "./topics"

// a source to add: an option key and its value
export const addTopicSourcePayload = z.object({
	// a source option key and its value. a default source takes no value
	sourceOption: z.enum([...defaultSourceKeys, ...customSourceKeys]),
	value: z.string().trim().max(2000).default(""),
})

export type AddTopicSourcePayload = z.infer<typeof addTopicSourcePayload>

// the tags a chat writes, and the results count as one of the editor's choices
const topicDraftTagsPayload = z.array(z.string().trim().min(1).max(TOPIC_DRAFT_TAG_CHARS)).max(MAX_TOPIC_DRAFT_TAGS)

const maxTopicFindingsPayload = z
	.number()
	.refine((value) => (maxTopicFindingsOptions as readonly number[]).includes(value))

// a Topic's schedule version, which each schedule write names so a write from a stale read is refused
export const scheduleVersionPayload = z.number().int().nonnegative()

// the settings that a topic and a topic draft both have. each is optional, so a call names only the settings it changes
export const topicSettingsShape = {
	name: z.string().trim().min(1).max(TOPIC_NAME_CHARS).optional(),
	tags: topicDraftTagsPayload.optional(),
	visibility: z.enum(visibilities).optional(),
	frequency: z.enum(frequencies).optional(),
	scheduledTime: scheduledTimePayload.optional(),
	scheduledDayOfWeek: z.enum(daysOfWeek).optional(),
	// a monthly Topic's week of the month, and the time zone the schedule is read in, from the device that saves it
	scheduledWeekOfMonth: z.enum(weeksOfMonth).optional(),
	scheduledTimeZone: timeZonePayload.optional(),
	maxTopicFindings: maxTopicFindingsPayload.optional(),
}

// a change to a saved topic's settings. the settings that a topic draft shares, and whether the topic's podcast is on
export const updateTopicFieldsPayload = z
	.object({ ...topicSettingsShape, isPodcastEnabled: z.boolean().optional() })
	.refine((fields) => Object.values(fields).some((value) => value !== undefined), "name at least one field")

export type UpdateTopicFieldsPayload = z.infer<typeof updateTopicFieldsPayload>

// what carl proposes changing, which the card previews over the topic as it stands. sources are named as the two
// acts the saving tools take, one adding and one dropping, so a source he does not name is never read as a removal
export const proposeTopicEditPayload = updateTopicFieldsPayload.extend({
	prompt: z.string().trim().min(1).max(TOPIC_PROMPT_CHARS).optional(),
	addSources: z.array(addTopicSourcePayload).max(MAX_TOPIC_SOURCES).optional(),
	removeSourceIds: z.array(z.string().min(1)).max(MAX_TOPIC_SOURCES).optional(),
})

export type ProposeTopicEditPayload = z.infer<typeof proposeTopicEditPayload>

// a team the topic draft names: its id for the save, its name for the card and for carl
export const topicDraftTeamPayload = z.object({
	teamId: z.string().trim().min(1),
	name: z.string().trim().min(1).max(200),
})

export type TopicDraftTeam = z.infer<typeof topicDraftTeamPayload>

// the topic draft the new-topic chat holds: what carl has written down so far, every field starting empty
export const topicDraftPayload = z.object({
	name: z.string().trim().max(TOPIC_NAME_CHARS).default(""),
	prompt: z.string().trim().max(TOPIC_PROMPT_CHARS).default(""),
	sources: z.array(addTopicSourcePayload).max(MAX_TOPIC_SOURCES).default([]),
	inviteEmails: z.array(inviteEmailAddress).max(MAX_DRAFT_INVITES).default([]),
	// who may read the topic, shared by invite unless the topic draft says otherwise
	visibility: z.enum(visibilities).default("invite"),
	// the team the topic joins at the save, one the user leads, or none
	team: topicDraftTeamPayload.nullable().default(null),
	// the settings a new topic draft starts with: no tags, a weekly scan on Wednesday morning, and ten findings kept
	tags: topicDraftTagsPayload.default([]),
	frequency: z.enum(frequencies).default("weekly"),
	scheduledTime: scheduledTimePayload.default("09:00"),
	scheduledDayOfWeek: z.enum(daysOfWeek).default("wednesday"),
	scheduledWeekOfMonth: z.enum(weeksOfMonth).default("first"),
	// the device's time zone, which the saved schedule is read in. absent from an app older than the field
	scheduledTimeZone: timeZonePayload.optional(),
	maxTopicFindings: maxTopicFindingsPayload.default(10),
	// whether the topic's podcast is on. absent on an instance with no speech model, which has no podcast
	isPodcastEnabled: z.boolean().optional(),
})

export type TopicDraft = z.infer<typeof topicDraftPayload>

// a topic draft with nothing written yet, every field at the payload's own default
export const EMPTY_TOPIC_DRAFT: TopicDraft = Object.freeze(topicDraftPayload.parse({}))

// the create_topic tool's input over mcp: a draft whose name and prompt are required
export const createTopicPayload = topicDraftPayload.extend({
	name: z.string().trim().min(1).max(TOPIC_NAME_CHARS),
	prompt: z.string().trim().min(1).max(TOPIC_PROMPT_CHARS),
})

// the payload that creates the Releases Topic: the device's time zone, and the Team that the Topic joins
export const createReleasesTopicPayload = z.object({
	scheduledTimeZone: timeZonePayload.optional(),
	teamId: z.string().trim().min(1).optional(),
})

export type CreateReleasesTopicPayload = z.infer<typeof createReleasesTopicPayload>

// the payload of Make a Skill. the new Skill's schedule is in the device's time zone
export const makeSkillPayload = z.object({ scheduledTimeZone: timeZonePayload.optional() })

export type MakeSkillPayload = z.infer<typeof makeSkillPayload>

// the values that the server fills in for a new Skill. the Skill form starts with these values if one is missing
export const skillDraft = topicDraftPayload
	.pick({ name: true, prompt: true, tags: true, sources: true, team: true })
	.extend({ topicKind: displayEnum(topicKinds), packageSkill })

export type SkillDraft = z.infer<typeof skillDraft>

// a Skill that the server could not make: its draft, and the field that is missing in the draft
const incompleteSkill = z.object({ skillDraft, missingField: displayEnum(["package", "team"]) })

export type IncompleteSkill = z.infer<typeof incompleteSkill>

// what Make a Skill returns: the id of the Skill that opens, or the incomplete Skill that the Skill form opens with
export const makeSkillResponse = z.union([topicCreateResponse, incompleteSkill])

export type MakeSkillResponse = z.infer<typeof makeSkillResponse>

// the body that turns a topic's podcast switch on or off
export const topicPodcastPayload = z.object({
	isPodcastEnabled: z.boolean(),
	isPodcastCommentsEnabled: z.boolean().optional(),
})

// the source suggestions body
export const suggestSourcesPayload = z.object({
	name: z.string().trim(),
	prompt: z.string().trim(),
	attachmentContext: z.string().trim().max(MAX_ATTACHMENT_CONTEXT_CHARS).default(""),
	excludeSources: z
		.array(z.object({ sourceOption: z.enum(customSourceKeys), value: z.string() }))
		.max(MAX_TOPIC_SOURCES),
	limit: z.number().int().min(1).max(MAX_TOPIC_SOURCES),
})

export type SuggestSourcesPayload = z.infer<typeof suggestSourcesPayload>

// the topic update body the edit modal saves. invites and sources are lists that the api reconciles
export const updateTopicPayload = z.object({
	// Only the manual editor can submit a Skill assignment.
	packageSkill: packageSkill.nullable().optional(),
	expectedSkillVersion: z.number().int().nonnegative().optional(),
	// the editable topic fields
	name: z.string().trim().min(1),
	prompt: z.string().trim().min(1),
	tags: z.array(z.string().trim().min(1)),
	frequency: z.enum(frequencies),
	scheduledTime: scheduledTimePayload,
	scheduledDayOfWeek: z.enum(daysOfWeek),
	// an inspection Topic's frequency, and the week of the month of an inspection Topic or a monthly Topic
	scheduledFrequency: z.enum(scheduledInspectionFrequencies).optional(),
	scheduledWeekOfMonth: z.enum(weeksOfMonth).optional(),
	// the device's time zone, which a changed schedule is read in, the schedule version the editor read, and whether the
	// schedule is paused. absent from an app older than the fields
	scheduledTimeZone: timeZonePayload.optional(),
	scheduleVersion: scheduleVersionPayload.optional(),
	isSchedulePaused: z.boolean().optional(),
	visibility: z.enum(visibilities),
	// how many findings a scan is set to keep for this topic
	maxTopicFindings: maxTopicFindingsPayload,
	// the full list of a topic's invited email addresses
	inviteEmails: z.array(inviteEmailAddress).max(MAX_TOPIC_INVITES),
	// stored, staged, and prompt-derived Sources are combined into one array and limited to MAX_TOPIC_SOURCES
	sources: z.array(updateTopicSource).max(MAX_TOPIC_SOURCES),
})

export type UpdateTopicPayload = z.infer<typeof updateTopicPayload>

// the edited attachment context body
export const attachmentContextPayload = z.object({ context: z.string().trim().max(MAX_ATTACHMENT_CONTEXT_CHARS) })

// the payload for attaching a page by url
export const attachmentUrlPayload = z.object({ url: z.string().trim().min(1).max(2000) })

// the position a featured topic, podcast episode, or Topic Post takes, in the home's order or its person's profile
// order. zero clears it
export const featuredOrderPayload = z.object({ position: z.number().int().min(0) })

// Keep a complete Home section within one reorder request.
export const HOME_FEATURED_LIMIT = 100
export const FEATURED_ORDER_BATCH_SIZE = 100

// Preserve the requested sequence, including removals at position zero.
export const featuredOrderBatch = z.object({
	section: z.enum(["topics", "films", "podcasts", "posts"]),
	moves: z
		.array(featuredOrderPayload.extend({ id: socialId }))
		.min(1)
		.max(FEATURED_ORDER_BATCH_SIZE),
})
export type FeaturedOrderBatch = z.infer<typeof featuredOrderBatch>
