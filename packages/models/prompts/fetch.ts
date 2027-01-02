import analyzeInspectionLeadsTemplate from "./analyze-inspection-leads.md" with { type: "text" }
import inspectionAuthenticationEvidenceTemplate from "./inspection-authentication-evidence.md" with { type: "text" }
import inspectionCollectionGrowthTemplate from "./inspection-collection-growth.md" with { type: "text" }
import inspectionIncompleteVerdictTemplate from "./inspection-incomplete-verdict.md" with { type: "text" }
import inspectionLeadSessionTemplate from "./inspection-lead-session.md" with { type: "text" }
import inspectionPerformanceVerdictsTemplate from "./inspection-performance-verdicts.md" with { type: "text" }
import inspectionQualityVerdictsTemplate from "./inspection-quality-verdicts.md" with { type: "text" }
import inspectionSecurityVerdictsTemplate from "./inspection-security-verdicts.md" with { type: "text" }
import inspectionSkillBackgroundTemplate from "./inspection-skill-background.md" with { type: "text" }
import readInspectionFilesTemplate from "./read-inspection-files.md" with { type: "text" }
import reviewInspectionSkillTemplate from "./review-inspection-skill.md" with { type: "text" }
// registry-first prompt loading

import { reportError } from "@carlnotes/server/monitoring"
import { LangfuseClient } from "@langfuse/client"
import animateChapterPictureTemplate from "./animate-chapter-picture.md" with { type: "text" }
import attachContextTemplate from "./attach-context.md" with { type: "text" }
import attachImageContextTemplate from "./attach-image-context.md" with { type: "text" }
import carlWrittenVoiceTemplate from "./carl-written-voice.md" with { type: "text" }
import chatConductTemplate from "./chat-conduct.md" with { type: "text" }
import chatDocsGuideTemplate from "./chat-docs-guide.md" with { type: "text" }
import chatGlossaryTemplate from "./chat-glossary.md" with { type: "text" }
import chatNewTopicTemplate from "./chat-new-topic.md" with { type: "text" }
import chatOpenNewTopicTemplate from "./chat-open-new-topic.md" with { type: "text" }
import chatPodcastEpisodeTemplate from "./chat-podcast-episode.md" with { type: "text" }
import chatPreviewTopicEditTemplate from "./chat-preview-topic-edit.md" with { type: "text" }
import chatProposeTopicEditTemplate from "./chat-propose-topic-edit.md" with { type: "text" }
import chatRoomTurnTemplate from "./chat-room-turn.md" with { type: "text" }
import chatSearchTopicMemoriesTemplate from "./chat-search-topic-memories.md" with { type: "text" }
import chatSearchWebTemplate from "./chat-search-web.md" with { type: "text" }
import chatSpokenTemplate from "./chat-spoken.md" with { type: "text" }
import chatTeamTemplate from "./chat-team.md" with { type: "text" }
import chatTopicTemplate from "./chat-topic.md" with { type: "text" }
import chatTopicPostTemplate from "./chat-topic-post.md" with { type: "text" }
import checkAgreementTemplate from "./check-agreement.md" with { type: "text" }
import checkInspectionAccessTemplate from "./check-inspection-access.md" with { type: "text" }
import checkTopicMemoryClaimsTemplate from "./check-topic-memory-claims.md" with { type: "text" }
import confirmTopicMemoryReplacementsTemplate from "./confirm-topic-memory-replacements.md" with { type: "text" }
import continueInspectionSubjectTemplate from "./continue-inspection-subject.md" with { type: "text" }
import currentDayContextTemplate from "./current-day-context.md" with { type: "text" }
import summaryNamesTemplate from "./dashboard-summary-names.md" with { type: "text" }
import extractSkillEntriesTemplate from "./extract-skill-entries.md" with { type: "text" }
import followPackageReleasesTemplate from "./follow-package-releases.md" with { type: "text" }
import inspectionArchitectureReadTemplate from "./inspection-architecture-read.md" with { type: "text" }
import inspectionComponentFindingsTemplate from "./inspection-component-findings.md" with { type: "text" }
import inspectionFieldNotesTemplate from "./inspection-field-notes.md" with { type: "text" }
import inspectionFieldNotesBackgroundTemplate from "./inspection-field-notes-background.md" with { type: "text" }
import inspectionFindingPassCompactionTemplate from "./inspection-finding-pass-compaction.md" with { type: "text" }
import inspectionFindingRanksTemplate from "./inspection-finding-ranks.md" with { type: "text" }
import inspectionFindingRecheckTemplate from "./inspection-finding-recheck.md" with { type: "text" }
import findingResponseTemplate from "./inspection-finding-response.md" with { type: "text" }
import inspectionFindingTitlesTemplate from "./inspection-finding-titles.md" with { type: "text" }
import inspectionFixGuidanceTemplate from "./inspection-fix-guidance.md" with { type: "text" }
import inspectionHotPathTemplate from "./inspection-hot-path.md" with { type: "text" }
import inspectionPageFindingsTemplate from "./inspection-page-findings.md" with { type: "text" }
import inspectionPerformanceControlsTemplate from "./inspection-performance-controls.md" with { type: "text" }
import inspectionPerformanceFindingsTemplate from "./inspection-performance-findings.md" with { type: "text" }
import inspectionPerformanceSeverityTemplate from "./inspection-performance-severity.md" with { type: "text" }
import inspectionPerformanceTaskTemplate from "./inspection-performance-task.md" with { type: "text" }
import inspectionPodcastEpisodeHostsTemplate from "./inspection-podcast-episode-hosts.md" with { type: "text" }
import inspectionPodcastEpisodeOutlineTemplate from "./inspection-podcast-episode-outline.md" with { type: "text" }
import inspectionPodcastEpisodeSegmentTemplate from "./inspection-podcast-episode-segment.md" with { type: "text" }
import inspectionQualityFindingsTemplate from "./inspection-quality-findings.md" with { type: "text" }
import inspectionQualityTaskTemplate from "./inspection-quality-task.md" with { type: "text" }
import recheckEvidenceTemplate from "./inspection-recheck-evidence.md" with { type: "text" }
import inspectionSecurityConductTemplate from "./inspection-security-conduct.md" with { type: "text" }
import inspectionSecurityFindingsTemplate from "./inspection-security-findings.md" with { type: "text" }
import inspectionSecurityRecheckTemplate from "./inspection-security-recheck.md" with { type: "text" }
import inspectionSecurityTaskTemplate from "./inspection-security-task.md" with { type: "text" }
import inspectionServerPlaceholdersTemplate from "./inspection-server-placeholders.md" with { type: "text" }
import inspectionSessionEndTemplate from "./inspection-session-end.md" with { type: "text" }
import inspectionSwiftFindingsTemplate from "./inspection-swift-findings.md" with { type: "text" }
import judgeResourceSafetyTemplate from "./judge-resource-safety.md" with { type: "text" }
import judgeTopicMemoryDuplicatesTemplate from "./judge-topic-memory-duplicates.md" with { type: "text" }
import moderateUserTextTemplate from "./moderate-user-text.md" with { type: "text" }
import outlinePodcastEpisodeTemplate from "./outline-podcast-episode.md" with { type: "text" }
import planPictureAnimationTemplate from "./plan-picture-animation.md" with { type: "text" }
import podcastAudienceTemplate from "./podcast-episode-audience.md" with { type: "text" }
import podcastDescriptionLimitTemplate from "./podcast-episode-description-limit.md" with { type: "text" }
import podcastEpisodeGlossaryTemplate from "./podcast-episode-glossary.md" with { type: "text" }
import podcastEpisodeHostsTemplate from "./podcast-episode-hosts.md" with { type: "text" }
import podcastSignOffTemplate from "./podcast-episode-sign-off.md" with { type: "text" }
import podcastSpeechTemplate from "./podcast-episode-speech.md" with { type: "text" }
import podcastTitleLimitTemplate from "./podcast-episode-title-limit.md" with { type: "text" }
import segmentInstructionsTemplate from "./podcast-segment-instructions.md" with { type: "text" }
import segmentMaterialTemplate from "./podcast-segment-material.md" with { type: "text" }
import showMentionsTemplate from "./podcast-show-mentions.md" with { type: "text" }
import prepareInspectionGuidanceTemplate from "./prepare-inspection-guidance.md" with { type: "text" }
import prepareQualityGuidanceTemplate from "./prepare-quality-guidance.md" with { type: "text" }
import prepareSecurityGuidanceTemplate from "./prepare-security-guidance.md" with { type: "text" }
import proposeTopicMemoriesTemplate from "./propose-topic-memories.md" with { type: "text" }
import packageFeatureAdoptionRanks from "./rank-upgrade-features.md" with { type: "text" }
import readInspectionSubjectTemplate from "./read-inspection-subject.md" with { type: "text" }
import readQualitySubjectTemplate from "./read-quality-subject.md" with { type: "text" }
import readSecuritySubjectTemplate from "./read-security-subject.md" with { type: "text" }
import reconcileTopicMemoryClaimsTemplate from "./reconcile-topic-memory-claims.md" with { type: "text" }
import scanReviewMajorReleaseTemplate from "./scan-review-major-release.md" with { type: "text" }
import scanReviewTopicMemoriesTemplate from "./scan-review-topic-memories.md" with { type: "text" }
import scorePersonalSourceResourceTemplate from "./score-personal-source-resource.md" with { type: "text" }
import searchTopicTemplate from "./search-topic.md" with { type: "text" }
import selectTopicMemorySearchTemplate from "./select-topic-memory-search.md" with { type: "text" }
import splitTopicMemoryTemplate from "./split-topic-memory.md" with { type: "text" }
import suggestReplyTemplate from "./suggest-reply.md" with { type: "text" }
import suggestSourcesTemplate from "./suggest-sources.md" with { type: "text" }
import summarizeLinkTopicPostTemplate from "./summarize-link-topic-post.md" with { type: "text" }
import summarizePersonalSourcesContextTemplate from "./summarize-personal-sources-context.md" with { type: "text" }
import summarizeResourceTemplate from "./summarize-resource.md" with { type: "text" }
import summarizeTopicPostTemplate from "./summarize-topic-post.md" with { type: "text" }
import summarizeTopicScanTemplate from "./summarize-topic-scan.md" with { type: "text" }
import topicImageLimitsTemplate from "./topic-image-limits.md" with { type: "text" }
import topicImageSceneTemplate from "./topic-image-scene.md" with { type: "text" }
import topicImageStyleTemplate from "./topic-image-style.md" with { type: "text" }
import topicMemoryAsOfClaimsTemplate from "./topic-memory-as-of-claims.md" with { type: "text" }
import topicMemoryBackgroundTemplate from "./topic-memory-background.md" with { type: "text" }
import topicMemoryClaimContextTemplate from "./topic-memory-claim-context.md" with { type: "text" }
import topicMemoryClaimDatesTemplate from "./topic-memory-claim-dates.md" with { type: "text" }
import topicMemoryClaimRulesTemplate from "./topic-memory-claim-rules.md" with { type: "text" }
import topicPostDiscussionCommentsAndNoteTemplate from "./topic-post-discussion-comments-and-note.md" with {
	type: "text",
}
import discussionInstructionsTemplate from "./topic-post-discussion-instructions.md" with { type: "text" }
import topicPostDiscussionLengthTemplate from "./topic-post-discussion-length.md" with { type: "text" }
import topicPostDiscussionNumbersTemplate from "./topic-post-discussion-numbers.md" with { type: "text" }
import topicPostDiscussionOpeningTemplate from "./topic-post-discussion-opening.md" with { type: "text" }
import topicPostDiscussionOpinionsTemplate from "./topic-post-discussion-opinions.md" with { type: "text" }
import topicPostSummaryLengthTemplate from "./topic-post-summary-length.md" with { type: "text" }
import topicPostSummaryVoiceTemplate from "./topic-post-summary-voice.md" with { type: "text" }
import topicVideoImageStyleTemplate from "./topic-video-image-style.md" with { type: "text" }
import updatesRecapTemplate from "./updates-recap.md" with { type: "text" }
import { stripFrontmatter } from "./write.ts"
import writeDashboardAiSummaryTemplate from "./write-dashboard-ai-summary.md" with { type: "text" }
import writeLinkTopicPostDiscussionTemplate from "./write-link-topic-post-discussion.md" with { type: "text" }
import writePlatformDashboardAiSummaryTemplate from "./write-platform-dashboard-ai-summary.md" with { type: "text" }
import writePodcastEpisodeSegmentTemplate from "./write-podcast-episode-segment.md" with { type: "text" }
import writeTopicPostDiscussionTemplate from "./write-topic-post-discussion.md" with { type: "text" }

