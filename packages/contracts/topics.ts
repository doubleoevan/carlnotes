// the topic contracts: the feed and page payloads, scans, the gate, sources, attachments, and the draft limits

import { z } from "zod"
import { cardsPagePosition, toCardsListPage } from "./cardPages"
import { chatMention } from "./chat"
import {
	attachmentStatuses,
	daysOfWeek,
	editableSourceKinds,
	fetchedSourceKinds,
	frequencies,
	type InspectionKind,
	scanStatuses,
	topicImageOrigins,
	topicSectionKeys,
	type UnknownCase,
	visibilities,
	weeksOfMonth,
} from "./enums"
import { topicFinding } from "./findings"
import { podcastEpisodeCard } from "./home"
import { inspectionFindingCounts } from "./inspectionFindings"
import { inspectionReadFields, inspectionRepositoryLine } from "./inspectionRepositories"
import {
	INSPECTION_KIND_NAMES,
	inspectionFailureReasonDisplay,
	inspectionKindDisplay,
	inspectionStatuses,
} from "./inspections"
import { invite } from "./invites"
import { packageSkill, publishedSkill } from "./packageSkills"
import { podcastEpisode, podcastEpisodeSummary, publishedPodcastEpisodeSummary, topicPodcast } from "./podcast"
import { profileIdentity } from "./profiles"
import { commentThreadResponse, reactionSummary } from "./social"
import { customSourceKeys } from "./sources"
import { displayEnum } from "./tolerantReads"
import { imageRegenerationQuota, topicImageUrls } from "./topicImages"
import { topicPostsResponse } from "./topicPosts"

// how long a topic prompt may grow before a copy-paste is treated as an attachment
export const TOPIC_PROMPT_CHARS = 2_000

// how long a topic name may be, and how many people one draft may invite
export const TOPIC_NAME_CHARS = 200

export const MAX_DRAFT_INVITES = 20
// how many invited email addresses one topic save may list. a save sends the topic's whole pending list
export const MAX_TOPIC_INVITES = 1000

/**
 * Returns an inspection Topic's default name: the repository's name on GitHub with its dashes, underscores, and dots as
 * spaces and each word capitalized, or the name as it is if it has no words, then the inspection kind's name, as
 * "Bean Market Performance inspection" for bean-market. A long repository name is cut so the kind's name always fits.
 */
export function toInspectionTopicName(repository: { githubName: string }, inspectionKind: InspectionKind): string {
	// Keep room for the inspection kind even with a long repository name.
	const inspectionLabel = `${INSPECTION_KIND_NAMES[inspectionKind]} inspection`
	const name = toCapitalizedRepositoryName(repository.githubName)
	return `${name.slice(0, TOPIC_NAME_CHARS - inspectionLabel.length - 1).trim()} ${inspectionLabel}`
}

/**
 * Returns a GitHub repository's name as capitalized words, as "Bean Market" for bean-market.
 */
export function toCapitalizedRepositoryName(githubName: string): string {
	const words = githubName.split(/[-_.]+/).filter(Boolean)
	return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || githubName
}

// how many Sources one topic may hold, the same on every plan.
export const MAX_TOPIC_SOURCES = 10

// the limits on the tags a chat writes onto a topic
export const MAX_TOPIC_DRAFT_TAGS = 10

export const TOPIC_DRAFT_TAG_CHARS = 40

