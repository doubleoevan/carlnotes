// the podcast episode page contract: the episode, its topic, the findings it narrates, and its tables
import { z } from "zod"
import { topicImageOrigins } from "./enums"
import { topicFinding } from "./findings"
import { homePodcastEpisode, podcastEpisode, podcastEpisodeSummary, podcastEpisodeTranscriptBlock } from "./podcast"
import { commentThreadResponse, reactionSummary } from "./social"
import { imageRegenerationQuota } from "./topicImages"
import { topicResponse } from "./topics"

// a podcast episode's page. the episode with its chapters, and the topic with its visibility, byline, teams, inspection
// kind, and an inspection Topic's repository at the podcast episode's commit. the findings that the chapters narrate, whether the user may rate the findings or remove the episode,
// and the transcript
export const podcastEpisodePageResponse = z.object({
	podcastEpisode,
	topic: topicResponse
		.pick({
			id: true,
			name: true,
			prompt: true,
			visibility: true,
			owner: true,
			teamLink: true,
			team: true,
			roomTeams: true,
			isTopicOwner: true,
			inspectionKind: true,
			packageSkill: true,
			topicKind: true,
			inspectionRepository: true,
		})
		// the image that a chapter's finding note shows beside the topic's name. absent from an api older than the field
		.extend({ image: topicResponse.shape.image.optional() }),
	topicFindings: z.array(topicFinding),
	canRate: z.boolean(),
	// the podcast episode's listeners as last saved, which its counts line shows until its first poll a minute later.
	// absent from an api older than the field
	listenerCount: z.number().optional(),
	// whether this user may remove the podcast episode
	canRemovePodcastEpisode: z.boolean(),
	// whether this user may edit the podcast episode. the image's origin, its image prompt, and the regenerations this
	// month are null for anyone but an editor, and the regenerations are null for an admin too
	canEditPodcastEpisode: z.boolean(),
	podcastEpisodeImageOrigin: z.enum(topicImageOrigins).nullable(),
	podcastEpisodeImagePrompt: z.string().nullable(),
	imageRegenerationQuota: imageRegenerationQuota.nullable(),
	// the origin of the film's own image and the image prompt it was drawn from, both null for anyone but an editor
	// and for a film with no image of its own. both are optional, so a released app reads a page without them.
	// their names must not change, because the frozen api contract reads them
	topicPodcastEpisodeVideoImageOrigin: z.enum(topicImageOrigins).nullable().optional(),
	topicPodcastEpisodeVideoImagePrompt: z.string().nullable().optional(),
	// whether the podcast episode's image, and whether its film's image, is this editor's own upload, shown to them
	// alone until its image moderation can run. each is absent for any other image, and from an api older than the
	// fields
	isPodcastEpisodeImageUnchecked: z.boolean().optional(),
	isTopicVideoImageUnchecked: z.boolean().optional(),
	// this episode's position among the home podcast episodes and the home podcast episodes themselves, both null for
	// anyone but an admin
	homeOrder: z.number().nullable(),
	homePodcastEpisodes: z.array(homePodcastEpisode).nullable(),
	// this podcast episode's film's position among the home films and the home films themselves, both null for anyone but
	// an admin. both are optional, so a released app reads a page without them. their names must not change,
	// because the frozen api contract reads them
	topicPodcastEpisodeVideoHomeOrder: z.number().nullable().optional(),
	homeTopicPodcastEpisodeVideos: z.array(homePodcastEpisode).nullable().optional(),
	transcript: z.array(podcastEpisodeTranscriptBlock),
	// up to fifty of the topic's other published podcast episodes that the user may listen to, newest first, and up to
	// fifty published podcast episodes of other topics that the user may listen to, most related first
	topicPodcastEpisodes: z.array(podcastEpisodeSummary),
	relatedPodcastEpisodes: z.array(podcastEpisodeSummary),
	// the podcast episode's own reactions and the first page of its comment thread
	reactions: reactionSummary.optional(),
	commentThread: commentThreadResponse.optional(),
	// what a signed-in user may do with an inspection Topic's Fix Prompts and Inspection Findings. a visitor's read and
	// a Scan's podcast episode leave them out
	...topicResponse.pick({ canReadFixPrompts: true, canUpdateInspectionFindings: true }).shape,
	// the positions of an inspection podcast episode's finding chapters whose finding still needs a fix at the read
	actionableChapterPositions: z.array(z.number()).optional(),
})

export type PodcastEpisodePageResponse = z.infer<typeof podcastEpisodePageResponse>