// the prompts this app serves, and their fallback templates for when the registry can't serve them
export const FALLBACK_PROMPT_TEMPLATES = {
	"inspection-performance-verdicts": inspectionPerformanceVerdictsTemplate,
	"inspection-quality-verdicts": inspectionQualityVerdictsTemplate,
	"inspection-security-verdicts": inspectionSecurityVerdictsTemplate,
	"read-inspection-files": readInspectionFilesTemplate,
	"inspection-lead-session": inspectionLeadSessionTemplate,
	"inspection-incomplete-verdict": inspectionIncompleteVerdictTemplate,
	"inspection-collection-growth": inspectionCollectionGrowthTemplate,
	"inspection-authentication-evidence": inspectionAuthenticationEvidenceTemplate,
	"analyze-inspection-leads": analyzeInspectionLeadsTemplate,
	"inspection-skill-background": inspectionSkillBackgroundTemplate,
	"review-inspection-skill": reviewInspectionSkillTemplate,
	"topic-post-discussion-instructions": discussionInstructionsTemplate,
	"dashboard-summary-names": summaryNamesTemplate,
	"podcast-segment-instructions": segmentInstructionsTemplate,
	"podcast-segment-material": segmentMaterialTemplate,
	"podcast-show-mentions": showMentionsTemplate,
	"inspection-finding-response": findingResponseTemplate,
	"inspection-recheck-evidence": recheckEvidenceTemplate,
	"podcast-episode-sign-off": podcastSignOffTemplate,
	"podcast-episode-description-limit": podcastDescriptionLimitTemplate,
	"podcast-episode-title-limit": podcastTitleLimitTemplate,
	"podcast-episode-speech": podcastSpeechTemplate,
	"podcast-episode-audience": podcastAudienceTemplate,
	"inspection-fix-guidance": inspectionFixGuidanceTemplate,
	"inspection-performance-controls": inspectionPerformanceControlsTemplate,
	"inspection-hot-path": inspectionHotPathTemplate,
	"inspection-component-findings": inspectionComponentFindingsTemplate,
	"inspection-page-findings": inspectionPageFindingsTemplate,
	"inspection-swift-findings": inspectionSwiftFindingsTemplate,
	"inspection-performance-severity": inspectionPerformanceSeverityTemplate,
	"current-day-context": currentDayContextTemplate,
	"topic-memory-background": topicMemoryBackgroundTemplate,
	"scan-review-topic-memories": scanReviewTopicMemoriesTemplate,
	"scan-review-major-release": scanReviewMajorReleaseTemplate,
	"topic-memory-claim-context": topicMemoryClaimContextTemplate,
	"topic-memory-claim-rules": topicMemoryClaimRulesTemplate,
	"topic-memory-claim-dates": topicMemoryClaimDatesTemplate,
	"topic-memory-as-of-claims": topicMemoryAsOfClaimsTemplate,
	"extract-skill-entries": extractSkillEntriesTemplate,
	"follow-package-releases": followPackageReleasesTemplate,
	"propose-topic-memories": proposeTopicMemoriesTemplate,
	"reconcile-topic-memory-claims": reconcileTopicMemoryClaimsTemplate,
	"check-topic-memory-claims": checkTopicMemoryClaimsTemplate,
	"confirm-topic-memory-replacements": confirmTopicMemoryReplacementsTemplate,
	"split-topic-memory": splitTopicMemoryTemplate,
	"judge-topic-memory-duplicates": judgeTopicMemoryDuplicatesTemplate,
	"score-personal-source-resource": scorePersonalSourceResourceTemplate,
	"summarize-personal-sources-context": summarizePersonalSourcesContextTemplate,
	"summarize-resource": summarizeResourceTemplate,
	"judge-resource-safety": judgeResourceSafetyTemplate,
	"summarize-topic-scan": summarizeTopicScanTemplate,
	"summarize-topic-post": summarizeTopicPostTemplate,
	"summarize-link-topic-post": summarizeLinkTopicPostTemplate,
	"topic-post-summary-length": topicPostSummaryLengthTemplate,
	"topic-post-summary-voice": topicPostSummaryVoiceTemplate,
	"search-topic": searchTopicTemplate,
	"select-topic-memory-search": selectTopicMemorySearchTemplate,
	"attach-context": attachContextTemplate,
	"attach-image-context": attachImageContextTemplate,
	"plan-picture-animation": planPictureAnimationTemplate,
	"animate-chapter-picture": animateChapterPictureTemplate,
	"chat-topic": chatTopicTemplate,
	"chat-propose-topic-edit": chatProposeTopicEditTemplate,
	"chat-preview-topic-edit": chatPreviewTopicEditTemplate,
	"chat-glossary": chatGlossaryTemplate,
	"chat-conduct": chatConductTemplate,
	"chat-docs-guide": chatDocsGuideTemplate,
	"chat-open-new-topic": chatOpenNewTopicTemplate,
	"chat-search-topic-memories": chatSearchTopicMemoriesTemplate,
	"chat-search-web": chatSearchWebTemplate,
	"chat-spoken": chatSpokenTemplate,
	"chat-podcast-episode": chatPodcastEpisodeTemplate,
	"chat-topic-post": chatTopicPostTemplate,
	"chat-new-topic": chatNewTopicTemplate,
	"chat-team": chatTeamTemplate,
	"chat-room-turn": chatRoomTurnTemplate,
	"updates-recap": updatesRecapTemplate,
	"carl-written-voice": carlWrittenVoiceTemplate,
	"topic-image-scene": topicImageSceneTemplate,
	"topic-image-style": topicImageStyleTemplate,
	"topic-image-limits": topicImageLimitsTemplate,
	"topic-video-image-style": topicVideoImageStyleTemplate,
	"check-agreement": checkAgreementTemplate,
	"suggest-reply": suggestReplyTemplate,
	"moderate-user-text": moderateUserTextTemplate,
	"suggest-sources": suggestSourcesTemplate,
	"podcast-episode-glossary": podcastEpisodeGlossaryTemplate,
	"podcast-episode-hosts": podcastEpisodeHostsTemplate,
	"outline-podcast-episode": outlinePodcastEpisodeTemplate,
	"write-podcast-episode-segment": writePodcastEpisodeSegmentTemplate,
	"write-link-topic-post-discussion": writeLinkTopicPostDiscussionTemplate,
	"topic-post-discussion-opening": topicPostDiscussionOpeningTemplate,
	"topic-post-discussion-numbers": topicPostDiscussionNumbersTemplate,
	"topic-post-discussion-opinions": topicPostDiscussionOpinionsTemplate,
	"topic-post-discussion-comments-and-note": topicPostDiscussionCommentsAndNoteTemplate,
	"topic-post-discussion-length": topicPostDiscussionLengthTemplate,
	"write-topic-post-discussion": writeTopicPostDiscussionTemplate,
	"write-dashboard-ai-summary": writeDashboardAiSummaryTemplate,
	"write-platform-dashboard-ai-summary": writePlatformDashboardAiSummaryTemplate,
	"inspection-performance-findings": inspectionPerformanceFindingsTemplate,
	"inspection-quality-task": inspectionQualityTaskTemplate,
	"read-quality-subject": readQualitySubjectTemplate,
	"inspection-quality-findings": inspectionQualityFindingsTemplate,
	"prepare-quality-guidance": prepareQualityGuidanceTemplate,
	"inspection-security-task": inspectionSecurityTaskTemplate,
	"read-security-subject": readSecuritySubjectTemplate,
	"continue-inspection-subject": continueInspectionSubjectTemplate,
	"inspection-server-placeholders": inspectionServerPlaceholdersTemplate,
	"inspection-session-end": inspectionSessionEndTemplate,
	"inspection-security-findings": inspectionSecurityFindingsTemplate,
	"prepare-security-guidance": prepareSecurityGuidanceTemplate,
	"inspection-security-recheck": inspectionSecurityRecheckTemplate,
	"inspection-security-conduct": inspectionSecurityConductTemplate,
	"inspection-performance-task": inspectionPerformanceTaskTemplate,
	"read-inspection-subject": readInspectionSubjectTemplate,
	"check-inspection-access": checkInspectionAccessTemplate,
	"prepare-inspection-guidance": prepareInspectionGuidanceTemplate,
	"inspection-finding-pass-compaction": inspectionFindingPassCompactionTemplate,
	"inspection-architecture-read": inspectionArchitectureReadTemplate,
	"inspection-finding-recheck": inspectionFindingRecheckTemplate,
	"inspection-field-notes": inspectionFieldNotesTemplate,
	"inspection-field-notes-background": inspectionFieldNotesBackgroundTemplate,
	"inspection-finding-titles": inspectionFindingTitlesTemplate,
	"inspection-finding-ranks": inspectionFindingRanksTemplate,
	"rank-upgrade-features": packageFeatureAdoptionRanks,
	"inspection-podcast-episode-hosts": inspectionPodcastEpisodeHostsTemplate,
	"inspection-podcast-episode-outline": inspectionPodcastEpisodeOutlineTemplate,
	"inspection-podcast-episode-segment": inspectionPodcastEpisodeSegmentTemplate,
} as const

