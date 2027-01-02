// a topic's fields in the topic card's shape, and an edit previewed over them
import { type TopicFrequency, toKnownDayOfWeek, toKnownFrequency, toKnownWeekOfMonth, type UnknownCase } from "./enums"
import { CUSTOM_SOURCE_OPTIONS, DEFAULT_SOURCES } from "./sources"
import type { ProposeTopicEditPayload, TopicDraft } from "./topicPayloads"
import type { TopicResponse } from "./topics"

// the fields of a topic the card shows
export type EditableTopicFields = Pick<
	TopicResponse,
	| "name"
	| "prompt"
	| "visibility"
	| "team"
	| "tags"
	// the schedule reads as the time of day, the day a weekly, biweekly or monthly scan runs, the week of a monthly
	// one, and the time zone the schedule is read in
	| "scheduledTime"
	| "scheduledDayOfWeek"
	| "scheduledWeekOfMonth"
	| "scheduledTimeZone"
	| "maxTopicFindings"
	// include podcast and invitation settings
	| "podcast"
	| "inviteEmails"
	| "inviteCursor"
	// each Source as its option key and summary, and each invite as its email
> & {
	// how often the topic runs, by its inspections if it is an inspection topic
	frequency: TopicFrequency | UnknownCase
	isInspection?: boolean
	// narrow each source and invitation to its editable fields
	sources: Pick<TopicResponse["sources"][number], "id" | "sourceKind" | "summary">[]
	invites: Pick<TopicResponse["invites"][number], "email">[]
}

// the draft of a topic that exists, which may be an inspection topic that runs on each push
export type ExistingTopicDraft = Omit<TopicDraft, "frequency"> & {
	frequency: TopicFrequency
	isInspection?: boolean
	inviteCursor?: string
}

/**
 * A topic's fields in the card's shape, with each source as its option key and summary, the team it is on,
 * its email invites, and whether its podcast is on. A source of a kind no option offers is left out. Given a proposal, the topic reads as it
 * would with that change applied.
 */
export function toEditableTopicDraft(
	topic: EditableTopicFields,
	proposedTopicEdit?: ProposeTopicEditPayload | null,
): ExistingTopicDraft {
	// drop the sources the proposal would remove, then add the ones it would add
	const removedSourceIds = new Set(proposedTopicEdit?.removeSourceIds ?? [])
	const keptSources = topic.sources
		.filter((topicSource) => !removedSourceIds.has(topicSource.id))
		.flatMap((topicSource) => {
			const sourceOptionKey = toSourceOptionKey(topicSource.sourceKind)
			return sourceOptionKey ? [{ sourceOption: sourceOptionKey, value: topicSource.summary }] : []
		})
	return {
		name: proposedTopicEdit?.name ?? topic.name,
		prompt: proposedTopicEdit?.prompt ?? topic.prompt,
		sources: [...keptSources, ...(proposedTopicEdit?.addSources ?? [])],
		...(topic.inviteCursor && !topic.inviteEmails ? { inviteCursor: topic.inviteCursor } : {}),
		inviteEmails: topic.inviteEmails ?? topic.invites.flatMap((invite) => (invite.email ? [invite.email] : [])),
		visibility: proposedTopicEdit?.visibility ?? topic.visibility,
		team: topic.team ? { teamId: topic.team.teamId, name: topic.team.name } : null,
		tags: proposedTopicEdit?.tags ?? topic.tags,
		...toEditableTopicSchedule(topic, proposedTopicEdit),
		isInspection: topic.isInspection,
		maxTopicFindings: proposedTopicEdit?.maxTopicFindings ?? topic.maxTopicFindings,
		// the podcast setting as proposed or as saved, absent for a topic with no podcast
		isPodcastEnabled: topic.podcast ? (proposedTopicEdit?.isPodcastEnabled ?? topic.podcast.isEnabled) : undefined,
	}
}

// a topic's schedule as proposed or as saved, where an unknown schedule value seeds the editor's default
function toEditableTopicSchedule(
	topic: EditableTopicFields,
	proposedTopicEdit?: ProposeTopicEditPayload | null,
): Pick<
	ExistingTopicDraft,
	"frequency" | "scheduledTime" | "scheduledDayOfWeek" | "scheduledWeekOfMonth" | "scheduledTimeZone"
> {
	const savedFrequency = topic.frequency === "push" ? topic.frequency : toKnownFrequency(topic.frequency)
	return {
		frequency: proposedTopicEdit?.frequency ?? savedFrequency,
		scheduledTime: proposedTopicEdit?.scheduledTime ?? topic.scheduledTime,
		scheduledDayOfWeek: proposedTopicEdit?.scheduledDayOfWeek ?? toKnownDayOfWeek(topic.scheduledDayOfWeek),
		scheduledWeekOfMonth: proposedTopicEdit?.scheduledWeekOfMonth ?? toKnownWeekOfMonth(topic.scheduledWeekOfMonth),
		scheduledTimeZone: proposedTopicEdit?.scheduledTimeZone ?? topic.scheduledTimeZone,
	}
}

// the option key that saves a source of this kind, or null for a kind no option offers
function toSourceOptionKey(sourceKind: string): TopicDraft["sources"][number]["sourceOption"] | null {
	const sourceOption = [...DEFAULT_SOURCES, ...CUSTOM_SOURCE_OPTIONS].find((option) => option.sourceKind === sourceKind)
	return sourceOption?.key ?? null
}