// the details of a topic that the homepage card and the topic page both show: its header fields plus its topic
// finding rows
const topicDetails = z.object({
	id: z.string(),
	name: z.string(),
	// the prompt for the topic. the design keeps it separate from the topic name
	prompt: z.string(),
	tags: z.array(z.string()),
	frequency: displayEnum(frequencies),
	// the time of day that a scan runs, "HH:MM" 24-hour. scheduledDayOfWeek only matters if frequency is weekly,
	// biweekly or monthly, and scheduledWeekOfMonth if it is monthly
	scheduledTime: z.string(),
	scheduledDayOfWeek: displayEnum(daysOfWeek),
	// the week of the month, the time zone the schedule is read in, and the version a calendar write names. absent from
	// an api older than the fields
	scheduledWeekOfMonth: displayEnum(weeksOfMonth).optional(),
	scheduledTimeZone: z.string().optional(),
	scheduleVersion: z.number().int().optional(),
	// whether the schedule is paused. absent from an api older than the field
	isSchedulePaused: z.boolean().optional(),
	// how many findings a scan is set to keep for this topic
	maxTopicFindings: z.number(),
	// the inspection kind of an inspection Topic, which an app that does not know the kind reads as a label. null for a
	// Topic that runs Scans, and absent from an api older than the field
	inspectionKind: inspectionKindDisplay.nullable().optional(),
	packageSkill: packageSkill.nullable().optional(),
	// the topic owner
	owner: profileIdentity.nullable(),
	// isTopicOwner gates attachment downloads. newCount is the user's unconsumed count for the "# new" badge
	isTopicOwner: z.boolean(),
	// the sender's own retained history remains available while they can read the Topic
	canReadPersonalSources: z.boolean().optional(),
	newCount: z.number(),
	// whether a team owns the topic
	isOnTeam: z.boolean(),
	// whether the user is an active member of any team holding the topic
	isTeamMember: z.boolean(),
	// the user's unseen chat room mentions, latest first, counted on the name's badge. empty with none
	chatMentions: z.array(chatMention),
	// the byline a team topic derives: the team itself, for anyone who can open its page. the owner otherwise
	teamLink: z
		.object({
			teamId: z.string(),
			name: z.string(),
			// the version of its own uploaded image, or null for the initials and tint drawn from its name and id
			avatarVersion: z.string().nullable(),
		})
		.nullable(),
	// canRate hides the rating row on a topic the user only reads
	canRate: z.boolean(),
	// whether the requesting user subscribes to this topic
	isSubscribed: z.boolean(),
	// how many subscribers the topic has, shown in the info popover
	subscriberCount: z.number(),
	// how many teams hold this topic, shown in the info popover under the follower count
	teamCount: z.number(),
	// the topic visibility, which decides which share options are live
	visibility: z.enum(visibilities),
	// schedule shown in the info popover
	createdAt: z.string(),
	lastScanAt: z.string().nullable(),
	// how long the latest succeeded scan took, in milliseconds. null until a scan has succeeded
	lastScanDurationMs: z.number().nullable(),
	// this calendar month's cost in dollars, each scan with the podcast episode and the film it led to, for the owner
	// (and admins on the topic detail page). null otherwise
	monthCostDollars: z.number().nullable(),
	// an AI generated recap of the latest scan. null until a scan has succeeded
	scanSummary: z.string().nullable(),
	// the attachments and sources shown in the info popover
	attachments: z.array(
		z.object({
			id: z.string(),
			filename: z.string(),
			sourceUrl: z.string().nullable(),
			status: displayEnum(attachmentStatuses),
			// the generated context that every later scan uses, for the owner and admins to edit. null for anyone else
			context: z.string().nullable(),
			// what a failed attachment tells the owner and admins. null unless the attachment failed, and null for anyone else
			failureMessage: z.string().nullable(),
		}),
	),
	// topic sources with a display summary derived server side from each source's config
	sources: z.array(
		z.object({
			id: z.string(),
			sourceKind: displayEnum(fetchedSourceKinds),
			summary: z.string(),
			// what the source is identified by, which is what a suggestion is deduped against
			value: z.string(),
			status: displayEnum(attachmentStatuses),
			error: z.string().nullable(),
		}),
	),
	findings: z.array(topicFinding),
	// the latest published podcast episode that the user may listen to, with its chapters.
	// null with none, or on an instance with no speech model
	latestPodcastEpisode: podcastEpisode.nullable(),
	// the topic's own reactions, shown in the topic roast. absent on a poll reload
	reactions: reactionSummary.optional(),
	// the topic's image at every size, null until its first render lands
	image: topicImageUrls.nullable(),
})

export type TopicDetails = z.infer<typeof topicDetails>

// a topic feed: a topic's details plus what the trending sort reads, which the homepage renders nowhere. how many
// people opened the topic, and when its newest shown finding was found, or its created time with none
const topicFeed = topicDetails.extend({
	viewerCount: z.number(),
	feedUpdatedAt: z.string(),
})

export type TopicFeed = z.infer<typeof topicFeed>

// a scan in the topic page history
export const topicScan = z.object({
	id: z.string(),
	status: displayEnum(scanStatuses),
	// when the scan ran. finishedAt stays null while it is running
	startedAt: z.string(),
	finishedAt: z.string().nullable(),
	// when the user stopped the scan, null for one that ran to the end. a stopped scan is still saved as succeeded
	stoppedAt: z.string().nullable(),
	// what the scan found, kept, and filtered
	foundCount: z.number(),
	keptCount: z.number(),
	filteredCount: z.number(),
	// the scan cost in dollars with the podcast episode and the film it led to. null unless the user owns the topic or
	// holds the platform admin role
	costDollars: z.number().nullable(),
	// why the scan failed
	error: z.string().nullable(),
	// the scan's published podcast episode, null if the scan has none or the user may not listen to it
	podcastEpisode: publishedPodcastEpisodeSummary.nullable(),
})

