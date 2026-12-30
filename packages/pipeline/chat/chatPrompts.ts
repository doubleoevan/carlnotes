// the system prompt each chat reads, built from its template: the topic chat's, the team chat room's, and the
// new-topic chat's, with the blocks that fill them
import {
	toMaxTopicFindingsSentence,
	toScanFrequenciesSentence,
	toVisibilitiesSentence,
	toVisibilityOptionsSentence,
} from "@carlnotes/contracts/enums"
import { toSourceOptionsSentence, toSourceValueLines } from "@carlnotes/contracts/sources"
import type { TopicDraft, TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import type { ChatTurnInput } from "./chatMessages"
import { toPodcastEpisodeChapterBlock, toPodcastQuestionBlock } from "./podcastEpisodeQuestionPrompt"
import type { ChatContext, RetrievedFinding, TopicSettings } from "./retrieve"
import type { PodcastEpisodeChapterContext } from "./retrievePodcastEpisodeChapter"
import type { TeamChatContext } from "./retrieveTeam"
import type { TopicPostChatContext } from "./retrieveTopicPost"
import { toTopicPostBlock, toTopicPostQuestionBlock } from "./topicPostQuestionPrompt"

// the edit block for a turn without the topic tools
const EMPTY_EDIT_TOPIC_BLOCK = "None."

// whether the chat turn's question was spoken, which splices the spoken fragment above the chat's closing rules
type ChatPromptOptions = { isSpoken?: boolean }

// the topic chat's turn options: the edit block for a turn with the topic tools, the spoken flag, the podcast
// episode chapter a question asked from the podcast player was asked during, and the Topic Post a question asked from
// its page is about
type TopicChatPromptOptions = ChatPromptOptions & {
	editTopicBlock?: string
	podcastEpisodeChapter?: PodcastEpisodeChapterContext
	topicPost?: TopicPostChatContext
}

// the new-topic chat's options: the spoken flag, and what happened to the last proposal this turn
type NewTopicChatPromptOptions = ChatPromptOptions & { proposalOutcome?: string }

/** Keep the web search instructions and tool in sync for non-public inspections. */
export function canSearchWebForTopic(context: ChatContext): boolean {
	return !context.isCustomerPaid && (!context.inspectionBlock || context.topicSettings.visibility === "public")
}

/**
 * Builds the system prompt from the 'chat-topic.md' template, with everything a user could have written fenced as data.
 */
export async function buildTopicChatPrompt(
	chatContext: ChatContext,
	{
		editTopicBlock = EMPTY_EDIT_TOPIC_BLOCK,
		isSpoken: isSpokenChatTurn = false,
		podcastEpisodeChapter,
		topicPost,
	}: TopicChatPromptOptions = {},
): Promise<BuiltPrompt> {
	const [
		{ template: topicChatTemplate, name: topicChatPromptName, registryPrompt },
		chatGlossaryBlock,
		chatConductBlock,
		docsGuideBlock,
		openNewTopicBlock,
		searchWebBlock,
		spokenChatBlock,
		podcastQuestionBlock,
		topicPostQuestionBlock,
	] = await Promise.all([
		fetchPromptTemplate("chat-topic"),
		toGlossaryBlock(TOPIC_CHAT_GLOSSARY_LINE),
		loadPromptFragment("chat-conduct"),
		loadPromptFragment("chat-docs-guide"),
		loadPromptFragment("chat-open-new-topic"),
		canSearchWebForTopic(chatContext) ? loadPromptFragment("chat-search-web") : "",
		toSpokenBlock(isSpokenChatTurn),
		toPodcastQuestionBlock(podcastEpisodeChapter),
		toTopicPostQuestionBlock(topicPost),
	])

	// keep retrieved claims inside a fresh fence and splice only the finished fragment
	const topicMemoryBlock = chatContext.topicMemories
		? await loadPromptFragment("chat-search-topic-memories", { topicMemories: chatContext.topicMemories.background })
		: ""
	// fill the template, composing each list block first. the app's own blocks stay unfenced
	const topicChatPrompt = writePrompt(
		topicChatTemplate,
		{
			topicName: chatContext.topicName,
			topicPrompt: chatContext.topicPrompt || "Nothing written down yet.",
			topicSettingsBlock: toTopicSettingsBlock(chatContext.topicSettings, !!chatContext.inspectionBlock),
			findingsBlock: chatContext.inspectionBlock ?? toFindingsBlock(chatContext.findings),
			sourcesBlock: toSourcesBlock(chatContext.sources),
			scanSummariesBlock: toScanSummariesBlock(chatContext.scanSummaries),
			attachmentContext: chatContext.attachmentContext || "None.",
			chatAttachmentContext: chatContext.chatAttachmentContext || "None.",
			docsBlock: chatContext.docsBlock || "None.",
			podcastEpisodeChapterBlock: podcastEpisodeChapter ? toPodcastEpisodeChapterBlock(podcastEpisodeChapter) : "None.",
			topicPostBlock: topicPost ? toTopicPostBlock(topicPost) : "None.",
		},
		{
			editTopicBlock,
			glossaryBlock: chatGlossaryBlock,
			conductBlock: chatConductBlock,
			docsGuideBlock,
			openNewTopicBlock,
			podcastQuestionBlock,
			searchWebBlock,
			topicPostQuestionBlock,
			spokenBlock: spokenChatBlock,
		},
	)
	// keep the original prompt intact when the private Topic Memory fragment is absent
	return {
		prompt: topicMemoryBlock ? `${topicChatPrompt}\n\n${topicMemoryBlock}` : topicChatPrompt,
		name: topicChatPromptName,
		registryPrompt,
	}
}

// the one glossary line each chat writes for itself
const TOPIC_CHAT_GLOSSARY_LINE =
	"**Coffee Talk** is this conversation. Following a topic puts its brews in a reader's feed and, if they want, their email."
const TEAM_CHAT_GLOSSARY_LINE =
	"**Coffee Talk** is this conversation. This room belongs to the whole team, so everything you say here is read by every member."
const NEW_TOPIC_CHAT_GLOSSARY_LINE = "**Coffee Talk** is this conversation."

/**
 * The glossary block every chat prompt shares, with the source options from the source registry.
 */
async function toGlossaryBlock(chatGlossaryLine: string): Promise<string> {
	const { template } = await fetchPromptTemplate("chat-glossary")
	return writePrompt(
		template,
		{},
		{
			sourceOptions: toSourceOptionsSentence(),
			scanFrequencies: toScanFrequenciesSentence(),
			chatGlossaryLine,
		},
	)
}

/**
 * What changes on a spoken chat turn, written once for every chat: the reply is read aloud, so it is short and has no
 * markup. A typed chat turn gets an empty block without a fetch.
 */
async function toSpokenBlock(isSpoken: boolean): Promise<string> {
	return isSpoken ? loadPromptFragment("chat-spoken") : ""
}

// the outcome line for a turn whose message answered no proposal
const NO_PROPOSAL_OUTCOME = "No proposal was waiting on this message."

/**
 * Returns the edit block for a turn with the preview tools: the proposal block with this turn's proposal outcome, in
 * the private chat and in a topic's team chat room alike, or "None." for a turn without them.
 */
export async function toEditTopicBlock(
	chatTurnInput: Pick<ChatTurnInput, "proposeTopicEditTool" | "proposalOutcome">,
): Promise<string> {
	// a turn without the preview tools reads the no-edit note
	if (!chatTurnInput.proposeTopicEditTool) {
		return EMPTY_EDIT_TOPIC_BLOCK
	}

	// the preview rules, written first so the proposal block splices them
	const [previewTopicEditFragment, proposeTopicEditFragment] = await Promise.all([
		fetchPromptTemplate("chat-preview-topic-edit"),
		fetchPromptTemplate("chat-propose-topic-edit"),
	])
	const previewTopicEditBlock = writePrompt(
		previewTopicEditFragment.template,
		{},
		{
			visibilities: toVisibilitiesSentence(),
			scanFrequencies: toScanFrequenciesSentence(),
			maxTopicFindings: toMaxTopicFindingsSentence(),
		},
	)

	// write the proposal block with this turn's proposal outcome
	const proposalOutcome = chatTurnInput.proposalOutcome ?? NO_PROPOSAL_OUTCOME
	return writePrompt(proposeTopicEditFragment.template, {}, { previewTopicEditBlock, proposalOutcome })
}

/**
 * Builds the new-topic chat's system prompt from 'chat-new-topic.md', with the docs and the draft fenced as data.
 */
export async function buildNewTopicChatPrompt(
	docsBlock: string,
	topicDraft?: TopicDraft,
	topicsRemaining?: number,
	leaderTeams?: TopicDraftTeam[],
	{ isSpoken = false, proposalOutcome = NO_PROPOSAL_OUTCOME }: NewTopicChatPromptOptions = {},
): Promise<BuiltPrompt> {
	const [{ template, name, registryPrompt }, glossaryBlock, docsGuideBlock, spokenBlock] = await Promise.all([
		fetchPromptTemplate("chat-new-topic"),
		toGlossaryBlock(NEW_TOPIC_CHAT_GLOSSARY_LINE),
		loadPromptFragment("chat-docs-guide"),
		toSpokenBlock(isSpoken),
	])
	// write the prompt with the docs, the topic draft, and the teams fenced as data and the app's own blocks unfenced
	const prompt = writePrompt(
		template,
		{
			docsBlock: docsBlock || "None.",
			topicDraftBlock: toTopicDraftBlock(topicDraft),
			teamsBlock: toTeamsBlock(leaderTeams),
		},
		{
			topicLimitBlock: toTopicLimitBlock(topicsRemaining),
			visibilityOptions: toVisibilityOptionsSentence(),
			sourceValueLines: toSourceValueLines(),
			glossaryBlock,
			docsGuideBlock,
			spokenBlock,
			scanFrequencies: toScanFrequenciesSentence(),
			maxTopicFindings: toMaxTopicFindingsSentence(),
			proposalOutcome,
		},
	)
	return { prompt, name, registryPrompt }
}

// whether any field the user can fill holds something. the team starts on the default team, so it is not counted
function isTopicDraftWritten(topicDraft: TopicDraft): boolean {
	return Boolean(
		topicDraft.name ||
			topicDraft.prompt ||
			topicDraft.sources.length > 0 ||
			topicDraft.tags.length > 0 ||
			topicDraft.inviteEmails.length > 0,
	)
}

/**
 * Returns the draft as carl reads it, one line per field, or a plain line for a draft with nothing written yet.
 */
export function toTopicDraftBlock(topicDraft?: TopicDraft): string {
	if (!topicDraft || !isTopicDraftWritten(topicDraft)) {
		return "Nothing written yet."
	}
	const topicSources = topicDraft.sources
		.map((topicSource) => `${topicSource.sourceOption} ${topicSource.value}`.trim())
		.join(", ")
	return [
		`Title: ${topicDraft.name || "(none yet)"}`,
		`Prompt: ${topicDraft.prompt || "(none yet)"}`,
		`Sources: ${topicSources || "(none yet)"}`,
		`Visibility: ${topicDraft.visibility}`,
		`Team: ${topicDraft.team?.name ?? "(none)"}`,
		`Tags: ${topicDraft.tags.join(", ") || "(none)"}`,
		`Brews: ${toPromptScheduleText(topicDraft)}, keeping ${topicDraft.maxTopicFindings} findings each`,
		`Invites: ${topicDraft.inviteEmails.join(", ") || "(none)"}`,
	].join("\n")
}

// the topic's settings as carl reads them, one line each, in the words the draft block uses
function toTopicSettingsBlock(topicSettings: TopicSettings, isInspection: boolean): string {
	const { visibility, tags, maxTopicFindings } = topicSettings
	// Inspection reports have no scan result limit or brew schedule.
	const settings = [`Visibility: ${visibility}`, `Tags: ${tags.join(", ") || "(none)"}`]
	if (isInspection) {
		return settings.join("\n")
	}
	return [...settings, `Brews: ${toPromptScheduleText(topicSettings)}, keeping ${maxTopicFindings} findings each`].join(
		"\n",
	)
}

// a schedule in the values the topic tools take: the frequency, a weekly or biweekly day or a monthly week and day,
// the time without its seconds, and the timeZoneSuffix if one is known
function toPromptScheduleText({
	frequency,
	scheduledTime,
	scheduledDayOfWeek,
	scheduledWeekOfMonth,
	scheduledTimeZone,
}: Pick<TopicSettings, "frequency" | "scheduledTime" | "scheduledDayOfWeek"> & {
	scheduledWeekOfMonth?: string | null
	scheduledTimeZone?: string | null
}): string {
	const scanDay = {
		weekly: ` on ${scheduledDayOfWeek}`,
		biweekly: ` on ${scheduledDayOfWeek}`,
		monthly: ` on the ${scheduledWeekOfMonth ?? "first"} ${scheduledDayOfWeek}`,
	}[frequency as string]
	const timeZoneSuffix = scheduledTimeZone ? ` ${scheduledTimeZone}` : ""
	return `${frequency}${scanDay ?? ""} at ${scheduledTime.slice(0, 5)}${timeZoneSuffix}`
}

// the teams the user leads, one per line with the id draftTopic takes, or a plain line for none
function toTeamsBlock(leaderTeams?: TopicDraftTeam[]): string {
	if (!leaderTeams || leaderTeams.length === 0) {
		return "None."
	}
	// the first team is the default team
	return leaderTeams
		.map((leaderTeam, i) => `- ${leaderTeam.name} (teamId: ${leaderTeam.teamId})${i === 0 ? ", the default team" : ""}`)
		.join("\n")
}

// how many more topics the plan allows, in the words carl passes on
function toTopicLimitBlock(topicsRemaining?: number): string {
	if (topicsRemaining === undefined) {
		return "This reader can make as many topics as they like."
	}
	// end the wizard before it starts when no topic is left
	if (topicsRemaining <= 0) {
		return "This reader has reached their plan's topic limit. Say so before anything else: no topic can be made until they pick up more room at carlnotes.com/plans or drop one on its page. Do not run the wizard."
	}
	return `This reader's plan has room for ${topicsRemaining} more ${topicsRemaining === 1 ? "topic" : "topics"}. Mention it when they are down to one.`
}

/**
 * Builds the team chat room's system prompt from the 'chat-team.md' template, reading across every topic the team
 * holds.
 */
export async function buildTeamChatPrompt(
	teamContext: TeamChatContext,
	{ isSpoken = false }: ChatPromptOptions = {},
): Promise<BuiltPrompt> {
	const [
		{ template, name, registryPrompt },
		glossaryBlock,
		conductBlock,
		docsGuideBlock,
		openNewTopicBlock,
		searchWebBlock,
		spokenBlock,
	] = await Promise.all([
		fetchPromptTemplate("chat-team"),
		toGlossaryBlock(TEAM_CHAT_GLOSSARY_LINE),
		loadPromptFragment("chat-conduct"),
		loadPromptFragment("chat-docs-guide"),
		loadPromptFragment("chat-open-new-topic"),
		loadPromptFragment("chat-search-web"),
		toSpokenBlock(isSpoken),
	])

	// fill the template, composing each list block first. the app's own blocks stay unfenced
	const prompt = writePrompt(
		template,
		{
			teamName: teamContext.teamName,
			topicsBlock: toTopicsBlock(teamContext.topics),
			findingsBlock: toFindingsBlock(teamContext.findings),
			sourcesBlock: toSourcesBlock(teamContext.sources),
			scanSummariesBlock: toScanSummariesBlock(teamContext.scanSummaries),
			docsBlock: teamContext.docsBlock || "None.",
		},
		{ glossaryBlock, conductBlock, docsGuideBlock, openNewTopicBlock, searchWebBlock, spokenBlock },
	)
	return { prompt, name, registryPrompt }
}

// each team topic's name with the prompt its owner wrote, or a plain line for a team with none
function toTopicsBlock(teamTopics: TeamChatContext["topics"]): string {
	if (teamTopics.length === 0) {
		return "This team holds no topics yet."
	}
	return teamTopics.map((topic) => `### ${topic.name}\n${topic.prompt || "Nothing written down yet."}`).join("\n\n")
}

// the findings as the model reads them, best-match first with recency breaking the near-ties
function toFindingsBlock(retrievedFindings: RetrievedFinding[]): string {
	if (retrievedFindings.length === 0) {
		return "No findings are indexed for this topic yet."
	}

	// each finding includes its own url
	return retrievedFindings
		.map((finding) =>
			[
				`### ${finding.topicName ? `[${finding.topicName}] ` : ""}${finding.title ?? finding.url}`,
				finding.url,
				`Found: ${finding.foundAt.toISOString().slice(0, 10)}`,
				`Relevance: ${finding.relevanceScore.toFixed(2)} — ${finding.relevanceExplanation}`,
				finding.text,
			].join("\n"),
		)
		.join("\n\n")
}

// the places this topic reads, one per line, or a plain line saying it has no sources
function toSourcesBlock(topicSources: string[]): string {
	if (topicSources.length === 0) {
		return "No sources are set up for this topic yet."
	}
	return topicSources.join("\n")
}

// the recent scan summaries, newest first, or a plain line saying there are none
function toScanSummariesBlock(scanSummaries: string[]): string {
	if (scanSummaries.length === 0) {
		return "No scan notes yet."
	}
	return scanSummaries.join("\n\n")
}