export type PromptName = keyof typeof FALLBACK_PROMPT_TEMPLATES

// identifies the registry version that served a prompt shaped to fit whatever tracing backend telemetry.ts wires up
export type RegistryPromptVersion = { name: string; version: number; isFallback?: boolean }

// the prompt text that a builder hands to generateText, plus its own name and the registry version that served it
export type BuiltPrompt = { prompt: string; name: PromptName; registryPrompt?: RegistryPromptVersion }

// the generateText options that link an LLM call's trace to the registry prompt version that served it
type PromptTelemetryOptions = {
	runtimeContext: Record<string, RegistryPromptVersion | undefined>
	telemetry: { functionId: string; includeRuntimeContext: Record<string, true> }
}

// "langfusePrompt" is the one vendor-specific line in this file it's the literal runtimeContext key
const PROMPT_CONTEXT_KEY = "langfusePrompt"

/**
 * Builds the generateText options linking an LLM call's trace to the registry prompt version that served it if one did.
 */
export function promptTelemetry(builtPrompt: BuiltPrompt): PromptTelemetryOptions {
	// the same PROMPT_CONTEXT_KEY key both names the runtimeContext's field and tells includeRuntimeContext
	return {
		runtimeContext: { [PROMPT_CONTEXT_KEY]: builtPrompt.registryPrompt },
		telemetry: { functionId: builtPrompt.name, includeRuntimeContext: { [PROMPT_CONTEXT_KEY]: true } },
	}
}