export type TopicScan = z.infer<typeof topicScan>

// one row of an inspection Topic's Inspection log: when the Inspection started, how it ended, the commit it read, what
// changed, and its published podcast episode, null if it has none or the user may not listen to it
const inspectionLogEntry = z.object({
	coverage: z.array(z.string()).optional(),
	...inspectionReadFields,
	customerModelCents: z.number().int().nonnegative().optional(),
	id: z.string(),
	startedAt: z.string(),
	status: displayEnum(inspectionStatuses),
	failureReason: inspectionFailureReasonDisplay.nullable(),
	commitSha: z.string().nullable(),
	// the first line of that commit's message, null if GitHub did not return it. absent from an api older than the field
	commitSubject: z.string().nullable().optional(),
	findingCounts: inspectionFindingCounts.nullable(),
	podcastEpisode: publishedPodcastEpisodeSummary.nullable(),
})
export type InspectionLogEntry = z.infer<typeof inspectionLogEntry>

// a topic related to a page's topic, with its latest published podcast episode that the user may listen to
const relatedTopic = z.object({
	id: z.string(),
	name: z.string(),
	latestPodcastEpisode: podcastEpisodeSummary.nullable(),
})

// a topic's related topics as their own read returns them. the topic's page holds the same list for a client that
// does not ask for the separate read
export const relatedTopicsResponse = z.object({ relatedTopics: z.array(relatedTopic) })
export type RelatedTopicsResponse = z.infer<typeof relatedTopicsResponse>