// the network timeout for a registry fetch. short, so a slow Langfuse never stalls a scan
const FETCH_TIMEOUT_MS = 2500
// how long a fetched prompt is cached in memory before the next call re-fetches it
const CACHE_TTL_SECONDS = 300

// the client instance, built lazily so importing this module never requires Langfuse keys
let client: LangfuseClient | null = null

// prompts already noted as worded differently this process, so a lagging prompt is logged once instead of per scan
const wordDriftPrompts = new Set<PromptName>()

// prompts already reported as asking for different variables this process, so a drift alerts once and its repeats stop
const variableDriftPrompts = new Set<PromptName>()

/**
 * Fetches a prompt's production template from Langfuse, falling back to the bundled template.
 */
export async function fetchPromptTemplate(
	name: PromptName,
): Promise<{ template: string; name: PromptName; registryPrompt?: RegistryPromptVersion }> {
	const fallbackPromptTemplate = FALLBACK_PROMPT_TEMPLATES[name]
	// no keys means no registry so return the fallback template directly
	if (!Bun.env.LANGFUSE_PUBLIC_KEY || !Bun.env.LANGFUSE_SECRET_KEY) {
		return { template: fallbackPromptTemplate, name }
	}

	try {
		// fetch the production prompt version, limited by a short timeout and a five-minute cache
		const prompt = await promptClient().prompt.get(name, {
			cacheTtlSeconds: CACHE_TTL_SECONDS,
			fallback: fallbackPromptTemplate,
			fetchTimeoutMs: FETCH_TIMEOUT_MS,
		})

		// Keep an older registry version from restoring the two-pass instructions during a release.
		if (name === "summarize-resource" && prompt.prompt.includes("<!-- premium-tier -->")) {
			return { template: fallbackPromptTemplate, name }
		}

		// a registry template asking for different variables than the bundled one has drifted from the code that fills
		if (!hasSameVariables(prompt.prompt, fallbackPromptTemplate)) {
			console.error(`registry prompt ${name} v${prompt.version} names different variables, using the bundled template`)
			// report the drift once per process
			if (!variableDriftPrompts.has(name)) {
				variableDriftPrompts.add(name)
				reportError(new Error(`registry prompt ${name} has drifted from the bundled template`), "prompt-registry", {
					prompt: name,
					registryVersion: String(prompt.version),
				})
			}
			return { template: fallbackPromptTemplate, name }
		}

		// the registry's wording may lead or lag the bundled template on purpose, with a candidate promoted by hand
		if (!wordDriftPrompts.has(name) && prompt.prompt.trim() !== stripFrontmatter(fallbackPromptTemplate).trim()) {
			wordDriftPrompts.add(name)
			console.log(`prompt ${name} v${prompt.version} is worded differently from the bundled template`)
		}

		// link the served prompt template version (real or fallback) so that the trace can cite it
		return {
			template: prompt.prompt,
			name,
			registryPrompt: { name: prompt.name, version: prompt.version, isFallback: prompt.isFallback },
		}
	} catch (error) {
		// any other failure, whether network, bad keys, or an SDK bug, falls back to the bundled template and never
		console.error(`langfuse prompt fetch failed for ${name}`, error)
		return { template: fallbackPromptTemplate, name }
	}
}

/**
 * Whether two prompt templates ask for the same set of {{variables}}, which is the contract the code writes to.
 */
export function hasSameVariables(template: string, otherTemplate: string): boolean {
	return toVariableNames(template) === toVariableNames(otherTemplate)
}

// a template's variable names, deduped and sorted, so that reorders and repeats do not read as differences
function toVariableNames(template: string): string {
	const names = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1] as string)
	return [...new Set(names)].sort().join(",")
}

// build the Langfuse client on demand. it reads LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, and LANGFUSE_BASE_URL from env
function promptClient(): LangfuseClient {
	if (!client) {
		client = new LangfuseClient()
	}
	return client
}