// a topic's full payload. the topic's details plus everything the detail page needs
export const topicResponse = topicDetails.extend({
	skillVersion: z.number().int().optional(),
	publishedSkill: publishedSkill.nullable().optional(),
	visibility: z.enum(visibilities),
	// the topic's podcast, null on an instance with no speech model
	podcast: topicPodcast.nullable(),
	// every ready film of the topic as a card, newest first. older API builds omit it
	topicPodcastEpisodeVideoCards: z.array(podcastEpisodeCard).optional(),
	// how many people opened the topic, saved with the page so its counts line shows it before the first poll. older
	// API builds omit it
	viewerCount: z.number().optional(),
	// the scan history, latest first, with a stopped scan left out. a read that asks for the newest scans alone holds the
	// newest page of the history, and how many scans the history lists
	scans: z.array(topicScan),
	scansPage: cardsPagePosition.optional(),
	// the active topic memories this reader may open. older API builds omit the count
	topicMemoryCount: z.number().int().nonnegative().optional(),
	// whether to reserve the feedback controls while the reader's Journal opens
	canRateTopicMemories: z.boolean().optional(),
	// the topic's pending invites, both the addresses it named and the links it created. empty for anyone but the owner
	invites: z.array(invite),
	areInvitesDeferred: z.boolean().optional(),
	// the next page of pending invitations
	inviteCursor: z.string().optional(),
	// every pending address when the owner edits a topic with more than one page of invites
	inviteEmails: z.array(z.string()).optional(),
	// number of manual scans left today. null for topics the user does not own
	manualScansRemaining: z.number().nullable(),
	// the plan's daily scan limit, which the scan button's tooltip pairs with what is left
	manualScanLimit: z.number().nullable(),
	// whether the user's monthly spend is past the manual scans cutoff, which blocks a scan the same way a used up daily
	// quota does
	isManualScanPaused: z.boolean(),
	// whether the user has spent their whole monthly budget, which stops scheduled scans too
	isSpendExhausted: z.boolean(),
	// whether this user may edit the topic: the owner, the owning team's active members, and admins
	canEdit: z.boolean(),
	// the team owning this topic, null on a topic no team owns. the page links the team only if reachable
	team: z.object({ teamId: z.string(), name: z.string(), isPublic: z.boolean() }).nullable(),
	// whether the user already asked to join the owning team, which the Join Team button reads
	hasRequestedToJoin: z.boolean(),
	// each holding team the user belongs to, one chat room each, ordered by name
	roomTeams: z.array(z.object({ teamId: z.string(), name: z.string() })),
	// whether the owner holds more daily topics than their plan runs
	isDailyFrequencyPaused: z.boolean(),
	// this topic's position in the Home topics as well as all home topics, both are null on the topic page
	homeOrder: z.number().nullable(),
	homeTopics: z.array(z.object({ id: z.string(), name: z.string(), homeOrder: z.number() })).nullable(),
	// up to fifty other topics most related to this one that the user may open, the public shown ones and the ones the
	// user reaches through their account, each with its latest published podcast episode that the user may listen to.
	// empty for a topic with no vector, on a poll reload, and for a client that reads them in a read of their own
	relatedTopics: z.array(relatedTopic),
	// the first page of the topic's comment thread. absent on a poll reload
	commentThread: commentThreadResponse.optional(),
	// the topic's Topic Posts, the user's own drafts first, and whether the user may publish one. absent on a poll reload
	topicPosts: topicPostsResponse.optional(),
	// which page of the Topic Posts a read that pages them holds, and how many the whole list holds
	topicPostsPage: cardsPagePosition.optional(),
	// the editor's image regenerations this month against the plan's limit, and whether the image was generated or
	// uploaded, and the image prompt it was drawn from. null for anyone who may not edit, the origin null for a topic with
	// no image yet, and the image prompt null for the house style and an upload
	imageRegenerationQuota: imageRegenerationQuota.nullable(),
	imageOrigin: z.enum(topicImageOrigins).nullable(),
	imagePrompt: z.string().nullable(),
	// whether the image is this editor's own upload, shown to them alone until its image moderation can run. absent
	// for any other image, and from an api older than the field
	isImageUnchecked: z.boolean().optional(),
	// the repository line of an inspection Topic. null for a Topic that runs Scans, and absent from an api older than the
	// field
	inspectionRepository: inspectionRepositoryLine.nullable().optional(),
	// whether the signed-in user may read Fix Prompts and update Inspection Findings on an inspection Topic, and start an
	// Inspection of it. absent from the visitors' copy, from a Topic that runs Scans, and from an api older than the
	// fields
	canReadFixPrompts: z.boolean().optional(),
	canUpdateInspectionFindings: z.boolean().optional(),
	canStartInspection: z.boolean().optional(),
	// how many Inspection Findings and Inspections an inspection Topic has, which its delete dialog counts for an editor.
	// absent for any other reader, from a Topic that runs Scans, and from an api older than the field
	inspectionCounts: z
		.object({ inspectionFindingCount: z.number().int().nonnegative(), inspectionCount: z.number().int().nonnegative() })
		.optional(),
	// an inspection Topic's Inspection log, newest first, at most INSPECTION_LOG_LIMIT of them, and how many Inspections
	// the Topic has. absent from a Topic that runs Scans and from an api older than the fields
	inspectionLog: z.array(inspectionLogEntry).optional(),
	inspectionLogCount: z.number().int().nonnegative().optional(),
})

export type TopicResponse = z.infer<typeof topicResponse>

/** Keep each Inspection kind's display name intact before the lowercase notes label. */
export function toTopicNotesTitle(
	topic: Pick<TopicResponse, "inspectionKind" | "packageSkill"> | null | undefined,
): string {
	if (topic?.inspectionKind == null) {
		return topic?.packageSkill ? "Skill notes" : "Tasting notes"
	}
	const kindName = topic.inspectionKind === "unknown" ? "Inspection" : INSPECTION_KIND_NAMES[topic.inspectionKind]
	return `${kindName} notes`
}

// one later page of a topic's scan history, newest first with a stopped scan left out, and how many scans the history
// lists
export const topicScansPage = toCardsListPage("scans", topicScan)

export type TopicScansPage = z.infer<typeof topicScansPage>

// Limit access responses to an invitation title or the owner’s recovery instructions.
export const topicAccessResponse = z.object({
	error: z.literal("forbidden"),
	gatedVisibility: z.enum(["invite", "inspection"]),
	inspectionRecovery: z
		.object({
			reason: z.enum(["lost", "private", "deleted", "unavailable"]),
			canCheck: z.boolean(),
		})
		.optional(),
	topicName: z.string().nullable().catch(null),
})

export const topicGateResponse = topicAccessResponse
	.pick({ error: true, topicName: true })
	.extend({ gatedVisibility: z.literal("invite") })
export type TopicGateResponse = z.infer<typeof topicGateResponse>
export type TopicAccessResponse = z.infer<typeof topicAccessResponse>

// a source in the update payload
export const updateTopicSource = z.union([
	z.object({ id: z.string() }),
	z.object({ sourceKind: z.enum(editableSourceKinds), config: z.record(z.string(), z.unknown()) }),
])

// the attachment context limit. a document this short is stored as written, and a longer one is summarized to fit
export const MAX_ATTACHMENT_CONTEXT_CHARS = 20_000

// the reason that the attachment workflow records for a file with no text
export const ATTACHMENT_NO_TEXT_REASON = "the file held no readable text"

// the start of the reason on an attachment that the scanner failed before the scanner was removed. no new row has it
const SCANNER_FLAGGED_REASON_PREFIX = "flagged by the scanner"

/**
 * Returns what a failed attachment tells its owner, from the reason that the attachment workflow recorded.
 */

export function toAttachmentFailureMessage(failureReason: string | null): string {
	// a file with no text to read, then a file that the scanner flagged before its removal, then any other failure
	if (failureReason === ATTACHMENT_NO_TEXT_REASON) {
		return "Carl found no text in this file, like a scanned PDF. Attach a copy whose text can be selected."
	}
	if (failureReason?.startsWith(SCANNER_FLAGGED_REASON_PREFIX)) {
		return "Carl's safety check flagged this file, so Carl won't read it."
	}
	return "Carl couldn't read this one."
}

// suggested sources, each already confirmed readable. name is the display name for the source
export const suggestSourcesResponse = z.object({
	sources: z.array(
		z.object({ sourceOption: z.enum(customSourceKeys), value: z.string(), name: z.string().optional() }),
	),
})

export type SuggestSourcesResponse = z.infer<typeof suggestSourcesResponse>

// the manual scan response which is how many manual scans the user has left today
export const manualScanResponse = z.object({ remainingScans: z.number() })

// the homepage payload. the collapsible sections of topic feeds, plus the user's topic-creation quota
export const topicFeedResponse = z.object({
	// each section pairs its key with its topic feeds
	sections: z.array(
		z.object({
			key: displayEnum(topicSectionKeys),
			position: cardsPagePosition.optional(),
			allTags: z.array(z.string()).optional(),
			// the first matching topics' ids and names for chat when the cards span multiple pages, up to the limit below
			topicChoices: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
			topics: z.array(topicFeed),
		}),
	),
	// how many topics the user can still create under their plan's topic limit
	topicsRemaining: z.number(),
	// the plan's topic limit, which the New Topic button pairs with what is left
	topicLimit: z.number(),
	// how many topics the plan can run on a daily frequency, and how many of those slots are still free
	dailyTopicLimit: z.number(),
	dailyTopicsRemaining: z.number(),
})

export const TOPICS_PER_PAGE = 5

// how many topics a section of the feed names for the chat picker
export const TOPIC_CHOICES_LIMIT = 100

// the one kind of topic a topic feed keeps: inspection Topics, or the topics that run Scans
export const TOPIC_FEED_KINDS = ["topics", "inspections", "skills"] as const
export const TOPIC_FEED_SELECTIONS = [
	...TOPIC_FEED_KINDS,
	"topics,inspections",
	"topics,skills",
	"inspections,skills",
] as const
export type TopicFeedKind = (typeof TOPIC_FEED_SELECTIONS)[number]

/**
 * Choose the feed kind from the Skill mark and Inspection kind.
 */
export function toTopicFeedKind(
	inspectionKind: string | null | undefined,
	skill?: unknown,
): (typeof TOPIC_FEED_KINDS)[number] {
	if (skill) {
		return "skills"
	}
	return inspectionKind ? "inspections" : "topics"
}

export type TopicFeedQuery = {
	yours: number
	subscribed: number
	tags?: string[]
	tagMatchMode?: import("./findings").TagMatchMode
	isTrending?: boolean
	// every kind of topic while absent
	topicKind?: TopicFeedKind
}

export type TopicFeedResponse = z.infer<typeof topicFeedResponse>

// the create-topic response which is the new topic's id
export const topicCreateResponse = z.object({ id: z.string() })

// the topics a team may add, each by id and name
export const addableTopicsResponse = z.object({ topics: z.array(z.object({ id: z.string(), name: z.string() })) })

export type AddableTopicsResponse = z.infer<typeof addableTopicsResponse>

// a public topic as the sitemap and llms.txt list it
export type PublicTopic = {
	id: string
	name: string
	description: string
	// when the topic last gained a shown finding, or when the topic was created if it has none, as an ISO string
	feedUpdatedAt: string
}

// the key of one homepage topic section
export type TopicSectionKey = (typeof topicSectionKeys)[number] | UnknownCase
